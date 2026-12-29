import {hostVariants} from './r-pairs.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,appendFileSync,rmSync,writeFileSync,readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {edition} from './r-edition.mjs'

const scenario=String.raw`
for(const failure of ['throw','isError'])test('R10 late write after '+failure,async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'late',[{id:'job',prompt:'make',outputFile:'entry'}])
 const task=await f.started(r.tasks[0])
 await f.plan(task,'entry')
 const gate=Promise.withResolvers()
 let late
 const dispatch=f.tasks.withWriteLease(f.agents.get(task.sessionId).session,f.cwd,{path:'entry'},async()=>{
   late=gate.promise.then(()=>writeFile(join(f.cwd,'entry'),'late'))
   if(failure==='throw')throw Error('timeout')
   return {isError:true}
 })
 if(failure==='throw')await assert.rejects(dispatch,/timeout/)
 else assert.ok((await dispatch).isError)
 const stop=()=>f.control(r.goalId,{action:'withdraw',revision:1})
 const first=await stop()
 gate.resolve()
 await late
 await f.sync()
 assert.equal(first.withdrawal.state,'pending')
 assert.equal((await stop()).withdrawal.state,'pending')
 const data=JSON.parse(await readFile(join(f.cwd,'.pstack/workspace-tasks/root.json')))
 assert.equal(data.tasks[0].pendingWrite.file,'entry')
 assert.ok(data.goals[0].withdrawal.reserved.includes('entry'))
 assert.equal(await readFile(join(f.cwd,'entry'),'utf8'),'late')
})
for(const changed of [false,true])test('R10 interrupted dispatch changed='+changed,async t=>{
  const f=await fullFixture(t,{team:'lite'})
  const r=await teamBatch(f,'stage',[{id:'author',prompt:'make',outputFile:'sample.txt'}])
  const task=await f.started(r.tasks[0])
  await f.plan(task,'sample.txt')
  const file=join(f.cwd,'sample.txt')
  await assert.rejects(f.tasks.withWriteLease(f.agents.get(task.sessionId).session,f.cwd,{path:'sample.txt'},async()=>{
    if(changed)await writeFile(file,'uncertain')
    throw Error('lost native result')
  }),/lost native result/)
  const w=await f.control(r.goalId,{action:'withdraw',revision:1})
  assert.equal(w.withdrawal.state,'pending')
  if(changed)assert.equal(await readFile(file,'utf8'),'uncertain')
  await f.sync()
  assert.equal((await f.view()).goals[0].status,'cancelled')
})
`
for(const options of hostVariants('reconcile'))test('R10 host keeps unknown dispatches fenced '+options.join('+'),t=>{
 const dir=mkdtempSync(join(tmpdir(),'r10-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const runtime=join(dir,'runtime')
 edition('.',runtime,options)
 const file=join(runtime,'scripts/workspace-tasks.test.mjs')
 appendFileSync(file,'\n'+scenario)
 try{
  const log=execFileSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern=^R10 ',file],
    {cwd:runtime,encoding:'utf8',env:{...process.env,NODE_TEST_CONTEXT:undefined}})
  assert.match(log,/# pass 4/)
 }catch(e){throw Error(e.stdout||e.message)}
})

test('R10 deterministic fault replay never clears unknown owners, index drift or active writes',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'replay-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const runtime=join(dir,'runtime')
 edition('.',runtime,['integration','reconcile'])
 const {authorize,unchanged}=await import(join(runtime,'lib/r-withdraw.mjs'))
 const {begin}=await import(join(runtime,'lib/r-journal.mjs'))
 const {reconcile}=await import(join(runtime,'lib/r-reconcile.mjs'))
 const {projectFingerprint}=await import(join(runtime,'lib/project-checks.mjs'))
 for(const fault of ['active','launch','queued','pending-input','offline','version','generation','other','reload','index','edit','persist','ok']){
   const cwd=join(dir,fault)
   mkdirSync(cwd)
   const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','user.name=test','-c','user.email=test@example.org',...args],{cwd})
   git('init','-q')
   const path=join(cwd,'a')
   writeFileSync(path,'original')
   git('add','a');git('commit','-qm','base')
   const files=[]
   await projectFingerprint(cwd,null,['a'],files)
   const goal={id:'g',revision:1,teamId:'p',journaled:true}
   const task={id:'a',sessionId:'s',goalId:'g',revision:1,generation:1,status:'running',granted:true,baseline:{files,capturedAt:1}}
   const tree={cwd,data:{goals:[goal],team:{id:'p'},tasks:[task]},draining:()=>fault==='launch'}
   const journal=await begin(tree,task,'a',async()=>{},authorize(tree,task,'a'))
   task.status='failed'
   delete task.granted
   const idle=async()=>({running:false,queue:[],pendingInput:[]})
   const play=(state=idle,save=async()=>{})=>reconcile(tree,[],state,save,unchanged)
   await play()
   assert.ok(task.pendingWrite,'no completion witness')
   assert.throws(()=>journal.ready(),/Stale dispatch/)
   if(fault==='reload')task.pendingWrite=structuredClone(task.pendingWrite)
   if(fault==='version')goal.revision++
   if(fault==='generation')task.generation++
   if(fault==='other')tree.data.tasks.push({id:'peer',granted:true,writeScopes:['a']})
   if(fault==='edit')writeFileSync(path,'user')
   if(fault==='index')git('update-index','--skip-worktree','a')
   const state=async()=>{
     if(fault==='offline')throw Error('unavailable')
     return {running:fault==='active',queue:fault==='queued'?[{}]:[],pendingInput:fault==='pending-input'?[{}]:[]}
   }
   if(fault==='persist')await assert.rejects(play(state,async()=>{throw Error('failed commit')}),/failed commit/)
   else {await play(state);await play(state)}
   assert.equal(!!task.pendingWrite,fault!=='ok',fault)
   assert.equal(task.reconciliations?.length??0,fault==='ok'?1:0,fault)
   assert.equal(readFileSync(path,'utf8'),fault==='edit'?'user':'original')
 }
})
