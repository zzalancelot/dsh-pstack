import test from 'node:test'
import assert from 'node:assert/strict'
import { parallelPlan, parallelEvidence, captureTransition } from '../../lib/parallel-work.mjs'
import { advanceGoals } from '../../lib/workspace-goals.mjs'

const goal = () => ({id:'g', revision:1, parallel:true, original:'ship', history:[], approvals:[], repairs:0, status:'acceptance'})
const task = (id, fields={}) => ({id, goalId:'g', revision:1, role:'worker', status:'completed', writeScopes:[], ...fields})
const issue = (id, owner, kind) => task(id,{role:'acceptance', report:{verdict:'ISSUES',taskId:owner,evidence:'defect',issueType:kind}, checks:[{suite:'node',fingerprint:'same',passed:false}]})
const tree = (g, ...tasks) => ({data:{tasks, goals:[g], nextId:50}})

test('competing writers queue at the original holder, even when pointed at another waiter', () => {
  const plan = parallelPlan([{id:'A',prompt:'Save',holdFile:'f'}, {id:'C',prompt:'Edit',outputFile:'./f'},
    {id:'D',prompt:'Edit',outputFile:'f',afterCheckpoint:'C'}])
  assert.deepEqual(plan.map(t=>t.afterCheckpoint),[undefined,'A','A'])
})
test('parallel audit cannot be sent a state repair, even if another goal is paused', async () => {
  const g = goal()
  const t = tree(g,task('audit',{parentReadOnly:true}),issue('verify','audit','state'))
  await advanceGoals(t)
  assert.equal(g.repairs,0)
  assert.equal(g.status,'failed')
  assert.equal(g.repairBlock.route,'coordinator')
  await advanceGoals(t)
  assert.equal(g.history.filter(e=>e.event==='repair-blocked').length,1)
})
test('an unchanged repair target is blocked even when the reviewer names the previous repair',async()=>{
  const g = goal()
  const work = task('worker',{writeScopes:['src']})
  const t = tree(g,work,issue('one','worker','implementation'))
  await advanceGoals(t)
  const fix = t.data.tasks.at(-1)
  assert.equal(fix.role,'repair')
  fix.status='completed'
  t.data.tasks.push(issue('two',fix.id,'implementation'))
  await advanceGoals(t)
  assert.equal(g.repairs,1)
  assert.equal(g.repairBlock.reason,'no-progress')
})
test('host timeline distinguishes paused owners, waiters and missing activity',()=>{
  const a=task('a',{parallelId:'A',paused:true,status:'parked'})
  const b=task('b',{parallelId:'B',status:'parked',blockers:['a'],phase:'resources'})
  for(const job of [a,b]) {captureTransition(job);captureTransition(job);assert.equal(job.timeline.length,1)}
  const result=parallelEvidence([a,b])
  assert.equal(result.jobs[1].wait,'resource')
  assert.equal(result.monitor.state,'paused')
  assert.equal(result.activityKnown,false)
})

test('legacy ISSUES cannot promote read-only audit to writer or resume an unrelated paused job', async()=>{
  const g = goal()
  const paused = task('paused',{goalId:'other',status:'parked',paused:true})
  const t = tree(g,paused,task('audit',{parentReadOnly:true}),issue('v','audit'))
  await advanceGoals(t)
  assert.equal(g.repairBlock.reason,'read-only-owner')
  assert.equal(g.repairs,0)
  assert.equal(paused.paused,true)
})
test('a changed source allows a new repair and the normal two-attempt ceiling still applies',async()=>{
  const g = goal()
  const t = tree(g,task('dev'),issue('v1','dev'))
  await advanceGoals(t)
  for(const id of ['v2','v3']){
    t.data.tasks.at(-1).status='completed'
    const review=issue(id,'dev')
    review.checks[0].fingerprint=id
    t.data.tasks.push(review)
    await advanceGoals(t)
  }
  assert.equal(g.repairs,2)
  assert.equal(g.status,'failed')
})
test('approval, evidence and lease problems never launch an implementation repair',async()=>{
  for(const [kind,route] of [['approval','approval'],['evidence','verifier'],['resource','scheduler']]){
    const g=goal()
    await advanceGoals(tree(g,task('dev'),issue('v','dev',kind)))
    assert.equal(g.repairBlock.route,route)
    assert.equal(g.repairs,0)
  }
})
test('new genuine checkpoint and completion dependencies are preserved',()=>{
  const rows=parallelPlan([{id:'A',prompt:'hold',holdFile:'out'}, {id:'B',prompt:'hold',holdFile:'out'},
    {id:'C',prompt:'write',outputFile:'out',afterCheckpoint:'B',dependencies:['A']}])
  assert.equal(rows[2].afterCheckpoint,'B')
  assert.deepEqual(rows[2].dependencies,['A'])
  assert.throws(()=>parallelPlan([{id:'D',prompt:'edit',afterCheckpoint:'E'},{id:'E',prompt:'read'}]),/earlier/)
})
test('summary retry excludes real replies, aborted turns, older notifications and unrelated user messages',async()=>{
  const { summaryInterrupted } = await import('../../lib/worker-delivery.mjs')
  const prompt={type:'user/message',data:{source:{kind:'user',rpcId:'rpc'}}}
  const answer={type:'assistant/message',data:{message:{content:[{type:'text',text:'answer'}]}}}
  const end=kind=>({type:'turn/end',data:{reason:{kind}}})
  assert.equal(summaryInterrupted([prompt,answer,end('max-tokens')],'rpc'),true)
  assert.equal(summaryInterrupted([prompt,answer,end('completed')],'rpc'),false)
  assert.equal(summaryInterrupted([prompt,end('aborted')],'rpc'),false)
  assert.equal(summaryInterrupted([prompt,end('completed')],'other'),false)
  assert.equal(summaryInterrupted([prompt,end('max-tokens'),{type:'user/message',data:{}}],'rpc'),false)
})
test('delivery recovery only carries current successful evidence from the latest attempt per suite',async()=>{
  const { recoveryChecks } = await import('../../lib/worker-delivery.mjs')
  const ok={id:'c1',suite:'node',passed:true,fingerprint:'f'}
  const t=task('read',{granted:true,baseline:{fingerprint:'f'},checks:[ok],mandatorySuites:['node','integration']})
  assert.deepEqual(recoveryChecks(t,'f'),{checks:['c1'],missing:['integration']})
  for(const patch of [{checks:[ok,{...ok,passed:false}]},{writeScopes:['src']},{resourceLease:{}},
    {approvalId:'a'},{checks:[{...ok,fingerprint:'older'}]},{deliveryRecovery:{}},{pauseRequested:true}])
    assert.equal(recoveryChecks({...t,...patch},'f'),undefined)
  assert.equal(recoveryChecks(t,'changed'),undefined)
})
test('a blocked cycle is distinguished from approval and cross-coordinator waits',()=>{
  const a=task('a',{status:'parked',blockers:['b']})
  const b=task('b',{status:'parked',blockers:['a']})
  assert.deepEqual(parallelEvidence([a,b]).monitor.cycle,['a','b','a'])
  assert.equal(parallelEvidence([a]).monitor.state,'waiting')
  assert.equal(parallelEvidence([a,{...b,approvalId:'user'}]).monitor.state,'approval')
  assert.equal(parallelEvidence([{...a,status:'running'}]).monitor.state,'active')
})
test('overlap is attributable to the requested pair and counts simultaneous tools only once',()=>{
  const a=task('a',{sessionId:'a',activity:[{start:1,end:8},{start:2,end:7}]})
  const b=task('b',{sessionId:'b',activity:[{start:4,end:9}]})
  const c=task('c',{sessionId:'c',activity:[{start:9,end:11}]})
  assert.deepEqual(parallelEvidence([a,b,c]).pairs,[{tasks:['a','b'],overlapMs:4}])
  assert.deepEqual(parallelEvidence([a,{...b,sessionId:'a'}]).pairs,[])
})
