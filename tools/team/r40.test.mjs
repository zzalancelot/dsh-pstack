import {hostCases} from './r-host-tests.mjs'
hostCases('r40',1,`
test('r40 automatic grant, conflict and unknown',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const start=async id=>f.started((await teamBatch(f,id,[{id,prompt:id}])).tasks[0])
 const a=await start('alpha'),b=await start('beta')
 const run=(x,fn,path='unit.js')=>f.tasks.withWriteLease(f.agents.get(x.sessionId).session,f.cwd,{path},fn)
 const ready=Promise.withResolvers(),go=Promise.withResolvers()
 const first=run(a,async()=>{ready.resolve();await go.promise;await writeFile(join(f.cwd,'unit.js'),'A')})
 await Promise.race([ready.promise,first])
 const second=run(b,()=>assert.fail())
 go.resolve()
 await first
 assert.equal((await second).value.state,'reread')
 await assert.rejects(run(a,()=>assert.fail(),'../oops'))
 await assert.rejects(run(a,()=>{throw Error('lost')}),/lost/)
 await assert.rejects(run(b,()=>assert.fail()),/Unconfirmed/)
 assert.ok((await savedR(f)).tasks[0].pendingWrite)
})
`)