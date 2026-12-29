import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,readFileSync,appendFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {edition} from './r-edition.mjs'
import {begin,extract,recover} from './r-journal.mjs'
const dir=t=>{
 const root=mkdtempSync(join(tmpdir(),'edition-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 return root
}
test('R journal protects Git changes and extracts without overwriting',async t=>{
 const cwd=dir(t),file=join(cwd,'x')
 const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','user.name=R','-c','user.email=r@example.org',...args],{cwd})
 git('init','-q')
 writeFileSync(file,'base')
 git('add','x')
 git('commit','-qm','base')
 const runtime=join(cwd,'runtime')
 edition('.',runtime)
 const {projectFingerprint}=await import(join(runtime,'lib/project-checks.mjs'))
 const task={baseline:{files:[]},status:'running',granted:true},tree={cwd,data:{tasks:[task]}}
 const capture=async()=>{task.baseline.files=[];await projectFingerprint(cwd,null,['x'],task.baseline.files)}
 const start=()=>begin(tree,task,'x',async()=>{})
 await capture()
 writeFileSync(file,'user')
 await assert.rejects(start(),/changed/)
 await capture()
 await assert.rejects(start(),/Protected/)
 git('add','x')
 await assert.rejects(start(),/Protected/)
 git('commit','-qm','user')
 for(const value of ['one','two']){
   const j=await start()
   j.ready()
   writeFileSync(file,value)
   j.finish()
 }
 writeFileSync(file,'latest')
 const restored=task.snapshots.map(s=>readFileSync(extract(s),'utf8'))
 assert.deepEqual(restored,['user','one'])
 assert.equal(readFileSync(file,'utf8'),'latest')
 await assert.rejects(start(),/changed/)
 writeFileSync(file,'two')
 const j=await start()
 const data=structuredClone(tree.data)
 recover(data);recover(data)
 assert.equal(data.tasks[0].status,'cancelling')
 await assert.rejects(begin({data,cwd},data.tasks[0],'x',async()=>{}),/Unresolved/)
 task.status='cancelled'
 assert.throws(()=>j.ready(),/Stale/)
})
for(const flags of [[],['waits'],['fresh'],['waits','fresh','elastic','recovery']]){
 test('Evidence and time accounting '+JSON.stringify(flags),async t=>{
   const runtime=join(dir(t),'runtime'),cwd=dir(t)
   edition('.',runtime,flags)
   const {recordDeliveries}=await import(join(runtime,'lib/persistent-team.mjs'))
   const {advanceGoals}=await import(join(runtime,'lib/workspace-goals.mjs'))
   const {projectFingerprint}=await import(join(runtime,'lib/project-checks.mjs'))
   const task={id:'review',goalId:'one',revision:1,status:'parked',paused:true,role:'acceptance'}
   const data={team:{enabled:true,members:[]},tasks:[task]}
   recordDeliveries(data);recordDeliveries(data)
   task.paused=false
   task.waitCause='file'
   recordDeliveries(data)
   task.status='completed'
   recordDeliveries(data)
   assert.deepEqual(task.waits?.map(s=>s.reason),flags.includes('waits')?['pause','file']:undefined)
   assert.ok(!task.waits||task.waits.every(s=>s.end>=s.start))
   const path=join(cwd,'module.js')
   writeFileSync(path,'original')
   task.verdict='VERIFIED'
   task.baseline={fingerprint:await projectFingerprint(cwd)}
   for(const changed of [false,true]){
     const goal={teamId:'team',id:'one',revision:1,status:'acceptance',approvals:[],history:[]}
     data.goals=[goal]
     if(changed)writeFileSync(path,'edited')
     await advanceGoals({cwd,data})
     assert.equal(goal.status,changed&&flags.includes('fresh')?'failed':'verified')
   }
 })
}
const stage=process.env.TEAM_R_STAGE
for(const variant of [['recovery','waits','elastic','fresh'],...stage?[[stage],[stage,'elastic']]:[]])
test('R Git and Node business smoke with revocation '+variant.join('+'),t=>scenario(t,variant,`
test('R fixture verifies shipped behavior and revokes changed output',async t=>{
 const {execFileSync}=await import('node:child_process')
 const f=await fullFixture(t,{team:'standard'})
 const cwd=f.cwd
 const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','user.name=R','-c','user.email=r@example.org',...args],{cwd})
 git('init','-q')
 const spec="import test from 'node:test';import assert from 'node:assert/strict';import {total} from './cart.mjs';test('cart',()=>assert.equal(total([4,6]),10))"
 await writeFile(join(cwd,'cart.test.mjs'),spec)
 git('add','cart.test.mjs')
 git('commit','-qm','cart contract')
 const check=()=>execFileSync(process.execPath,['--test','cart.test.mjs'],{cwd,stdio:'pipe',env:{PATH:process.env.PATH}}).toString()
 f.services.tools.execute=async()=>({results:[{result:{isError:false,value:{exitCode:0,stdout:{text:check()}}}}]})
 const receipt=await teamBatch(f,'cart',[{id:'cart',prompt:'total',outputFile:'cart.mjs'}])
 const approvalId=(await f.view()).goals[0].approvals[0].id
 await f.control(receipt.goalId,{action:'decide',answer:'approve',approvalId},'user')
 const job=await f.started((await f.view()).goals[0].tasks[0])
 assert.equal(job.mode,'standard')
 await f.plan(job,'cart.mjs')
 const session=f.agents.get(job.sessionId).session
 const publish=code=>f.tasks.withWriteLease(session,cwd,{path:'cart.mjs'},()=>writeFile(join(cwd,'cart.mjs'),code))
 await publish('export const total=items=>items.length')
 assert.throws(check)
 await publish('export const total=items=>items.reduce((a,b)=>a+b,0)')
 await f.check(job)
 await f.work(job,{action:'report',verdict:'PASS',evidence:'cart suite passed'})
 finishChild(f,job)
 f.stop(job)
 await f.sync()
 const review=await f.started((await f.view()).goals[0].tasks.at(-1))
 assert.equal(review.role,'acceptance')
 assert.notEqual(review.sessionId,job.sessionId)
 await f.check(review)
 await f.work(review,{action:'report',verdict:'PASS',evidence:'cart',coverage:['verified']})
 finishChild(f,review)
 f.stop(review)
 await f.sync()
 assert.equal((await f.view()).goals[0].status,'verified')
 await writeFile(join(cwd,'cart.mjs'),'export const total=()=>0')
 await f.sync()
 assert.equal((await f.view()).goals[0].status,'failed')
 assert.throws(check)
 assert.equal(await readFile(join(cwd,'cart.test.mjs'),'utf8'),spec)
})
`))
function scenario(t,flags,code,pattern='^R fixture'){
 const runtime=join(dir(t),'runtime')
 edition('.',runtime,flags)
 const file=join(runtime,'scripts/workspace-tasks.test.mjs')
 appendFileSync(file,'\n'+code)
 const run=execFileSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern='+pattern,file],{cwd:runtime,encoding:'utf8',stdio:'pipe',env:{...process.env,NODE_TEST_CONTEXT:undefined}})
 assert.match(run,/# pass [1-9]/)
}
test('Elastic admission counts other projects, cancellation, contraction and release',async t=>{
 const runtime=join(dir(t),'runtime')
 edition('.',runtime,['elastic'])
 const {createTaskScheduler}=await import(join(runtime,'lib/workspace-scheduler.mjs'))
 const {normalizeConfig}=await import(join(runtime,'lib/settings.mjs'))
 assert.equal(normalizeConfig({persistentTeam:'standard'}).teamElastic,true)
 assert.equal(normalizeConfig({persistentTeam:'off'}).teamElastic,false)
 const trees=new Map(),started=[]
 const scheduler=createTaskScheduler({trees,signal:new AbortController().signal,concurrency:4,
   lifecycle:{abortRequested:()=>false,launch:(_,task)=>started.push(task.id)},save:async()=>{},visible:()=>true})
 const tree={session:{id:'a'},cwd:'a',budget:{limits:{workers:1}},data:{enabled:true,
   team:{enabled:true,members:[],elastic:{min:0,max:4}},tasks:[{id:'next',status:'queued'}]}}
 const peer={status:'cancelling'}
 trees.set('a',tree)
 trees.set('b',{cwd:'b',data:{tasks:[peer]}})
 await scheduler.schedule(tree)
 assert.deepEqual(started,[])
 peer.status='cancelled'
 await scheduler.schedule(tree)
 await scheduler.schedule(tree)
 assert.deepEqual(started,['next'])
})
for(const elastic of [false,true])test('Same preferred member backlog elastic='+elastic,t=>scenario(t,elastic?['elastic']:[],`
test('R fixture compares independent work',async t=>{
 const f=await fullFixture(t,{team:'standard',maxWorkers:2,concurrency:4})
 const send=id=>teamBatch(f,id,[{id,prompt:id,memberId:'A',reassignable:true,readOnly:true}])
 await f.started((await send('one')).tasks[0])
 const second=(await send('two')).tasks[0]
 await f.sync()
 const job=await f.tasks.get(f.root,second.id)
 assert.equal((${elastic}?await f.started(job):job).status,${JSON.stringify(elastic?'running':'queued')})
})
`))
test('R Standard burst, sleep and bound identity',t=>scenario(t,['elastic','recovery'],'','Elastic members|Shared pool claims|sleep.*idle'))
test('R recovery in actual scheduler',t=>scenario(t,['recovery'],`
test('R fixture handles a delayed stop without duplicate dispatch',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await f.started((await teamBatch(f,'job',[{id:'A',prompt:'job'}])).tasks[0])
 await f.plan(a,'x')
 const session=f.agents.get(a.sessionId).session
 await f.tasks.withWriteLease(session,f.cwd,{path:'x'},()=>writeFile(join(f.cwd,'x'),'first'))
 await writeFile(join(f.cwd,'x'),'human')
 await assert.rejects(f.tasks.withWriteLease(session,f.cwd,{path:'x'},()=>assert.fail()),/changed/)
 f.services.sessionController.cancel=async()=>({accepted:false})
 await assert.rejects(f.tasks.cancel(f.root,a.id))
 assert.equal((await f.tasks.get(f.root,a.id)).status,'cancelling')
 f.states.set(a.sessionId,{running:false,queue:[{}],pendingInput:[]})
 await f.sync()
 assert.equal((await f.tasks.get(f.root,a.id)).status,'cancelling')
 f.states.set(a.sessionId,{running:false,queue:[],pendingInput:[]})
 await f.sync()
 assert.equal((await f.tasks.get(f.root,a.id)).status,'cancelled')
 await assert.rejects(f.tasks.withWriteLease(session,f.cwd,{path:'x'},()=>assert.fail()),/禁止写入|grant/)
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),'human')
})
`))
