import {hostCases} from './r-host-tests.mjs'
hostCases('r27',2,`
for(const manual of [true,false])test('r27 conditional integration pause and explicit hold '+manual,async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'combine',[{id:'before',prompt:'part',outputFile:'part.mjs'},{id:'wire',prompt:'wire',integration:true,dependencies:['before'],outputFile:'entry.mjs'}])
 const first=await f.started(r.tasks[0]),taskId=r.tasks[1].id
 const pause={action:'pause',taskId,resumeWhenReady:true,revision:1}
 await assert.rejects(f.control(r.goalId,pause,'user'),/conditional/)
 await f.control(r.goalId,pause,'parent')
 if(manual)await f.control(r.goalId,{action:'pause',taskId},'user')
 await f.plan(first,'part.mjs')
 await f.tasks.withWriteLease(f.agents.get(first.sessionId).session,f.cwd,{path:'part.mjs'},()=>writeFile(join(f.cwd,'part.mjs'),'export const price=3'))
 await f.finish(first)
 await f.sync()
 const rows=(await f.view()).delivery.closeout
 assert.ok(rows.some(x=>x.task===taskId&&x.entry==='entry.mjs'))
 const next=await f.tasks.get(f.root,taskId)
 if(manual){
   assert.equal(next.status,'parked')
   assert.equal(rows.find(x=>x.task===taskId).state,'paused')
   await f.control(r.goalId,{action:'resume',taskId},'user')
 }
 const entry=await f.started(await f.tasks.get(f.root,taskId))
 assert.equal(entry.status,'running')
 await f.plan(entry,'entry.mjs')
 await f.tasks.withWriteLease(f.agents.get(entry.sessionId).session,f.cwd,{path:'entry.mjs'},()=>writeFile(join(f.cwd,'entry.mjs'),'export {price} from "./part.mjs"'))
 await f.finish(entry)
 assert.ok((await savedR(f)).tasks.at(-1).criteria.some(s=>s.includes('part.mjs')&&s.includes('entry.mjs')))
})
`)
