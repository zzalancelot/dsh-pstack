import test from 'node:test'
import assert from 'node:assert/strict'
import {outcomes} from './r-product.mjs'
import {hostCases} from './r-host-tests.mjs'
test('R35 current independent checks, cancellation and supersession stay distinct',()=>{
 const g={teamId:'x',id:'g',revision:2,status:'verified',productVerdict:'PASS'}
 const task={goalId:'g',revision:2,role:'acceptance',verdict:'VERIFIED',baseline:{fingerprint:'f'},checks:[]}
 const view=()=>outcomes({team:{id:'x'},goals:[g],tasks:[task],delivery:{inputs:[{id:'h',links:[{goal:'g',revision:2}]}]}})[0]
 assert.equal(view().state,'needs-evidence')
 task.checks.push({terminal:true,passed:true,fingerprint:'f',id:'proof'})
 assert.ok(view().settled)
 task.pendingWrite={}
 assert.equal(view().state,'unconfirmed-write')
 delete task.pendingWrite
 g.withdrawal={state:'withdrawn'}
 assert.equal(view().state,'withdrawn')
 g.revision++
 assert.equal(view().settled,false)
})
hostCases('r35',2,`
test('r35 missing behavior returns to the member and gets a new review',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'missing',[{id:'worker',prompt:'deliver behavior',outputFile:'entry.js'}])
 const job=await f.started(r.tasks[0])
 await f.plan(job,'entry.js')
 await writeFile(join(f.cwd,'entry.js'),'export const active=false')
 await f.finish(job)
 const latest=async()=>f.started((await f.view()).goals[0].tasks.at(-1))
 const review=await latest()
 await f.check(review)
 await f.work(review,{action:'report',verdict:'ISSUES',issueType:'implementation',taskId:job.id,evidence:'missing behavior'})
 f.stop(review);await f.sync()
 const repair=await latest()
 assert.equal(repair.role,'repair')
 await f.plan(repair,'entry.js')
 await writeFile(join(f.cwd,'entry.js'),'export const active=true')
 await f.finish(repair)
 const fresh=await latest()
 assert.equal(fresh.role,'acceptance')
 assert.notEqual(fresh.id,review.id)
})
test('r35 cross-goal writes request independent regression; pauses fence retries',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const file='entry.js'
 const deliver=async id=>{
   const r=await teamBatch(f,id,[{id,prompt:id,outputFile:file}])
   const job=await f.started(r.tasks[0])
   await f.plan(job,file)
   await f.tasks.withWriteLease(f.agents.get(job.sessionId).session,f.cwd,{path:file},()=>writeFile(join(f.cwd,file),id))
   await f.finish(job)
   return f.started((await f.view()).goals.at(-1).tasks.at(-1))
 }
 const review=await deliver('one')
 await f.check(review)
 await f.work(review,{action:'report',verdict:'PASS',evidence:'integration',coverage:['verified']})
 finishChild(f,review);f.stop(review);await f.sync()
 await deliver('two')
 const data=await savedR(f)
 assert.equal(data.goals[0].status,'failed')
 assert.ok(data.tasks.at(-1).regressions.length)
 assert.ok(data.tasks.at(-1).mandatorySuites.includes('node'))
 const {replaceMissing}=await import('../lib/r-integration.mjs')
 const g=data.goals[1],task=data.tasks.find(t=>t.goalId===g.id)
 const missing={id:'m',goalId:g.id,parallelId:'m',revision:g.revision,sessionId:'s',outputFile:file,role:'worker',delivery:'complete',status:'failed',paused:true}
 g.integrations=[{jobs:['m'],revision:g.revision,file}]
 await replaceMissing({data,draining:()=>false},g,[missing],async()=>({running:false}),()=>assert.fail())
})
`)