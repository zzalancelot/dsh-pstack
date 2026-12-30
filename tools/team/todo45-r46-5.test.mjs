import {hostCases} from './r-host-tests.mjs'
hostCases('r45',3,`
test('r45 one explicit resume via control across concurrent retry and restart',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const input=(rpcId,text)=>{
   const message={source:{kind:'user',rpcId},content:[{type:'text',text}]}
   f.root.session.append('user/message',message)
   f.ctx.hooks.get('agent/inbox/claimed')({agent:f.root,message})
 }
 input('h','Hold merge(xs) until I resume it.')
 await teamBatch(f,'hold',[{id:'a',prompt:'hold'}])
 assert.equal((await savedR(f)).tasks.length,0)
 input('r','Resume merge(xs) now.')
 const args={action:'resume',goalId:'hold-1',revision:1,operationId:'resume-1'}
 const run=()=>f.definitions.get('pstack_task_control').definition.execute(args,{agent:f.root,callId:'c'})
 const [one,two]=await Promise.all([run(),run()])
 assert.equal(one.goalId,two.goalId)
 assert.equal(two.replayed,true)
 await assert.rejects(f.control('hold-1',{...args,revision:2}),/Conflicting/)
 const before=await savedR(f)
 assert.equal(before.tasks.length,1)
 assert.equal(before.todoHolds[0].goal,one.goalId)
 await f.unload()
 const cold=f.make()
 assert.equal((await cold.full.control('root',args)).replayed,true)
 assert.equal((await savedR(f)).tasks.length,1)
})
for(const reviewing of [false,true])test('r45 stop during check and fence late results '+reviewing,async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await f.started((await teamBatch(f,'check',[{id:'a',prompt:'check'}])).tasks[0])
 let job=a
 if(reviewing){
   await f.finish(a)
   job=await f.started(f.tasks.get(f.root,(await savedR(f)).tasks.at(-1).id))
 }
 const enter=deferred(),gate=deferred(),original=f.services.tools.execute
 f.services.tools.execute=async arg=>{enter.resolve();await gate.promise;return original(arg)}
 const check=f.check(job)
 await Promise.race([enter.promise,check])
 await f.unload()
 f.states.get(job.sessionId).running=false
 const cold=f.make()
 await cold.list(f.root)
 gate.resolve()
 await assert.rejects(check,/Stale worker host|inactive|abort|closed/i)
 const db=await savedR(f)
 const recovered=db.tasks.find(t=>t.id===job.id)
 assert.equal(recovered.status,'failed')
 assert.equal(recovered.checks.at(-1).passed,false)
 assert.notEqual(db.goals[0].status,'verified')
 assert.equal(db.tasks.length,reviewing?2:1)
})
`)
