import {hostCases} from './r-host-tests.mjs'
hostCases('r28',1,`
test('r28 reject before lease, retain pending after an ambiguous dispatch',async t=>{
 const {argumentIssue,dispatchIssue}=await import('../lib/r-tools.mjs')
 const f=await fullFixture(t,{team:'lite'})
 for(const pattern of ['src/{a,b}.js','../*','.git/HEAD','/a','[ab]*','!(a)'])
   assert.match(argumentIssue('glob',{pattern},f.cwd),/one simple/)
 assert.equal(argumentIssue('glob',{pattern:'src/**/*.mjs'},f.cwd),undefined)
 assert.match(argumentIssue('grep',{path:'../elsewhere'},f.cwd),/project/)
 const r=await teamBatch(f,'edit',[{id:'write',prompt:'edit',outputFile:'sample.js'}])
 const job=await f.started(r.tasks[0]), agent=f.agents.get(job.sessionId)
 await f.plan(job,'sample.js')
 const exec={agent,name:'write',arguments:{path:'sample.js'}}
 assert.match(dispatchIssue({get:()=>undefined},exec),/before dispatch/)
 assert.match(dispatchIssue({get:()=>{throw Error()}},exec),/before dispatch/)
 assert.equal((await savedR(f)).tasks[0].pendingWrite,undefined)
 assert.equal(dispatchIssue({get:(name,a)=>a===agent&&name==='write'?{}:undefined},exec),undefined)
 await f.tasks.withWriteLease(agent.session,f.cwd,exec.arguments,async()=>({isError:true,error:{message:'unknown tool'}}))
 assert.equal((await savedR(f)).tasks[0].pendingWrite.file,'sample.js')
 await assert.rejects(f.tasks.withWriteLease(agent.session,f.cwd,exec.arguments,async()=>{}),/Unconfirmed write/)
})
`)
