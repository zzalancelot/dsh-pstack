import test from 'node:test'
import assert from 'node:assert/strict'
import {faultsDigest,preflightDigest} from './r458-grant.mjs'
import {wallet,completion} from './r458-meter.mjs'
import {fake,run} from './r458.mjs'
import {setTimeout as wait} from 'node:timers/promises'
test('parallel reservations, arm and series money and token hard caps',()=>{
 for(const key of ['armTokens','totalTokens','armMoney','totalMoney']){
   const w=wallet({...fake,[key]:100})
   const a=w.arm()
   const settle=a.reserve()
   assert.throws(()=>key.startsWith('arm')?a.reserve():w.arm().reserve())
   assert.throws(()=>settle({}))
   assert.equal(w.total.tokens,80)
   settle({prompt_tokens:2,completion_tokens:1,total_tokens:3})
   assert.throws(()=>settle({prompt_tokens:2,completion_tokens:1,total_tokens:3}))
   assert.deepEqual(w.total,{tokens:3,money:4})
 }
 assert.throws(()=>wallet({...fake,expires:1}))
 assert.throws(()=>completion('data: {}'))
 assert.equal(completion('data: {"usage":{"total_tokens":8}}\n\ndata: [DONE]').total_tokens,8)
})
test('offline macOS confined loopback CLI and process tree',{skip:process.platform!=='darwin'||process.env.R458_LOCAL!=='1'},async()=>{
 const cases=[['missing',/usage/],['pending',/pending write/],['silent',/heartbeat/],['timeout',/unsettled|abort/i],['exception',/child exit/],['unknown',/unknown write/],['late',/unknown write/],['concurrent',/pending write/]]
 const roots=[]
 const exercise=async ([fault,why])=>{
   const rows=await run({fault,scale:6})
   if(fault)roots.push(rows.root)
   else assert.match(preflightDigest(rows.root),/^[0-9a-f]{64}$/)
   assert.equal(rows.length,fault?1:3)
   for(const r of rows){
     assert.equal(r.outbound,0)
     assert.equal(r.eligible,false)
     assert.equal(r.simulated,true)
     const pid=r.events.find(e=>e.kind==='confined')?.child
     if(pid){
       await wait(100)
       assert.throws(()=>process.kill(pid,0),{code:'ESRCH'})
     }
     if(fault){
       assert.equal(r.aborted,true)
       assert.match(r.stopReason,why)
       if(['timeout','missing','pending','unknown','late','concurrent'].includes(fault))assert.ok(r.uncertain)
       if(['pending','unknown','late','concurrent'].includes(fault)){
         assert.equal(r.requests.length,1)
         assert.equal(r.inputs.length,1)
         assert.equal(r.requestsAtStop,1)
         assert.equal(r.signal,'SIGKILL')
         assert.ok(r.unresolved.length)
         const ms=r.stopAt-r.writes[0].at
         assert.ok(ms>=0&&ms<(['pending','concurrent'].includes(fault)?220:80),String(ms))
         assert.ok(r.stoppedAt-r.stopAt<550)
       }
     }else{
       assert.ok(pid)
       assert.equal(r.elapsed,600,r.stopReason)
       assert.ok(!r.aborted,r.stopReason)
       assert.equal(r.inputs.length,11)
       assert.equal(r.meter.calls.length,11)
       assert.equal(r.events.filter(e=>e.kind==='upgrade').length,r.identity[2]==='single'?0:1)
       assert.equal(r.signal,'SIGKILL')
       assert.equal(r.quality.passed,8)
     }
   }
 }
 await exercise([])
 for(const c of cases)await exercise(c)
 console.log('faultReport',faultsDigest(roots))
 assert.throws(()=>faultsDigest(roots.reverse()))
})

test('native observer accepts only the bound task upgrade once',async t=>{
 const {apply}=await import('./r458-observer.mjs')
 const {channel}=await import('node:diagnostics_channel')
 const fs=await import('node:fs')
 const home=fs.mkdtempSync('/private/tmp/card458-')
 const old=process.env.DSH_HOME,auto=process.env.TEAM_APPROVE_STANDARD
 process.env.DSH_HOME=home
 delete process.env.TEAM_APPROVE_STANDARD
 fs.writeFileSync(home+'/experiment','')
 const cleanup=[]
 t.after(()=>{
   for(const fn of cleanup.reverse())fn()
   if(old===undefined)delete process.env.DSH_HOME
   else process.env.DSH_HOME=old
   if(auto!==undefined)process.env.TEAM_APPROVE_STANDARD=auto
   fs.rmSync(home,{recursive:true,force:true})
 })
 const services={subagents:{},userQuestions:{ask:()=> 'manual'}}
 apply({get:key=>services[key],on(){},effect(fn){cleanup.push(fn())}})
 const card={id:'one',kind:'upgrade',status:'pending',revision:1,taskIds:['task']}
 channel('pstack.persist').publish({data:{coordinatorSessionId:'root',tasks:[{id:'task',approvalId:'one',revision:1}],goals:[{approvals:[card]}]}})
 const ask=(id,owner='root')=>services.userQuestions.ask({agent:{session:{id:owner}},questions:[{id,intent:{approve:'\u5141\u8bb8\u5f00\u542f /pstack'}}]})
 assert.equal(ask('product'),'manual')
 assert.throws(()=>ask('pstack-approval-one','other'))
 assert.equal((await ask('pstack-approval-one')).answers.length,1)
 assert.throws(()=>ask('pstack-approval-one'))
 const task={id:'test',revision:1,pendingWrite:{file:'x',before:'digest'}}
 const publish=()=>channel('pstack.persist').publish({data:{coordinatorSessionId:'root',tasks:[task]}})
 publish()
 task.pendingWrite.failure='receipt lost'
 publish()
 delete task.pendingWrite
 task.snapshots=[{file:'x',seq:1,before:'digest',after:'new'}]
 publish()
 const rows=fs.readFileSync(home+'/events','utf8').trim().split('\n').map(JSON.parse).filter(e=>e.kind==='write-state')
 assert.deepEqual(rows.map(e=>e.phase),['dispatch','unknown','confirmed'])
 const gate=writes({},2000)
 gate.update(rows[0])
 assert.throws(()=>gate.update(rows[1]),/unknown/)
 assert.throws(()=>gate.update(rows[2]),/unknown/)
})

import {generateKeyPairSync,sign} from 'node:crypto'
import {verifyEnvelope,consume} from './r458-grant.mjs'
import {digest,protocol} from './r-business.mjs'
import {sourceId} from './r45-safety.mjs'
import {pins} from './r45.mjs'
import {writes} from './r458-writes.mjs'
test('test domain never authorizes production, never reuses a nonce',async t=>{
 const fs=await import('node:fs')
 const ledger=fs.mkdtempSync('/private/tmp/authorization-fixture-')
 t.after(()=>fs.rmSync(ledger,{recursive:true,force:true}))
 const keys={},endpoint='https://offline.invalid/model',domain='test-only'
 const scope=[domain,sourceId(),pins,fake.model,600,'single-old-todo-once','isolated-task-upgrade-only']
 function envelope(role,body){
   const pair=generateKeyPairSync('ed25519')
   const publicKey=pair.publicKey.export({format:'der',type:'spki'}).toString('base64')
   keys[role]=digest(publicKey)
   const signature=sign(null,Buffer.from(JSON.stringify([protocol,role,scope,body])),pair.privateKey).toString('base64')
   return {body,signature,publicKey}
 }
 const quote={...fake,source:'offline fixture',billing:'tokens-only',rounding:'per-request-micro-ceil',issued:Date.now(),cacheIncluded:true,otherCharges:0,
   context:128000,completion:4096,armTokens:200000,totalTokens:600000,armMoney:250000,totalMoney:750000}
 const spec={nonce:digest('fixture'),endpoint,quote,expires:fake.expires}
 const packet={operator:envelope('operator',spec),user:envelope('user',{approval:digest(spec)})}
 const read=(p,d=domain)=>verifyEnvelope({keys,endpoint},p,d)
 assert.deepEqual(read(packet),spec)
 assert.throws(()=>read(packet,'r45.8-close'))
 assert.throws(()=>read({operator:packet.operator}))
 const other=structuredClone(packet)
 other.operator.body.quote.armTokens++
 assert.throws(()=>read(other))
 consume(ledger,spec)
 assert.throws(()=>consume(ledger,spec),{code:'EEXIST'})
 for(const change of [{expires:1},{otherCharges:1},{cacheIncluded:false},{armTokens:1}]){
   const body={...spec,quote:{...quote,...change}}
   assert.throws(()=>read({operator:envelope('operator',body),user:envelope('user',{approval:digest(body)})}))
 }
})
test('unknown and expired operations stay fenced after late confirmation',()=>{
 let t=0
 for(const reason of ['unknown','timeout','end']){
   const m=writes({},100,()=>t)
   m.update({phase:'dispatch',op:'1'})
   m.update({phase:'dispatch',op:'2'})
   m.update({phase:'confirmed',op:'2'})
   if(reason==='unknown')assert.throws(()=>m.update({phase:'unknown',op:'1'}))
   if(reason==='timeout')t+=101
   assert.throws(()=>m.check(reason==='end'))
   assert.throws(()=>m.update({phase:'confirmed',op:'1'}))
   assert.throws(()=>m.check())
 }
})
