import {hostCases} from './r-host-tests.mjs'
import {ordered,regressions} from './r-lineage.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
test('R32 refuses unverifiable order, gaps and withdrawal',()=>{
 const g={id:'g',teamId:'t',revision:1,integrations:[{file:'x',revision:1,jobs:['a','b','c']}]}
 const d={goals:[g],team:{id:'t'}}
 const [a,b,c]=['a','b','c'].map((id,i)=>({id,parallelId:id,goalId:'g',revision:1,status:'completed',outputFile:'x',
   plannedDependencies:['a'],report:{verdict:'PASS'},outputVersion:{file:'x',digest:String(i+1)},
   snapshots:[{file:'x',seq:i+1,before:String(i),after:String(i+1)}]}))
 assert.deepEqual(ordered(d,c,[b,a]),[b.outputVersion])
 for(const change of [{pendingWrite:{}},{plannedDependencies:[]},{revision:2},{snapshots:[]},{status:'cancelled'}])
   assert.equal(ordered(d,c,[a,{...b,...change}]),undefined)
 d.tasks=[a];g.history=[{event:'verified'}]
 assert.equal(regressions(d,{teamId:'t'},[b]).length,1)
 g.withdrawal={}
 assert.equal(ordered(d,c,[a,b]),undefined)
 assert.deepEqual(regressions(d,{teamId:'t'},[b]),[])
})
hostCases('r32',1,`
test('r32 third writer consumes the last of two declared prerequisites',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const file='entry.js'
 const r=await teamBatch(f,'entry',['a','b','c'].map(id=>({id,prompt:id,outputFile:file,...id==='c'?{dependencies:['a','b']}:{} })))
 for(const x of r.tasks){
   const job=await f.started(await f.tasks.get(f.root,x.id))
   assert.equal(job.status,'running')
   await f.plan(job,file)
   await f.tasks.withWriteLease(f.agents.get(job.sessionId).session,f.cwd,{path:file},()=>writeFile(join(f.cwd,file),job.id))
   await f.finish(job)
 }
 const data=await savedR(f)
 const {changedInput}=await import('../lib/workspace-goals.mjs')
 await writeFile(join(f.cwd,file),'external')
 assert.match(await changedInput({cwd:f.cwd,data,history:new Map()},data.tasks[2],true),/Changed prerequisite/)
})
`)