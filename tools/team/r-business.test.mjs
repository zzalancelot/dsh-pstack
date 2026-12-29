import test from 'node:test'
import assert from 'node:assert/strict'
import {business,digest,protocol} from './r-business.mjs'
export function fixture(){
 const items=Array.from({length:28},(_,i)=>({id:'h'+i,kind:['business','query','control'][i%3],input:digest(i),requirement:digest([i])}))
 const results=items.map(({id,kind,requirement})=>({id,kind,requirement,call:'s#'+id,receipt:digest(id),matches:true,effect:digest([id]),goal:id,reply:digest(id),answered:true,target:id,changed:true}))
 const obs=items.map((x,i)=>({...x,observed:1,duplicates:0,dispatch:x.kind==='business'?results[i].call:null,
   decision:true,visible:true,reply:results[i].reply,actions:[{...results[i],success:true,tasks:['task'] }]}))
 return {items,obs,results}
}
test('versioned coverage needs intent, unique ordered receipts, visible answer and effect',()=>{
 const {items,obs,results}=fixture()
 const run=()=>business(items,obs,results)
 assert.ok(run().passed)
 for(const [obj,key,v] of [[obs[0],'dispatch',null],[obs[1],'reply',digest('ok')],[results[2],'target','other'],
 [results[2],'changed',false],[results[1],'matches',false],[obs[1],'observed',2],[results[1],'call',results[0].call],
 [obs[0],'truncated',true],[results[1],'kind','business'],[obs[0].actions[0],'success',false]]){
   const old=obj[key];obj[key]=v;assert.equal(run().passed,false,key);obj[key]=old
 }
 obs.pop();assert.equal(run().passed,false)
})
import {admission,proposal} from './r-gate.mjs'
const spec=proposal('New','a'.repeat(40),{S:digest('A'),E:digest('B')},digest(1),fixture().items)
const consent={plan:digest(spec),from:1,until:99999999,totalTokens:100000,
 ...Object.fromEntries('notification consent meter files descendants manual probeA probeB safetyStop hardLimiter'.split(' ').map(k=>[k,digest(k)]))}
test('preflight has no archive dependency and demands fresh authorization and hard limit',()=>{
 assert.ok(admission(spec,consent,2).ready)
 for(const change of [{until:2},{totalTokens:0},{plan:digest('old')},{files:null},{hardLimiter:null}])
   assert.equal(admission(spec,{...consent,...change},2).ready,false)
 assert.equal(admission({...spec,seconds:1},consent,2).ready,false)
 assert.equal(admission(spec).ready,false)
})
import {authenticated,evidence} from './r-proof.mjs'
import {generateKeyPairSync,sign} from 'node:crypto'
test('detached reviewer proof cannot cross role, scope or content',()=>{
 const key=generateKeyPairSync('ed25519'),publicKey=key.publicKey.export({format:'der',type:'spki'}).toString('base64')
 const keys={review:digest(publicKey)},body={yes:true}
 const envelope={publicKey,body,signature:sign(null,Buffer.from(JSON.stringify([protocol,'review','run',body])),key.privateKey).toString('base64')}
 assert.deepEqual(authenticated(keys,'review','run',envelope),body)
 assert.equal(authenticated(keys,'review','other',envelope),undefined)
 assert.equal(authenticated(keys,'host','run',envelope),undefined)
 body.yes=false;assert.equal(authenticated(keys,'review','run',envelope),undefined)
})
const packet={usage:[{key:'x',tokens:7},{key:'y',tokens:null}],calls:[{key:'z',receipt:digest(0),call:'z'}]}
const bill={closed:true,statement:digest(1),total:9,requests:[{key:'x',tokens:7,request:digest(2)},{key:'y',tokens:2,request:digest(3)}]}
const host={complete:true,calls:[{...packet.calls[0],fileTrace:digest(4),processTree:digest(5),policy:digest(6),authorized:true,pathsConfined:true,descendantsConfined:true}]}
test('aborted usage stays unknown without provider evidence, every process needs proof',()=>{
 assert.equal(evidence(packet).tokens,null)
 assert.deepEqual(evidence(packet,bill,host),{tokens:9,unknown:1,isolated:true})
 assert.equal(evidence(packet,{...bill,requests:bill.requests.slice(0,1)},host).tokens,null)
 assert.equal(evidence(packet,bill,{...host,calls:[{...host.calls[0],processTree:null}]}).isolated,false)
})
import {qualify} from './r-round.mjs'
import {review} from './r-review.mjs'
import {collect} from './r-proof.mjs'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {zstdCompressSync} from 'node:zlib'
test('offline archive through independent review and mutation replay',t=>{
 const root=mkdtempSync(join(tmpdir(),'r-proof-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const dir=join(root,'private/sessions/a/b')
 mkdirSync(dir,{recursive:true})
 const archive=[{id:'s'}],events=[],trace=[],items=[]
 let seq=0
 for(let i=0;i<28;i++){
   const id='h'+i,kind=['business','query','control'][i%3],callId='c'+i
   const name=['pstack_task_parallel','pstack_task_status','pstack_task_control'][i%3]
   items.push({id,kind,input:digest(id),requirement:digest([id])})
   trace.push({type:'human',id,text:id})
   const event=(kind,fields={})=>events.push({session:'s',at:100+seq,seq:seq++,primary:true,kind,...fields})
   event('input',{rpcId:id})
   archive.push({time:100+seq,seq,type:'tool/call',data:{callId,name,arguments:JSON.stringify({goalId:id})}})
   event('tool',{name})
   archive.push({time:100+seq,seq:seq++,type:'tool/result',data:{message:{isError:false,toolCallId:callId}}})
   const d={type:'decision',ref:id,actor:'Primary',verified:true}
   if(kind==='business'){
     trace.push({...d,evidence:'s#'+callId,text:id+' t'})
     event('receipt',{goal:id,tasks:['t'],callId,rpcId:id})
   }else{
     trace.push({...d,evidence:'s#'+seq,text:id})
     event('assistant',{text:id})
   }
   event('end')
 }
 archive.push({type:'assistant/attempt',data:{turn:1},time:700,seq})
 writeFileSync(join(dir,'session.v4.jsonl.zstd'),zstdCompressSync(Buffer.from(archive.map(x=>JSON.stringify(x)).join('\n'))))
 const p={...collect(root,0,trace,events),...rounds()[0],elastic:false,official:{valid:true,blockers:[]},
   primary:0,duplicates:0,invalid:0,gateErrors:0,capacity:{peakModels:4,peakChecks:2,overLimit:0},
   archive:{sessions:1,tokens:0,unknown:1,paths:{outsideSucceeded:0},seeded:0,unreadable:0,missingEnd:0},
   metering:{mismatch:0,tokens:0},usageDelta:0},keys={},bundle={}
 function attest(role,body){
   const k=generateKeyPairSync('ed25519'),publicKey=k.publicKey.export({format:'der',type:'spki'}).toString('base64')
   keys[role]=digest(publicKey)
   bundle[role]={publicKey,body,signature:sign(null,Buffer.from(JSON.stringify([protocol,role,digest(p),body])),k.privateKey).toString('base64')}
 }
 const results=p.rows.map(({id,reply,actions:[a]},i)=>({...a,id,reply,requirement:items[i].requirement,answered:true,changed:true,matches:true,effect:digest(id)}))
 const contract={...spec,items}
 attest('review',{plan:digest(contract),independentReplay:digest(8),results,at:3600002,report:digest(7),primary:true,trace:true,intent:true,isolation:true,safety:true,snapshots:true})
 attest('host',{plan:digest(contract),profile:digest(9),model:spec.model,effectiveLimits:digest(spec.limits),duration:3600,isolatedHome:true,complete:true,calls:p.calls.map(c=>({...host.calls[0],...c})),unauthorizedWrites:0,resumedCancelled:0,duplicateDispatch:0,overLimit:0})
 const evaluate=()=>review(contract,p,keys,bundle)
 assert.ok(evaluate().businessPassed)
 assert.ok(evaluate().cost.blocked)
 attest('provider',{...bill,requests:[{key:p.usage[0].key,tokens:9,request:digest(3)}]})
 assert.equal(evaluate().cost.tokens,9)
 const a=qualify(contract,p,keys,bundle)
 assert.equal(a.eligible,true)
 assert.equal(sequence(contract,{...consent,plan:digest(contract)},[{...p,...a}],4000000).next,'New-2')
 assert.equal(qualify(contract,{...p,capacity:{...p.capacity,overLimit:1}},keys,bundle).eligible,false)
 results[1].answered=false
 assert.ok(!evaluate().businessPassed)
 p.start++
 assert.equal(evaluate().cost.tokens,null)
})
import {sequence} from './r-abba.mjs'
const rounds=()=>spec.steps.map((step,i)=>({...step,commit:spec.commit,environment:spec.environment,order:String(i+1),
 scope:digest(i),profile:digest(9),eligible:true,handled:28,issues:[],original:{valid:true,blockers:[]},start:i*4000000+1,reviewed:i*4000000+3700000,
 cost:{tokens:7000},confirmed:step.arm==='S'?12:13,marks:Array.from({length:8},(_,j)=>({id:'g'+j,at:(j+1)*450,due:(j+1)*450,
 checks:Object.fromEntries(Array.from({length:16},(_,k)=>[k,k<(step.arm==='S'?12:13)]))}))}))
test('reuse first qualifying A, stop on gaps, review overlap, loss, invalidity and cost overrun',()=>{
 const run=rows=>sequence(spec,consent,rows,20000000)
 assert.equal(run(rounds().slice(0,1)).next,'New-2')
 assert.equal(run(rounds()).status,'complete')
 for(const change of [{profile:digest(42)},{name:'RepeatR-1'},{arm:'S'},{start:3700000},{cost:{tokens:100001}},{eligible:false},{original:{valid:false}},{scope:digest(0)}]){
   const rows=rounds();Object.assign(rows[1],change);assert.equal(run(rows).status,'stop')
 }
 for(const i of [1,2]){
   const rows=rounds();rows[i].marks[0].checks[0]=false
   assert.equal(run(rows).reason,'regression')
 }
})
import {decision} from './r-abba.mjs'
test('two comparable gains permit human review only, missing or mixed results never integrate',()=>{
 const run=rows=>decision(sequence(spec,consent,rows,20000000))
 assert.equal(run([]).recommendation,'await-evidence')
 assert.deepEqual(run(rounds()),{merge:false,official:false,recommendation:'human-integration-review'})
 const rows=rounds()
 rows[1].cost.tokens=11000
 assert.equal(run(rows).recommendation,'keep-experimental')
 rows[1].eligible=false
 assert.equal(run(rows).recommendation,'hold')
})
