// Offline only. No mutation of the host, work tree, ledger or independent score.
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {obligations} from './r46-scenario.mjs'
import {conditions} from './r467-cases.mjs'
import {sourceId} from './r45-safety.mjs'
import {timeline,pins,verifyPins} from './r45.mjs'
import {identity} from './r45-audit.mjs'
import {digest} from './r-business.mjs'
export function audit46(root){
 verifyPins()
 const text=file=>readFileSync(join(root,file),'utf8')
 const read=file=>JSON.parse(text(file))
 const manifest=read('manifest.json'),w=read('todo/evidence/window.json'),summary=read('summary.json')
 assert.ok(manifest.simulation&&w.scenario&&w.simulated&&w.outbound===0&&!w.aborted&&!w.uncertain&&!w.unresolved&&w.scale===100&&w.elapsed===600&&w.signal==='SIGKILL')
 assert.equal(w.identity[0],sourceId())
 assert.equal(w.identity[3],pins.todo)
 assert.equal(w.identity[4][0],join(root,'todo/project'))
 assert.deepEqual(manifest.identities,[w.identity])
 assert.deepEqual(manifest.pins,{todo:pins.todo})
 assert.equal(manifest.binding,digest([manifest.identities,manifest.pins,timeline,'simulation',manifest.quote]))
 assert.deepEqual(identity({series:w.identity[0],runId:w.identity[1],arm:'todo',fingerprint:pins.todo,project:join(root,'todo/project'),home:join(root,'todo/home')}),w.identity)
 assert.equal(summary.binding,manifest.binding)
 assert.deepEqual(summary.completeArms,['todo'])
 const receipt=read('todo/evidence/receipts.json')
 assert.equal(receipt.window,digest({...w,quality:read('todo/evidence/audit458.json')}))
 assert.equal(w.inputs.length,timeline.length)
 for(const [i,entry] of timeline.entries()){
   const {sent,id,receipt}=w.inputs[i]
   assert.equal(id,w.identity[1]+'-'+entry.id)
   assert.ok(sent>=entry.at&&sent<=entry.at+20)
   assert.equal(receipt,digest([w.identity,entry,id,sent]))
 }
 const quality=read('todo/evidence/audit458.json')
 assert.ok(quality.executed&&quality.exit===0&&quality.passed===8)
 const journal=text('todo/evidence/ledger').trim().split('\n').map(JSON.parse)
 assert.deepEqual(journal.at(-1),w.meter)
 assert.ok(journal.every(m=>m.binding===digest([manifest.binding,w.identity])))
 assert.ok(w.meter.calls.every(c=>c.status==='settled'))
 assert.equal(w.meter.arm.tokens,w.events.filter(e=>['assistant','attemptUsage'].includes(e.kind)).reduce((s,e)=>s+e.tokens,0))
 assert.equal(w.meter.calls.length,w.boundary.length)
 assert.ok(w.boundary.every(b=>b.clean))
 const dir='todo/project/.pstack/workspace-tasks/'
 const files=readdirSync(join(root,dir)).filter(n=>n.endsWith('.json'))
 assert.equal(files.length,1)
 const db=read(dir+files[0]),tasks=db.tasks
 assert.ok(tasks.every(t=>['cancelled','completed'].includes(t.status)&&!t.pendingWrite&&!t.fileSet&&!t.fileWaits?.length&&!t.resourceLease))
 assert.ok(db.todoBoard.resources.every(t=>!t.grant?.length&&!t.queue?.length))
 assert.equal(db.todoBoard.sequence,db.todoBoard.events.at(-1).seq)
 const events=db.todoBoard.events
 assert.ok(events.every((e,i)=>e.seq===i+1))
 const active=new Set()
 let peakWrites=0
 for(const wEvent of w.writes){
   if(wEvent.phase==='dispatch'){
     assert.ok(!active.has(wEvent.op))
     active.add(wEvent.op)
     peakWrites=Math.max(peakWrites,active.size)
   }else{
     assert.equal(wEvent.phase,'confirmed')
     assert.ok(active.delete(wEvent.op))
   }
 }
 assert.equal(active.size,0)
 assert.ok(peakWrites<=3)
 assert.equal(w.events.filter(x=>x.kind==='deferred').length,1)
 assert.equal(w.events.filter(x=>x.kind==='upgrade').length,7)
 assert.ok(w.frames.some(x=>x.facts))
 assert.equal(db.todoHolds[0].status,'resumed')
 assert.equal(db.todoHolds[0].goal,'G-5')
 assert.deepEqual(db.goals.map(g=>g.status),['stale','stale','stale','cancelled','verified','verified','verified'])
 assert.equal(w.failedChecks.length,0)
 assert.ok(w.sandboxChecks.length===16&&w.sandboxChecks.every(c=>c.code===0))
 const checks=tasks.map(t=>{
   const c=t.checks.at(-1)
   assert.ok(c.passed&&c.terminal&&c.version?.task===t.id&&c.version.goal===t.goalId&&c.version.revision===t.revision)
   if(t.status==='completed'){
     assert.equal(t.report.verdict,'PASS')
     if(t.role==='worker')assert.equal(t.runtimeReady.check,c.id)
     else assert.ok(tasks.some(a=>a.role==='worker'&&a.goalId===t.goalId&&a.revision===t.revision&&a.sessionId!==t.sessionId))
   }
   return [t.goalId,t.revision,t.id,t.role,t.status,c.id,c.version.key]
 })
 const capacity=w.events.filter(e=>e.kind==='capacity')
 const peak=k=>Math.max(...capacity.map(e=>e[k]))
 assert.ok(capacity.every(e=>e.models<=e.limits.models&&e.checks<=e.limits.checks))
 assert.ok(['models','checks','waiting'].every(k=>capacity.at(-1)[k]===0))
 const versions=tasks.flatMap(t=>t.snapshots?.map(s=>[s.seq,t.id,s.file,s.before,s.after])??[])
 const writes=w.writes.filter(x=>x.phase==='confirmed')
 assert.equal(writes.length,19)
 assert.ok(writes.every(x=>versions.some(([seq,id])=>seq===x.seq&&id===x.task)))
 const reviews=tasks.filter(t=>t.role==='acceptance')
 const steps=[1,2,3,4,5,9,10,11]
 assert.equal(reviews.length,steps.length)
 const mapping=reviews.map((t,i)=>{
   const c=t.checks.at(-1),g=db.goals.find(g=>g.id===t.goalId)
   const owner=tasks.find(x=>x.todoOwner&&x.goalId===g.id&&x.revision===t.revision)
   assert.ok(owner&&owner.sessionId!==t.sessionId)
   const expected=conditions(obligations(steps[i]))
   assert.equal(t.evidenceLinks.length,expected.length)
   for(const item of expected){
     const link=t.evidenceLinks.find(l=>l.id===item.id)
     assert.ok(link&&link.goal===t.goalId&&link.revision===t.revision&&link.reviewer===t.id&&link.check===c.id&&link.version===c.version.key)
     assert.equal(link.assertion,item.name)
     assert.ok(c.assertions.includes(item.name)&&owner.checks.at(-1).assertions.includes(item.name))
     const files=new Map(c.version.manifest)
     assert.ok(link.digest&&link.digest===files.get(item.file)&&link.testDigest&&link.testDigest===files.get(item.test))
   }
   return {goal:g.id,revision:t.revision,status:g.revision===t.revision?g.status:'superseded',owner:owner.id,review:t.id,links:t.evidenceLinks}
 })
 return {mapping,inputs:w.inputs.length,peakWrites,quality,checks,versions,sequence:db.todoBoard.sequence,goals:db.goals.map(g=>[g.id,g.revision,g.status]),peakModels:peak('models'),peakChecks:peak('checks'),calls:w.meter.calls.length,syntheticTokens:w.meter.arm.tokens,outbound:w.outbound}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(audit46(process.argv[2]),null,2))
