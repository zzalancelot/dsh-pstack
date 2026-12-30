export function canReclose(t,g,hash){
 const c=t.checks?.at(-1)
 return !!(g.todo&&g.revision===t.revision&&!g.withdrawal&&t.sessionId&&!t.reclose&&!t.stopReason&&!t.pendingWrite&&
   !t.pauseRequested&&!t.paused&&!t.approvalId&&!t.retiredAt&&!t.retriedBy&&t.report?.verdict==='PASS'&&
   c?.passed&&hash&&c.fingerprint===hash&&!c.componentFile&&(!t.inputs?.length&&!t.plannedDependencies?.length))
}
export function deliveryFacts(g,rows){
 const evidence=rows.map(t=>{
   const last=t.checks?.at(-1)
   const receipt=t.report?.verdict
   const check=g.status==='stale'?'stale':!last?'missing':last.passed&&last.fingerprint?'recorded':last.terminal?'failed':'unavailable'
   const protocol=t.protocolFaults?.length??0
   const stop=t.ownerReview?.kind==='plan-residue'?'plan-review':t.pendingWrite?'unconfirmed':t.stopReason==='Unsupported check limit'?'protocol':
     t.stopReason?'limit':t.paused?'paused':t.status==='cancelled'?'cancelled':t.error?'execution':undefined
   const recovery=g.status==='stale'?'reverify':stop==='unconfirmed'?'quarantine':stop==='paused'?'explicit-resume':
     stop||receipt==='BLOCKED'?'review':t.reclose&&t.status==='queued'?'closeout-only':'none'
   return {task:t.id,role:t.role,...receipt?{agentVerdict:receipt}:{},execution:t.status,check,
     protocol,renewal:!!t.reclose,...stop?{stop}:{},recovery}
 })
 const review=rows.find(t=>t.role==='acceptance'&&t.status==='completed')
 const accepted=g.status==='verified'&&!g.withdrawal&&review?.report?.verdict==='PASS'&&
   rows.some(t=>t.todoOwner)&&rows.every(t=>t.revision===g.revision&&!t.pendingWrite&&t.status==='completed'&&t.report?.verdict==='PASS'&&t.checks?.at(-1)?.passed&&t.checks.at(-1).fingerprint)
 return {evidence,conclusion:g.status==='stale'?'stale':accepted?'verified':rows.some(t=>t.report?.verdict==='ISSUES')?'issues':'unconfirmed'}
}
