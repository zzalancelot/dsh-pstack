import {hostCases} from './r-host-tests.mjs'
hostCases('r15',2,`
for(const replace of [false,true])test('r15 composition binds current evidence after replacement='+replace,async t=>{
 const f=await fullFixture(t,{team:'lite'})
 async function publish(file,upstream=[],queued){
  const batch=queued??await teamBatch(f,'make '+file,[{id:'write',prompt:'create',outputFile:file,...upstream.length?{upstream}:{}}])
  await f.sync()
  const task=await f.started(await f.tasks.get(f.root,batch.tasks[0].id))
  await f.plan(task,file)
  await f.tasks.withWriteLease(f.agents.get(task.sessionId).session,f.cwd,{path:file},()=>writeFile(join(f.cwd,file),'ok'))
  await f.finish(task)
  const owner=(await savedR(f)).goals.findIndex(g=>g.id===task.goalId)
  const review=await f.started((await f.view()).goals[owner].tasks.at(-1))
  await f.check(review)
  const pass=coverage=>f.work(review,{action:'report',verdict:'PASS',evidence:'verified',coverage})
  if(upstream.length){
    const snapshot=(await savedR(f)).tasks.find(x=>x.id===review.id)
    assert.deepEqual(snapshot.composition.map(x=>x.task),upstream)
    assert.ok(snapshot.composition.every(x=>x.digest&&x.checks.length))
    await assert.rejects(pass(['verified']),/Invalid coverage/)
  }
  await pass(['verified',...upstream.map(id=>'rechecked '+id)])
  finishChild(f,review)
  f.stop(review)
  await f.sync()
  assert.equal((await f.view()).goals[owner].status,'verified')
  return task.id
 }
 const right=await publish('right')
 let left,queued
 if(replace){
   const original=await teamBatch(f,'left',[{id:'producer',prompt:'create',outputFile:'left'}])
   const old=await f.started(original.tasks[0])
   queued=await teamBatch(f,'later',[{id:'consumer',prompt:'combine',outputFile:'join',upstream:[old.id,right]}])
   f.stop(old)
   await f.sync()
   const replacement=(await savedR(f)).tasks.find(t=>t.retryOf===old.id)
   assert.ok(replacement)
   left=await publish('left',[],{tasks:[replacement]})
 }else left=await publish('left')
 await publish('join',[left,right],queued)
 await writeFile(join(f.cwd,'left'),'external')
 await f.sync()
 assert.deepEqual((await f.view()).goals.map(g=>g.status),['verified','failed','failed'])
})
`)
