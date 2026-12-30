import {hostCases} from './r-host-tests.mjs'
hostCases('r45',5,`
test('r45 project archive degrades on unsafe, missing and oversized inputs',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const {stamp,archive,recoverCopy}=await import('../lib/r46-version.mjs')
 const tree={cwd:f.cwd,data:{tasks:[]}},job={goalId:'g',revision:1,id:'w',writeScopes:['a.mjs']}
 const put=(file,body)=>writeFile(join(f.cwd,file),body)
 let i=0
 const snapshot=async()=>{
   const c={id:String(++i),version:await stamp(tree,job)}
   archive(tree,job,c)
   return c.snapshot
 }
 await put('a.mjs','export const x=1')
 assert.equal((await snapshot()).kind,'files')
 await put('a.test.mjs',"import './a.mjs'")
 assert.equal((await snapshot()).kind,'project')
 const ref=job.recoverable.at(-1)
 const path=join(f.cwd,'.pstack/versions46',ref.key)
 const data=JSON.parse(await readFile(path))
 data.data.pop()
 await writeFile(path,JSON.stringify(data))
 assert.throws(()=>recoverCopy(f.cwd,job,ref.check),/mismatch/)
 for(const src of ["import './missing.mjs'","import '../secret.mjs'","import '/tmp/no.mjs'","import(name)","const apiKey='LOCAL_ONLY_KEY'","a".repeat(2097153)]){
   await put('a.mjs',src)
   assert.equal((await snapshot()).kind,'incomplete')
 }
 const {symlink}=await import('node:fs/promises')
 await rm(join(f.cwd,'a.mjs'))
 await symlink('a.test.mjs',join(f.cwd,'a.mjs'))
 assert.equal((await snapshot()).kind,'incomplete')
})
for(const spec of ["'./nested.mjs'","/* local */ './nested.mjs'","\\n // local\\n './nested.mjs'"])test('r45 nested dependency replacement stales a sealed goal '+spec,async t=>{
 const f=await fullFixture(t,{team:'lite'})
 await writeFile(join(f.cwd,'nested.mjs'),'export const a=1')
 await writeFile(join(f.cwd,'b.mjs'),"export * from "+spec)
 const a=await f.started((await teamBatch(f,'nested',[{id:'a',prompt:'a'}])).tasks[0])
 await f.tasks.withWriteLease(f.agents.get(a.sessionId).session,f.cwd,{path:'index.mjs'},()=>writeFile(join(f.cwd,'index.mjs'),"export * from './b.mjs'"))
 await f.finish(a)
 const r=(await savedR(f)).tasks.at(-1)
 const v=await f.started(f.tasks.get(f.root,r.id))
 const c=await f.check(v)
 await f.work(v,{action:'report',verdict:'PASS',evidence:'verified',coverage:{C1:[c.id]}})
 finishChild(f,v);f.stop(v);await f.sync()
 assert.equal((await savedR(f)).goals[0].status,'verified')
 await writeFile(join(f.cwd,'nested.mjs'),'export const a=2')
 await f.sync()
 assert.equal((await savedR(f)).goals[0].status,'stale')
})
test('r45 dependency change mid check prevents promotion and archive',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const job=await f.started((await teamBatch(f,'dep',[{id:'a',prompt:'a'}])).tasks[0])
 await f.plan(job,'main.mjs')
 const file=join(f.cwd,'dep.mjs')
 await writeFile(file,'export const x=1')
 const run=f.services.tools.execute
 f.services.tools.execute=async req=>{await writeFile(file,'export const x=2');return run(req)}
 await f.check(job)
 const d=(await savedR(f)).tasks[0]
 assert.equal(d.checks.at(-1).passed,false)
 assert.equal(d.checks.at(-1).stale,true)
 assert.equal(d.recoverable,undefined)
})
`)
