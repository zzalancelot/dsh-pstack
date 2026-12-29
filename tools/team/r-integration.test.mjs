import {hostVariants} from './r-pairs.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,appendFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {edition} from './r-edition.mjs'

const scenarios=String.raw`
test('R9 side revision keeps final queue and direct revision remaps dependencies',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'compose',[
  {id:'final',prompt:'compose',integration:true,outputFile:'main.js'},
  {id:'side',prompt:'other',outputFile:'side.js'},
  {id:'finish',prompt:'finish',outputFile:'main.js'}])
 for(const [i,revision] of [[1,2],[0,3]]){
   await f.control(r.goalId,{action:'revise',taskIds:[r.tasks[i].id],prompt:'changed'},'user')
   await f.sync()
   const data=JSON.parse(await readFile(join(f.cwd,'.pstack/workspace-tasks/root.json')))
   const goal=data.goals[0]
   assert.equal(goal.revision,revision)
   assert.deepEqual(goal.integrations.filter(q=>q.revision===revision),[{file:'main.js',jobs:['final','finish'],revision}])
   const [first,last]=['final','finish'].map(job=>data.tasks.find(x=>x.parallelId===job&&x.revision===revision))
   assert.equal(first.outputFile,'main.js')
   assert.ok(last.plannedDependencies.includes(first.id))
   assert.equal(goal.productVerdict,undefined)
 }
})
test('R9 standard retry requests new approval',async t=>{
 const f=await fullFixture(t,{team:'standard'})
 const r=await teamBatch(f,'compose',[{id:'final',prompt:'combine',integration:true,outputFile:'main.js'}])
 const a=(await f.view()).goals[0].approvals[0]
 await f.control(r.goalId,{action:'decide',approvalId:a.id,answer:'approve'},'user')
 f.stop(await f.started(await f.tasks.get(f.root,r.tasks[0].id)))
 await f.sync()
 const g=(await f.view()).goals[0]
 assert.equal(g.tasks.length,2)
 assert.equal(g.tasks[1].sessionId,undefined)
 assert.equal(g.approvals.at(-1).status,'pending')
 assert.notEqual(g.approvals.at(-1).id,a.id)
})
test('R9 queues writers, runs independent jobs and verifies only the composed version',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const path='entry.js'
 const r=await teamBatch(f,'assemble',[
  {id:'left',prompt:'first',outputFile:path},
  {id:'right',prompt:'second',outputFile:path},
  {id:'side',prompt:'independent',outputFile:'side.js'}])
 const [a,b,c]=r.tasks
 const first=await f.started(a)
 assert.equal(b.status,'parked')
 const side=await f.started(c)
 assert.equal(side.status,'running')
 const publish=async(job,file,body)=>{
   await f.plan(job,file)
   await f.tasks.withWriteLease(f.agents.get(job.sessionId).session,f.cwd,{path:file},()=>writeFile(join(f.cwd,file),body))
   await f.finish(job)
 }
 await publish(side,'side.js','ok')
 await publish(first,path,'left')
 const second=await f.started(await f.tasks.get(f.root,b.id))
 assert.equal(second.status,'running')
 await publish(second,path,'left and right')
 const review=await f.started((await f.view()).goals[0].tasks.at(-1))
 assert.equal(review.role,'acceptance')
 await f.check(review)
 await assert.rejects(f.work(review,{action:'report',verdict:'PASS',evidence:'partial',coverage:['verified']}),/Invalid coverage/)
 await f.work(review,{action:'report',verdict:'PASS',evidence:'both connected',coverage:['verified','left passes','right passes']})
 finishChild(f,review)
 f.stop(review)
 await f.sync()
 await f.sync()
 assert.equal((await f.view()).goals[0].status,'verified')
 await writeFile(join(f.cwd,path),'outside')
 await f.sync()
 assert.equal((await f.view()).goals[0].status,'failed')
})
test('R9 safe missing integration receives one fresh replacement and never loops',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'compose',[{id:'final',prompt:'combine',integration:true,outputFile:'main.js'}])
 const job=await f.started(r.tasks[0])
 f.stop(job)
 await f.sync()
 const tasks=(await f.view()).goals[0].tasks
 assert.equal(tasks.length,2)
 const next=await f.started(tasks[1])
 assert.notEqual(next.sessionId,job.sessionId)
 assert.equal(next.retryOf,job.id)
 await assert.rejects(f.work(job,{action:'report',verdict:'PASS',evidence:'old'}))
 f.stop(next)
 await f.sync()
 await f.sync()
 assert.equal((await f.view()).goals[0].tasks.length,2)
})
test('R9 cannot retry withdrawn, refused or uncertain work',async t=>{
 for(const action of ['withdraw','decline','uncertain']){
  const f=await fullFixture(t,{team:action==='decline'?'standard':'lite'})
  const r=await teamBatch(f,'compose',[{id:'assemble',prompt:'assemble',integration:true,outputFile:'main.js'}])
  if(action==='decline'){
    const a=(await f.view()).goals[0].approvals[0]
    await f.control(r.goalId,{action:'decide',approvalId:a.id,answer:'reject'},'user')
  }else{
    const job=await f.started(r.tasks[0])
    if(action==='withdraw')await f.control(r.goalId,{action:'withdraw',revision:1})
    else {
      await f.plan(job,'main.js')
      await assert.rejects(f.tasks.withWriteLease(f.agents.get(job.sessionId).session,f.cwd,{path:'main.js'},async()=>{throw Error('unknown')}))
      f.stop(job)
    }
  }
  await f.sync()
  await f.sync()
  assert.equal((await f.view()).goals[0].tasks.length,1)
 }
})

`
for(const options of hostVariants('integration'))test('R9 integration in exported host '+options.join('+'),t=>{
 const dir=mkdtempSync(join(tmpdir(),'r9-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const runtime=join(dir,'runtime')
 edition('.',runtime,options)
 const file=join(runtime,'scripts/workspace-tasks.test.mjs')
 appendFileSync(file,'\n'+scenarios)
 try{
  const log=execFileSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern=^R9 ',file],
    {cwd:runtime,encoding:'utf8',env:{...process.env,NODE_TEST_CONTEXT:undefined}})
  assert.match(log,/# pass [1-9]/)
  t.diagnostic(log.match(/# pass \d+/)[0])
 }catch(e){throw Error(e.stdout||e.message)}
})
