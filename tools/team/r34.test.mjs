import {hostCases} from './r-host-tests.mjs'
hostCases('r34',1,`
test('r34 a failed assigned black box cannot be displaced by another suite',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const file='a.test.mjs'
 const r=await teamBatch(f,'tests',[{id:'a',prompt:'verify',outputFile:file},{id:'b',prompt:'combine',dependencies:['a'],outputFile:'entry.mjs'}])
 const job=await f.started(r.tasks[0])
 await f.plan(job,file)
 await writeFile(join(f.cwd,file),'// check')
 await writeFile(join(f.cwd,'other.test.mjs'),'// other')
 const check=componentFile=>f.definitions.get('pstack_check').definition.execute({suite:'node',componentFile},{agent:f.agents.get(job.sessionId),signal:new AbortController().signal})
 let fail=true
 f.services.tools.execute=async()=>({results:[{result:{value:{exitCode:fail?1:0,stdout:{text:'ok 1 - behavior'}}}}]})
 assert.equal((await check(file)).passed,false)
 fail=false
 await assert.rejects(check('other.test.mjs'),/Unrelated/)
 const {componentIssue}=await import('../lib/r-scope.mjs')
 assert.ok(componentIssue(f.cwd,(await savedR(f)).tasks[0]))
 await check(file)
 const task=(await savedR(f)).tasks[0]
 assert.equal(componentIssue(f.cwd,task),undefined)
 assert.ok(componentIssue(f.cwd,{...task,revision:9}))
 await writeFile(join(f.cwd,file),'changed')
 assert.ok(componentIssue(f.cwd,task))
})
`)