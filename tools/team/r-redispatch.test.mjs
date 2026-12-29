import {hostCases} from './r-host-tests.mjs'
hostCases('r14',2,`
test('r14 fresh ordinary replacement releases only its own dependents',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'unit',[
  {id:'source',prompt:'write',outputFile:'a'},
  {id:'join',prompt:'combine',outputFile:'b',dependencies:['source']}])
 const first=await f.started(r.tasks[0])
 f.stop(first)
 await f.sync()
 const group=(await savedR(f)).tasks
 const retry=group.find(x=>x.retryOf===first.id)
 assert.ok(retry)
 assert.equal(group.find(x=>x.id===r.tasks[1].id).status,'parked')
 const fresh=await f.started(await f.tasks.get(f.root,retry.id))
 assert.notEqual(fresh.sessionId,first.sessionId)
 await f.plan(fresh,'a')
 await f.tasks.withWriteLease(f.agents.get(fresh.sessionId).session,f.cwd,{path:'a'},()=>writeFile(join(f.cwd,'a'),'ok'))
 await f.finish(fresh)
 const next=await f.started(await f.tasks.get(f.root,r.tasks[1].id))
 assert.equal(next.status,'running')
 await assert.rejects(f.work(first,{action:'report',verdict:'PASS',evidence:'late'}))
})
test('r14 recovery budget does not authorize repeated restarts or cancelled work',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'unit',[{id:'writer',prompt:'write',outputFile:'x'},{id:'other',prompt:'side',outputFile:'y'}])
 await f.control(r.goalId,{action:'cancel',taskId:r.tasks[1].id})
 f.stop(await f.started(r.tasks[0]))
 await f.sync()
 const replacement=(await savedR(f)).tasks.find(t=>t.retryOf)
 assert.ok(replacement)
 f.stop(await f.started(await f.tasks.get(f.root,replacement.id)))
 await f.sync()
 await f.sync()
 assert.equal((await savedR(f)).tasks.length,3)
})
`)
