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
 const cases=[['missing',/usage/],['pending',/pending write/],['silent',/heartbeat/],['timeout',/unsettled|abort/i],['exception',/child exit/]]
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
       if(['timeout','missing'].includes(fault))assert.ok(r.uncertain)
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
 apply({get:key=>services[key],on(){},effect(fn){cleanup.push(fn)}})
 const card={id:'one',kind:'upgrade',status:'pending',revision:1,taskIds:['task']}
 channel('pstack.persist').publish({data:{coordinatorSessionId:'root',tasks:[{id:'task',approvalId:'one',revision:1}],goals:[{approvals:[card]}]}})
 const ask=(id,owner='root')=>services.userQuestions.ask({agent:{session:{id:owner}},questions:[{id,intent:{approve:'\u5141\u8bb8\u5f00\u542f /pstack'}}]})
 assert.equal(ask('product'),'manual')
 assert.throws(()=>ask('pstack-approval-one','other'))
 assert.equal((await ask('pstack-approval-one')).answers.length,1)
 assert.throws(()=>ask('pstack-approval-one'))
})
