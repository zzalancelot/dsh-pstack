import {hostCases} from './r-host-tests.mjs'
hostCases('r14',5,`
async function waitingUnit(t,team='lite'){
 const f=await fullFixture(t,{team})
 const source=await teamBatch(f,'source',[{id:'source',prompt:'create',outputFile:'a'}])
 const decide=(goalId,approvalId,answer)=>f.control(goalId,{action:'decide',approvalId,answer},'user')
 if(team==='standard')await decide(source.goalId,(await f.view()).goals[0].approvals[0].id,'approve')
 const first=await f.started(await f.tasks.get(f.root,source.tasks[0].id))
 const downstream=await teamBatch(f,'second',[{id:'join',prompt:'combine',outputFile:'b',upstream:[first.id]}])
 f.stop(first)
 await f.sync()
 await f.sync()
 const data=await savedR(f)
 const retry=data.tasks.find(t=>t.retryOf===first.id)
 assert.ok(retry)
 const read=async()=>(await savedR(f)).tasks.find(t=>t.id===downstream.tasks[0].id)
 return {f,source,downstream,first,read,retry,decide}
}
test('r14 external waiter consumes only newly verified replacement evidence',async t=>{
 const {f,retry,first,read}=await waitingUnit(t)
 const fresh=await f.started(await f.tasks.get(f.root,retry.id))
 await f.plan(fresh,'a')
 await f.tasks.withWriteLease(f.agents.get(fresh.sessionId).session,f.cwd,{path:'a'},()=>writeFile(join(f.cwd,'a'),'ok'))
 await f.finish(fresh)
 assert.equal((await read()).sessionId,undefined)
 const review=await f.started((await f.view()).goals[0].tasks.at(-1))
 await f.check(review)
 await f.work(review,{action:'report',verdict:'PASS',evidence:'verified',coverage:['verified']})
 finishChild(f,review)
 f.stop(review)
 await f.sync()
 await f.sync()
 await f.started(await f.tasks.get(f.root,(await read()).id))
 const consumer=await read()
 assert.equal((await f.view()).goals[0].status,'verified')
 assert.equal(consumer.status,'running',consumer.error)
 assert.equal(consumer.inputs[0].taskId,retry.id)
 assert.equal(consumer.inputs[0].digest,(await savedR(f)).tasks.find(x=>x.id===retry.id).outputVersion.digest)
 assert.ok(consumer.inputs[0].digest)
 await assert.rejects(f.work(first,{action:'report',verdict:'PASS',evidence:'late'}))
 await f.plan(consumer,'b')
 await writeFile(join(f.cwd,'a'),'external')
 await assert.rejects(f.tasks.withWriteLease(f.agents.get(consumer.sessionId).session,f.cwd,{path:'b'},()=>assert.fail('stale write')),/Changed prerequisite|Stale upstream/)
})
test('r14 a manual second hop with new work never inherits downstream authority',async t=>{
 const {f,source,first,retry,read}=await waitingUnit(t)
 const job=await f.started(await f.tasks.get(f.root,retry.id))
 f.stop(job)
 await f.sync()
 assert.equal((await read()).status,'failed')
 await f.control(source.goalId,{action:'retry',taskId:retry.id,freshWorker:true,prompt:'different contract'},'user')
 await f.sync()
 const data=await savedR(f)
 const last=data.tasks.find(t=>t.retryOf===retry.id)
 assert.ok(last)
 assert.equal(data.tasks.find(t=>t.id===first.id).retriedBy,retry.id)
 assert.equal(data.tasks.find(t=>t.id===retry.id).retriedBy,last.id)
 const waiter=await read()
 assert.equal(waiter.inputs[0].taskId,retry.id)
 assert.equal(waiter.inputs[0].digest,undefined)
 assert.equal(waiter.sessionId,undefined)
 assert.equal(waiter.status,'failed')
})
for(const action of ['withdraw','revise'])test('r14 replacement cannot outlive '+action,async t=>{
 const {f,source,retry,read}=await waitingUnit(t)
 assert.equal((await read()).status,'parked')
 await f.control(source.goalId,action==='withdraw'?{action,revision:1}:{action,taskIds:[retry.id],prompt:'change'},'user')
 await f.sync()
 const blocked=await read()
 assert.equal(blocked.sessionId,undefined)
 assert.equal(blocked.status,'failed')
 assert.match(blocked.error,/Stale upstream/)
})
test('r14 source and consumer Standard approvals remain separate across replacement',async t=>{
 const {f,source,downstream,read,retry,decide}=await waitingUnit(t,'standard')
 const [a,b]=(await f.view()).goals
 assert.equal(a.approvals.length,2)
 assert.equal(a.approvals[1].status,'pending')
 assert.equal(retry.sessionId,undefined)
 assert.equal((await read()).approvalId,b.approvals[0].id)
 await decide(downstream.goalId,b.approvals[0].id,'approve')
 assert.equal((await read()).status,'parked')
 await decide(source.goalId,a.approvals[1].id,'reject')
 await f.sync()
 assert.equal((await read()).sessionId,undefined)
 assert.equal((await read()).status,'failed')
 assert.equal((await savedR(f)).tasks.length,3)
})
`)

import {rebindWaiters} from './r-upstream.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'

function chain(){
 const goal={id:'source',revision:2,teamId:'team'}
 const consumer={id:'target',revision:4,teamId:'team'}
 const base={goalId:goal.id,memberId:'worker',role:'worker',revision:2,parallelId:'publish',outputFile:'a'}
 const old={...base,id:'first',status:'failed',retriedBy:'second'}
 const next={...base,id:'second',status:'queued',retryOf:'first',freshSession:true}
 const waiter={id:'read',goalId:consumer.id,revision:4,status:'parked',role:'worker',memberId:'reader',
   inputs:[{taskId:old.id,file:'a',revision:2}],blockers:['other',old.id]}
 const data={team:{enabled:true,id:'team'},tasks:[old,next,waiter],goals:[goal,consumer]}
 return {old,next,goal,consumer,waiter,bind:()=>rebindWaiters(data,goal,old,next)}
}
test('only the exact host-created edge can migrate unstarted evidence-free consumers',()=>{
 for(const [target,changes] of [
   ['next',{goalId:'other'}],['next',{revision:3}],['next',{retryOf:'unrelated'}],['next',{retriedBy:'first'}],
   ['next',{outputFile:'elsewhere'}],['next',{requiredMode:'standard'}],['next',{memberId:'other'}],
   ['old',{granted:true}],['old',{snapshots:[{}]}],['old',{pendingWrite:{}}],['old',{baseline:{}}],
   ['old',{outputVersion:{}}],['old',{plan:'writes'}],['goal',{withdrawal:{}}],['goal',{revision:3}],
   ['consumer',{withdrawal:{}}],['consumer',{teamId:'other'}],['waiter',{sessionId:'started'}],
   ['waiter',{inputs:[{taskId:'first',file:'a',revision:2,digest:'pinned'}]}]
 ]){
   const fixture=chain()
   Object.assign(fixture[target],changes)
   const before=structuredClone(fixture.waiter)
   fixture.bind()
   assert.deepEqual(fixture.waiter,before)
 }
 const {bind,waiter}=chain()
 bind()
 bind()
 assert.deepEqual(waiter.inputs,[{taskId:'second',file:'a',revision:2}])
 assert.deepEqual(waiter.blockers,['other','second'])
})
