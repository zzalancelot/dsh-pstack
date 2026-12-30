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
   const check=!last?'missing':last.passed&&last.fingerprint?'recorded':last.terminal?'failed':'unavailable'
   return {task:t.id,role:t.role,agentVerdict:receipt,execution:t.status,check,
     protocol:t.protocolFaults?.length??0,renewal:!!t.reclose,
     stop:t.stopReason?'limit':t.pendingWrite?'unconfirmed':t.error?'execution':undefined}
 })
 const review=rows.find(t=>t.role==='acceptance'&&t.status==='completed')
 const accepted=g.status==='verified'&&!g.withdrawal&&review?.report?.verdict==='PASS'&&
   rows.some(t=>t.todoOwner)&&rows.every(t=>t.revision===g.revision&&!t.pendingWrite&&t.status==='completed'&&t.report?.verdict==='PASS'&&t.checks?.at(-1)?.passed&&t.checks.at(-1).fingerprint)
 return {evidence,conclusion:accepted?'verified':rows.some(t=>t.report?.verdict==='ISSUES')?'issues':'unconfirmed'}
}
