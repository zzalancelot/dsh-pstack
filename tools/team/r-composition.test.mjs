import {hostCases} from './r-host-tests.mjs'
hostCases('r15',1,`
test('r15 independent composition requires all upstream checks and retracts on regression',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 async function publish(file,upstream=[]){
  const batch=await teamBatch(f,'make '+file,[{id:'write',prompt:'create',outputFile:file,...upstream.length?{upstream}:{}}])
  await f.sync()
  const task=await f.started(await f.tasks.get(f.root,batch.tasks[0].id))
  await f.plan(task,file)
  await f.tasks.withWriteLease(f.agents.get(task.sessionId).session,f.cwd,{path:file},()=>writeFile(join(f.cwd,file),'ok'))
  await f.finish(task)
  const review=await f.started((await f.view()).goals.at(-1).tasks.at(-1))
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
  assert.equal((await f.view()).goals.at(-1).status,'verified')
  return task.id
 }
 const left=await publish('left')
 const right=await publish('right')
 await publish('join',[left,right])
 await writeFile(join(f.cwd,'left'),'external')
 await f.sync()
 assert.deepEqual((await f.view()).goals.map(g=>g.status),['failed','verified','failed'])
})
`)
