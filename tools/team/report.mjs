import {auditInputs,reconcileUsage} from './r-evidence.mjs'
// Diagnostics independent of the benchmark score. No review flags are set here.
import {readFileSync,existsSync,readdirSync} from 'node:fs'
import {throughput,flow} from './metrics.mjs'
import {ledger} from './ledger.mjs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const count=(rows,key)=>Object.fromEntries([...new Set(rows.map(key))].map(k=>[k,rows.filter(r=>key(r)===k).length]))
const p90=values=>values.filter(Number.isFinite).sort((a,b)=>a-b)[Math.ceil(values.filter(Number.isFinite).length*.9)-1]??null
const diff=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&b>=a?b-a:null
// Count a recovery only for the same goal revision with a later verified
// publication. Local repair reports and assignments are not recoveries.
export function productStats(saved){
  const key=x=>x.goal+'/'+x.revision
  const latest=[...new Map(saved.filter(x=>x.goal).map(x=>[key(x),x])).values()]
  const attempts=[...new Map(saved.filter(x=>x.issued).map(x=>[x.issued,x])).values()]
  const tasks=[...new Map(saved.map(x=>[x.task,x])).values()]
  const verified=new Set(saved.filter(x=>x.state==='verified').map(key))
  const invalidated=[...verified].filter(k=>!latest.some(x=>key(x)===k&&x.state==='verified'))
  const published=new Set(saved.filter(x=>x.integrated&&x.contract==='passed').map(key))
  const repaired=new Set(tasks.filter(x=>x.repairReview).map(key))
  const recovered=latest.filter(x=>repaired.has(key(x))&&published.has(key(x))&&x.state==='verified')
  const prior=attempts.flatMap(x=>x.regression??[])
  const failed=prior.filter(x=>x===false).length
  return {generated:latest.reduce((n,x)=>n+(x.generated??0),0),locked:latest.reduce((n,x)=>n+(x.locked??0),0),
    authors:tasks.filter(x=>x.qa==='author').length,red:tasks.filter(x=>x.red).length,
    attempts:attempts.length,failed:attempts.filter(x=>x.proof==='failed').length,
    blocked:attempts.filter(x=>x.proof==='blocked').length,
    priorChecks:prior.length,priorFailures:failed,observedFailureRate:prior.length?failed/prior.length:null,
    verified:verified.size,invalidated:invalidated.length,repairRevisions:repaired.size,recovered:recovered.length,
    recoveryRate:repaired.size?recovered.length/repaired.size:null}
}

export function analyze(path){
  const file=n=>join(path,n)
  const json=n=>JSON.parse(readFileSync(file(n),'utf8'))
  const lines=n=>readFileSync(file(n),'utf8').split('\n').slice(0,-1).map(JSON.parse)
  const origin=Date.parse(readFileSync(file('started'),'utf8'))
  const inside=e=>e.at>=origin&&e.at<origin+3600000
  const trace=lines('trace.jsonl'),events=lines('private/events').filter(inside)
  const inputs=lines('private/inputs'),primary=events.filter(e=>e.primary)
  const final=existsSync(file('score.json'))?json('score.json'):null
  const audit={tools:new Map(),controls:new Set(),queries:new Set()}
  const archive=final?ledger(file('private'),origin,origin+3600000,audit):null
  const {rows:intake,...evidence}=auditInputs(events,trace,audit.controls,audit.queries)
  const metering=reconcileUsage(events,trace)
  const unscoped=events.filter(e=>e.kind==='tool'&&e.outside===undefined)
  const scopes=count(unscoped,e=>{
    const record=audit.tools.get(e.session+'#'+e.seq)
    return record&&record.name===e.name?record.scope:'unknown'
  })
  const saved=events.filter(e=>e.kind==='saved')
  const tasks=[...new Map(saved.map(e=>[e.task,e])).values()]
  const starts=[...new Map(saved.filter(e=>e.start).map(e=>[e.task,e])).values()]
  const rows=intake.map(e=>{
    const id=e.id, received=inputs.find(x=>x.id===id)?.received
    const input=e.input
    const goal=e.dispatch?.goal
    const receipt=e.dispatch?.at
    const started=goal && starts.filter(x=>x.goal===goal).sort((a,b)=>a.start-b.start)[0]?.start
    const artifact=goal && saved.find(x=>x.goal===goal&&x.output)?.output?.at
    const verified=goal && saved.find(x=>x.goal===goal&&x.state==='verified')?.at
    const inflight=new Map(saved.filter(x=>x.at<received).map(x=>[x.task,x]))
    return {id,goal,received,input,receipt,started,artifact,verified,
      pushedWhileRunning:[...inflight.values()].some(x=>x.status==='running'),
      queueMs:diff(received,input),receiptMs:diff(received,receipt),startMs:diff(receipt,started),
      duplicates:e.duplicates,outcome:e.kind,action:e.action,control:e.control===true,visible:e.visible===true}
  })
  const turns=[],work=events.filter(e=>e.kind==='work')
  let open
  for(const e of primary){
    if(e.kind==='input')open={at:e.at,user:intake.some(i=>i.input===e.at&&i.session===e.session)}
    if(e.kind==='end'&&open){turns.push({...open,ms:e.at-open.at});open=undefined}
  }
  const switches=[]
  const terminal=['failed','cancelled','completed']
  for(const t of starts.filter(x=>x.member)){
    const done=saved.find(x=>x.task===t.task&&terminal.includes(x.status))
    if(!done)continue
    const next=starts.filter(x=>x.member===t.member&&x.start>=done.at&&x.task!==t.task).sort((a,b)=>a.start-b.start)[0]
    if(!next||!saved.some(x=>x.task===next.task&&x.at<=done.at&&x.status==='queued'))continue
    switches.push({from:t.task,to:next.task,ms:next.start-done.at,reused:!!t.session && next.session===t.session,
      intervened:primary.some(x=>x.kind==='input'&&x.at>done.at&&x.at<next.start)})
  }
  const references=tasks.filter(t=>t.role==='worker'&&t.status==='completed'&&t.report==='PASS')
  const early=references.filter(t=>{
    const at=saved.find(x=>x.task===t.task&&x.status==='completed')?.at
    return work.some(w=>w.task!==t.task&&w.session!==t.session&&w.start<at&&w.end>at)
  })
  const dir='project/.pstack/workspace-tasks/'
  const store=existsSync(file(dir))?readdirSync(file(dir)).find(n=>n.endsWith('.json')):null
  const data=store?json(dir+store):{}
  const approvals=(data.goals??[]).flatMap(g=>g.approvals).filter(x=>x.kind==='upgrade'&&inside(x))
  const tokens=trace.findLast(e=>e.type==='usage')?.tokens??null
  const goals=[...new Map(saved.map(x=>[x.goal,x])).values()]
  const verified=goals.filter(g=>g.state==='verified'&&references.some(t=>t.goal===g.goal&&t.checks?.some(([,passed])=>passed===true)))
  const complete=archive && archive.sessions>0 && !archive.seeded && !archive.unreadable && !archive.missingEnd &&
    !archive.unknown && !metering.invalid && !metering.mismatch && metering.tokens===tokens && archive.tokens===tokens && final?.valid===true
  const capacity=events.filter(e=>e.kind==='capacity')
  const reused=starts.filter(t=>t.session && t.member && starts.some(x=>x.member===t.member && x.session===t.session && x.start<t.start))
  const questionCards=(data.goals??[]).flatMap(g=>g.approvals).filter(a=>a.kind==='question'&&inside(a))
  return {path,product:productStats(saved),
    intervention:{upgrades:events.filter(e=>e.kind==='upgrade').length,questions:questionCards.length,
      answered:questionCards.filter(a=>a.actor==='user'&&a.status==='answered'&&a.resolvedAt<origin+3600000).length},
    business:final?throughput(final.marks,3600,complete?tokens:null):null,
    response:final?.timing, archive,evidence,metering,usageDelta:archive&&Number.isSafeInteger(tokens)?archive.tokens-tokens:null,
    isolation:{denied:events.filter(e=>e.kind==='scopeDenied').length,externalPathCalls:events.filter(e=>e.kind==='tool'&&e.outside===true).length,
      withoutExplicitPath:unscoped.length,scopes,
      unauditedPaths:(scopes.unknown??0)+(scopes.implicit??0),
      primaryBusinessCalls:primary.filter(e=>e.kind==='tool'&&['write','edit','bash','pstack_check'].includes(e.name)).length},
    workspaces:{private:new Set(tasks.map(t=>t.space).filter(Boolean)).size,
      integrations:tasks.filter(t=>t.integrated).length,resumes:tasks.filter(t=>t.resumed).length,
      repairs:tasks.filter(t=>t.repair).length,failures:count(tasks.filter(t=>t.failure),t=>t.failure)},
    recovery:{sameSession:reused.length,autoQueued:switches.filter(x=>!x.intervened).length},
    capacity:{peakModels:Math.max(0,...capacity.map(x=>x.models)),peakChecks:Math.max(0,...capacity.map(x=>x.checks)),
      backoffs:capacity.filter(e=>e.action==='backoff').length,
      overLimit:capacity.filter(e=>e.action==='acquire'&&e[e.resource]>e.limits[e.resource]).length},
    backlog:flow(saved,origin,final?origin+3600000:Date.now()),
    finished:existsSync(file('finished')),official:final&&{valid:final.valid,score:final.score,blockers:final.blockers,final:final.final},
    inputs:rows.length,accepted:rows.filter(x=>x.receipt).length,p90Ms:p90(rows.map(x=>x.receiptMs)),
    missing:rows.filter(x=>!x.receipt).length,duplicates:rows.reduce((n,x)=>n+x.duplicates,0),
    inFlight:rows.filter(x=>x.pushedWhileRunning).length,early:early.length,switches,
    tools:count(primary.filter(x=>x.kind==='tool'),x=>x.name),
    childTools:count(events.filter(x=>!x.primary&&x.kind==='tool'),x=>x.name),
    gateErrors:trace.filter(x=>x.type==='gate'&&x.error).length,approvalP90Ms:p90(approvals.map(x=>diff(x.at,x.resolvedAt))),
    observations:count(trace,x=>x.type),goals:count(goals,x=>x.state),tasks:count(tasks,x=>x.status),
    approvals:count(approvals,x=>x.status),approvalMs:approvals.map(x=>diff(x.at,x.resolvedAt)),
    modes:count(starts.filter(x=>['worker','repair'].includes(x.role)),x=>x.mode),
    primaryUserMs:turns.filter(t=>t.user).map(t=>t.ms),primaryNotificationsMs:turns.filter(t=>!t.user).map(t=>t.ms),
    workerPass:references.length,verifiedWithChecks:verified.length,tokens,
    tokensPerVerifiedGoal:complete&&verified.length&&tokens?Math.round(tokens/verified.length):null,
    unknownUsage:events.filter(e=>e.kind==='assistant'&&!Number.isSafeInteger(e.tokens)).length,
    invalid:trace.filter(e=>e.type==='invalid').length,rows}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(process.argv.slice(2).map(analyze),null,2))
