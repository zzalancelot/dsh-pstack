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
