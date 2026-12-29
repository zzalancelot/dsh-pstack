// Called only inside replaceMissing, immediately after an idle, pre-grant
// failure is replaced. Never infer permission from a persisted retriedBy
// pointer or a manual retry (which may carry a different assignment).
export function rebindWaiters(data,goal,old,next){
 if(!data.team?.enabled||goal.teamId!==data.team.id||goal.withdrawal||
    ['verified','cancelled'].includes(goal.status)||old.status!=='failed'||
    old.role!=='worker'||next.role!=='worker'||!old.memberId||old.memberId!==next.memberId||
    !old.parallelId||old.parallelId!==next.parallelId||!old.outputFile||old.outputFile!==next.outputFile||
    old.goalId!==goal.id||next.goalId!==goal.id||old.revision!==goal.revision||next.revision!==goal.revision||
    next.retryOf!==old.id||old.retriedBy!==next.id||next.id===old.id||next.retriedBy||
    !next.freshSession||next.sessionId||next.requiredMode!==old.requiredMode||
    old.granted||old.plan||old.baseline||old.report||old.pendingWrite||old.outputVersion||
    old.writeScopes?.length||old.snapshots?.length||old.checks?.length)return
 for(const waiter of data.tasks){
   if(waiter.goalId===goal.id||waiter.role!=='worker'||!waiter.memberId||waiter.status!=='parked'||
      waiter.sessionId||waiter.granted||waiter.plan||waiter.report||waiter.pendingWrite||
      waiter.retriedBy||!waiter.inputs?.length)continue
   const owner=data.goals.find(g=>g.id===waiter.goalId)
   if(owner?.teamId!==goal.teamId||owner.revision!==waiter.revision||owner.withdrawal||
      ['cancelled','verified','failed'].includes(owner.status))continue
   const matches=waiter.inputs.filter(i=>i.taskId===old.id)
   if(matches.length!==1||matches[0].revision!==goal.revision||matches[0].file!==old.outputFile||
      matches[0].digest!==undefined||waiter.inputs.some(i=>i.taskId===next.id))continue
   // Bind the identity only. inputState will pin the new digest after
   // independent verification. Leave approvals and scheduling untouched.
   waiter.inputs=waiter.inputs.map(i=>i===matches[0]?{taskId:next.id,revision:goal.revision,file:next.outputFile}:i)
   if(waiter.blockers)waiter.blockers=waiter.blockers.map(id=>id===old.id?next.id:id)
 }
}
