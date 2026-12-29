import {hostVariants} from './r-pairs.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,appendFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {edition} from './r-edition.mjs'

const scenarios=String.raw`
async function trialUnit(t, name='sample', path='optional.txt') {
  const f=await fullFixture(t,{team:'lite'})
  const receipt=await teamBatch(f,name,[{id:'author',prompt:name,outputFile:path}])
  const job=await f.started(receipt.tasks[0])
  await f.plan(job,path)
  const session=f.agents.get(job.sessionId).session
  const publish=fn=>f.tasks.withWriteLease(session,f.cwd,{path},fn)
  const file=join(f.cwd,path)
  const withdraw=(revision=1)=>f.control(receipt.goalId,{action:'withdraw',revision})
  return {f,job,publish,file,withdraw,receipt}
}
test('R8 requirement recall withdraws only owned work and rejects stale controls', async t=>{
  const {f,job,publish,file,withdraw,receipt}=await trialUnit(t)
  const other=join(f.cwd,'kept')
  await writeFile(other,'independent')
  await publish(()=>writeFile(file,'alpha'))
  await publish(()=>writeFile(file,'beta'))
  await assert.rejects(withdraw(2),/Stale/)
  assert.equal(await readFile(file,'utf8'),'beta')
  const result=await withdraw()
  assert.equal(result.withdrawal.state,'withdrawn')
  assert.deepEqual(result.withdrawal.removed,['optional.txt'])
  await assert.rejects(readFile(file),{code:'ENOENT'})
  await assert.rejects(publish(()=>assert.fail()))
  await assert.rejects(f.work(job,{action:'report',verdict:'PASS',evidence:'late'}))
  await assert.rejects(f.control(receipt.goalId,{action:'retry',taskId:job.id}))
  await writeFile(file,'later human edit')
  assert.deepEqual((await withdraw()).withdrawal,result.withdrawal)
  assert.equal(await readFile(file,'utf8'),'later human edit')
  assert.equal(await readFile(other,'utf8'),'independent')
  const next=await teamBatch(f,'next',[{id:'independent',prompt:'next'}])
  assert.equal((await f.started(next.tasks[0])).status,'running')
})
test('R8 original cancel-goal stops execution but leaves owned files', async t=>{
  const {f,publish,file,receipt}=await trialUnit(t)
  await publish(()=>writeFile(file,'retained'))
  await f.control(receipt.goalId,{action:'cancel-goal'})
  assert.equal(await readFile(file,'utf8'),'retained')
})
test('R8 cancel while native I/O drains rejects the late result and accounts for its bytes',async t=>{
  const {f,publish,file,withdraw}=await trialUnit(t)
  const started=Promise.withResolvers(),finish=Promise.withResolvers()
  const io=publish(async()=>{
    await writeFile(file,'in flight')
    started.resolve()
    await finish.promise
  })
  await started.promise
  assert.equal((await withdraw()).withdrawal.state,'pending')
  assert.equal(await readFile(file,'utf8'),'in flight')
  finish.resolve()
  await assert.rejects(io,/Late write/)
  await f.sync()
  assert.equal((await withdraw()).withdrawal.state,'withdrawn')
  await assert.rejects(readFile(file),{code:'ENOENT'})
})

test('R8 unconfirmed native error with side effects never clears pendingWrite',async t=>{
  const {f,publish,file,withdraw}=await trialUnit(t)
  await assert.rejects(publish(async()=>{await writeFile(file,'uncertain');throw Error('lost reply')}),/lost reply/)
  for(let i=0;i<2;i++){
    await f.sync()
    const w=(await withdraw()).withdrawal
    assert.equal(w.state,'pending')
    assert.ok(w.unresolved.includes('pending-write'))
    assert.equal(await readFile(file,'utf8'),'uncertain')
  }
})

test('R8 rejected stop keeps old writes fenced until positive idle observation',async t=>{
  const {f,job,publish,file,withdraw}=await trialUnit(t)
  await publish(()=>writeFile(file,'work'))
  f.services.sessionController.cancel=async()=>({accepted:false})
  assert.equal((await withdraw()).withdrawal.state,'pending')
  await assert.rejects(publish(()=>assert.fail()))
  for(const state of [undefined,{running:false,queue:[{}],pendingInput:[]},{running:false,queue:[],pendingInput:[{}]}]){
    f.states.set(job.sessionId,state)
    await f.sync()
    assert.equal((await withdraw()).withdrawal.state,'pending')
    assert.equal(await readFile(file,'utf8'),'work')
  }
  f.states.set(job.sessionId,{running:false,queue:[],pendingInput:[]})
  await f.sync()
  assert.equal((await f.view()).goals[0].withdrawal.state,'withdrawn')
  await assert.rejects(readFile(file),{code:'ENOENT'})
})

for(const change of ['external','same-bytes','symlink','hardlink','staged','hidden','restore']){
  test('R8 protects Git and disk on '+change,async t=>{
    const {execFileSync}=await import('node:child_process')
    const {link,symlink,unlink,chmod,stat}=await import('node:fs/promises')
    const f=await fullFixture(t,{team:'lite'})
    const path='draft.txt',file=join(f.cwd,path)
    const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','user.name=fixture','-c','user.email=r@example.org',...args],{cwd:f.cwd})
    git('init','-q')
    await writeFile(file,'original')
    await chmod(file,0o755)
    git('add',path)
    git('commit','-qm','original')
    const r=await teamBatch(f,'draft',[{id:'editor',prompt:'draft',outputFile:path}])
    const j=await f.started(r.tasks[0])
    await f.plan(j,path)
    for(const body of ['step','last'])await f.tasks.withWriteLease(f.agents.get(j.sessionId).session,f.cwd,{path},()=>writeFile(file,body))
    const peer=join(f.cwd,'peer')
    if(change==='external')await writeFile(file,'user')
    if(change==='same-bytes'){await unlink(file);await writeFile(file,'last')}
    if(change==='symlink'){await writeFile(peer,'user');await unlink(file);await symlink(peer,file)}
    if(change==='hardlink')await link(file,peer)
    if(change==='staged')git('add',path)
    if(change==='hidden')git('update-index','--skip-worktree',path)
    const prior=await readFile(file,'utf8'),index=git('ls-files','-v','--stage')
    const result=await f.control(r.goalId,{action:'withdraw',revision:1})
    assert.equal(result.withdrawal.state,change==='restore'?'withdrawn':'pending')
    assert.equal(await readFile(file,'utf8'),change==='restore'?'original':prior)
    assert.deepEqual(git('ls-files','-v','--stage'),index)
    if(change==='restore'){
      assert.deepEqual(result.withdrawal.restored,[path])
      assert.equal((await stat(file)).mode&0o777,0o755)
    }
  })
}

test('R8 verified upstream becomes stale after revocation and cannot be resumed',async t=>{
  const {f,job,publish,file,withdraw,receipt}=await trialUnit(t)
  await publish(()=>writeFile(file,'source'))
  await f.finish(job)
  const review=await f.started((await f.view()).goals[0].tasks.at(-1))
  await f.check(review)
  await f.work(review,{action:'report',verdict:'PASS',evidence:'independent',coverage:['verified']})
  finishChild(f,review)
  f.stop(review)
  await f.sync()
  assert.equal((await f.view()).goals[0].status,'verified')
  const next=await teamBatch(f,'consume',[{id:'consumer',prompt:'use',upstream:[job.id]}])
  await f.sync()
  const consumer=await f.started(await f.tasks.get(f.root,next.tasks[0].id))
  assert.equal(consumer.status,'running')
  await f.plan(consumer,'other')
  await f.check(consumer)
  const result=await withdraw()
  assert.equal(result.withdrawal.state,'pending')
  assert.equal(result.withdrawal.unresolved[0].reason,'shared')
  const revoked=(await f.view()).goals[0]
  assert.equal(revoked.productVerdict,undefined)
  assert.equal(revoked.status,'cancelled')
  assert.equal(revoked.tasks[0].deliveries.at(-1).state,'cancelled')
  await assert.rejects(f.control(receipt.goalId,{action:'amend',prompt:'restore'}))
  const reply=await f.work(consumer,{action:'report',verdict:'PASS',evidence:'obsolete'})
  assert.equal(reply.accepted,false)
  assert.match(reply.reason,/Stale upstream/)
  await f.control(next.goalId,{action:'cancel-goal'})
  await f.sync()
  assert.equal((await withdraw()).withdrawal.state,'withdrawn')
  await assert.rejects(readFile(file),{code:'ENOENT'})
})

test('R8 withdraw before late acceptance closes the evidence path',async t=>{
  const {f,job,publish,file,withdraw}=await trialUnit(t)
  await publish(()=>writeFile(file,'artifact'))
  await f.finish(job)
  const review=await f.started((await f.view()).goals[0].tasks.at(-1))
  await f.check(review)
  await withdraw()
  await assert.rejects(f.work(review,{action:'report',verdict:'PASS',evidence:'obsolete',coverage:['verified']}))
  finishChild(f,review)
  f.stop(review)
  await f.sync()
  const g=(await f.view()).goals[0]
  assert.equal(g.status,'cancelled')
  assert.equal(g.productVerdict,undefined)
  assert.equal(g.withdrawal.state,'withdrawn')
  await assert.rejects(readFile(file),{code:'ENOENT'})
})

test('R8 preserves stop-only semantics until an exact revision is withdrawn via the public tool',async t=>{
  const {f,publish,file,receipt}=await trialUnit(t)
  await publish(()=>writeFile(file,'trial'))
  await f.control(receipt.goalId,{action:'cancel-goal'})
  const command=f.definitions.get('pstack_task_control').definition
  const send=args=>command.execute({action:'withdraw',goalId:receipt.goalId,...args},{agent:f.root,callId:'recall'})
  await assert.rejects(send({}),/revision/)
  assert.equal(await readFile(file,'utf8'),'trial')
  assert.equal((await send({revision:1})).withdrawal.state,'withdrawn')
  await assert.rejects(readFile(file),{code:'ENOENT'})
})

test('R8 refuses to resurrect a removed output through a different dispatch',async t=>{
  const {f,publish,file,withdraw}=await trialUnit(t)
  await publish(()=>writeFile(file,'obsolete'))
  await withdraw()
  const next=await teamBatch(f,'stale replay',[{id:'B',prompt:'republish'}])
  const job=await f.started(next.tasks[0])
  await f.plan(job,'optional.txt')
  await assert.rejects(f.tasks.withWriteLease(f.agents.get(job.sessionId).session,f.cwd,{path:'optional.txt'},()=>assert.fail()),/Withdrawn/)
  await assert.rejects(readFile(file),{code:'ENOENT'})
})

test('R8 replays rejected stop and host restart without relaunching or trusting stale proof',async t=>{
  const {f,job,publish,file,withdraw,receipt}=await trialUnit(t)
  await publish(()=>writeFile(file,'old'))
  f.services.sessionController.cancel=async()=>({accepted:false})
  assert.equal((await withdraw()).withdrawal.state,'pending')
  const prompts=()=>f.calls.filter(([k])=>k==='prompt').length
  const before=prompts()
  await f.unload()
  const restored=f.make()
  await restored.list(f.root)
  assert.equal((await restored.full.center('root')).goals[0].withdrawal.state,'pending')
  assert.equal(await readFile(file,'utf8'),'old')
  f.states.set(job.sessionId,{running:false,queue:[],pendingInput:[]})
  await restored.list(f.root)
  assert.equal((await restored.full.center('root')).goals[0].withdrawal.state,'withdrawn')
  await assert.rejects(readFile(file),{code:'ENOENT'})
  await writeFile(file,'external')
  const again=await restored.full.control('root',{action:'withdraw',goalId:receipt.goalId,revision:1})
  assert.equal(again.withdrawal.state,'withdrawn')
  assert.equal(await readFile(file,'utf8'),'external')
  assert.equal(prompts(),before)
})

test('R8 Standard cancels pending approval without granting it and closes a multi-job requirement',async t=>{
  const f=await fullFixture(t,{team:'standard'})
  const r=await teamBatch(f,'two jobs',[{id:'A',prompt:'one',outputFile:'one'},{id:'B',prompt:'two',outputFile:'two'}])
  const [first,second]=(await f.view()).goals[0].approvals
  await f.control(r.goalId,{action:'decide',approvalId:first.id,answer:'approve'},'user')
  const job=await f.started(await f.tasks.get(f.root,r.tasks[0].id))
  assert.equal(job.mode,'standard')
  await f.plan(job,'one')
  const file=join(f.cwd,'one')
  await f.tasks.withWriteLease(f.agents.get(job.sessionId).session,f.cwd,{path:'one'},()=>writeFile(file,'done'))
  const w=await f.control(r.goalId,{action:'withdraw',revision:1})
  assert.equal(w.withdrawal.state,'withdrawn')
  await assert.rejects(f.control(r.goalId,{action:'decide',approvalId:second.id,answer:'approve'},'user'),/Withdrawn/)
  await assert.rejects(readFile(file),{code:'ENOENT'})
  assert.ok((await f.view()).goals[0].tasks.every(t=>t.status==='cancelled'))
})

`
for(const options of hostVariants('withdraw'))test('R8 experimental export with real workspace controls '+options.join('+'),t=>{
  const root=mkdtempSync(join(tmpdir(),'r8-host-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const runtime=join(root,'runtime')
  edition('.',runtime,options)
  const file=join(runtime,'scripts/workspace-tasks.test.mjs')
  appendFileSync(file,'\n'+scenarios)
  let result
  try{result=execFileSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern=^R8 ',file],
    {cwd:runtime,encoding:'utf8',env:{...process.env,NODE_TEST_CONTEXT:undefined}})
  }catch(error){throw Error(error.stdout||error.message)}
  t.diagnostic(result.match(/# pass \d+/)?.[0])
  assert.match(result,/# pass [1-9]/)
})
