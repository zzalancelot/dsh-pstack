import {hostCases} from './r-host-tests.mjs'
hostCases('r26',1,`
test('r26 scoped evidence releases successor but never replaces aggregate review',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'compose',[{id:'part',prompt:'first',outputFile:'part.mjs'},{id:'end',prompt:'connect',dependencies:['part'],outputFile:'end.mjs'}])
 const first=await f.started(r.tasks[0])
 const publish=async(task,file)=>{
   await f.plan(task,file)
   await f.tasks.withWriteLease(f.agents.get(task.sessionId).session,f.cwd,{path:file},()=>writeFile(join(f.cwd,file),'export const value=1'))
 }
 await publish(first,'part.mjs')
 const check=(task,componentFile)=>f.definitions.get('pstack_check').definition.execute({suite:'node',componentFile},{agent:f.agents.get(task.sessionId),signal:new AbortController().signal})
 await assert.rejects(check(first,'../escape.test.mjs'),/component/)
 await writeFile(join(f.cwd,'part.test.mjs'),"import './part.mjs'")
 const normal=f.services.tools.execute
 f.services.tools.execute=async req=>{
   assert.ok(JSON.parse(req.calls[0].arguments).command.endsWith('node --test --test-reporter=tap ./part.test.mjs'))
   return {results:[{result:{value:{exitCode:0,stdout:{text:'ok 1 - independent behavior'}}}}]}
 }
 const valid=f.services.tools.execute
 f.services.tools.execute=async()=>({results:[{result:{value:{exitCode:0,stdout:{text:'ok 1 - ./part.test.mjs'}}}}]})
 assert.equal((await check(first,'part.test.mjs')).passed,false)
 f.services.tools.execute=valid
 const result=await check(first,'part.test.mjs')
 assert.equal(result.componentFile,'part.test.mjs')
 assert.equal(result.passed,true)
 await f.work(first,{action:'report',verdict:'PASS',evidence:'component passed'})
 f.stop(first)
 await f.sync()
 f.services.tools.execute=normal
 const next=await f.started(await f.tasks.get(f.root,r.tasks[1].id))
 await publish(next,'end.mjs')
 await assert.rejects(check(next,'part.test.mjs'),/component/)
 await f.finish(next)
 const review=await f.started((await f.view()).goals[0].tasks.at(-1))
 await assert.rejects(check(review,'part.test.mjs'),/component/)
 assert.ok((await savedR(f)).tasks.at(-1).mandatorySuites.includes('node'))
 await f.check(review)
 assert.equal((await savedR(f)).tasks.at(-1).checks.at(-1).componentFile,undefined)
})
`)
