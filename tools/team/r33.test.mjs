import {hostCases} from './r-host-tests.mjs'
hostCases('r33',1,`
test('r33 visibility loss prevents invocation and ambiguous writes survive reload',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'doc',[{id:'doc',prompt:'publish',outputFile:'doc.md'}])
 const j=await f.started(r.tasks[0]),session=f.agents.get(j.sessionId).session
 await f.plan(j,'doc.md')
 const {inspectTool}=await import('../lib/r-dispatch.mjs')
 const probe=()=>inspectTool({get:()=>({})},{name:'write',callId:'c',agent:{}})
 const write=(fn,check)=>f.tasks.withWriteLease(session,f.cwd,{path:'doc.md'},fn,check)
 await assert.rejects(write(()=>assert.fail(),()=>({visible:false})),/Unavailable/)
 assert.ok(!(await savedR(f)).tasks[0].pendingWrite)
 await write(async()=>({isError:true,error:{message:'unknown tool'}}),probe)
 const task=(await savedR(f)).tasks[0]
 assert.equal(task.pendingWrite.failure,'unknown-tool')
 assert.equal(task.pendingWrite.dispatch.callId,'c')
 await assert.rejects(write(()=>assert.fail(),probe),/Unconfirmed/)
})
`)