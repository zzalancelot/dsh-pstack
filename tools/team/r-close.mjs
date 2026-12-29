function entry(goal,t){
 return goal.integrations?.some(q=>q.revision===goal.revision&&q.jobs.includes(t.parallelId))||
   Object.hasOwn(goal.contract?.files??{},t.outputFile)?t.outputFile:undefined
}
function eligible(goal,t){
 return goal.teamId&&goal.parallel&&!goal.withdrawal&&!['cancelled','failed','verified'].includes(goal.status)&&
   t.goalId===goal.id&&t.revision===goal.revision&&t.role==='worker'&&entry(goal,t)&&
   t.status==='parked'&&t.plannedDependencies?.length&&!t.sessionId&&!t.approvalId&&!t.granted&&
   !t.plan&&!t.report&&!t.checkpoint&&!t.holdSlot&&!t.pendingWrite&&!t.retriedBy&&!t.stopReason&&
   !t.afterCheckpoint&&!t.inputs?.length&&!goal.approvals?.some(a=>a.status!=='approved'&&a.taskIds?.includes(t.id))
}
export function arm(goal,t,actor,args){
 if(actor!=='parent'||args.revision!==goal.revision||args.resumeWhenReady!==true||!eligible(goal,t))
   throw Error('Only unstarted integration waiters support conditional pause at the current revision')
 return {id:t.id,revision:t.revision,file:t.outputFile,deps:[...t.plannedDependencies]}
}
export function ready(goal,t,group){
 const x=t.resumeTicket
 return x&&t.paused&&eligible(goal,t)&&x.id===t.id&&x.revision===t.revision&&x.file===t.outputFile&&
   JSON.stringify(x.deps)===JSON.stringify(t.plannedDependencies)&&x.deps.every(id=>group.some(p=>
     p.id===id&&p.goalId===goal.id&&p.revision===goal.revision&&p.status==='completed'&&
     p.report?.verdict==='PASS'&&!p.pendingWrite&&!p.retriedBy&&!p.paused))
}
export function closeout(data){
 const rows=[]
 for(const g of data.goals??[]){
   if(g.teamId!==data.team?.id||g.withdrawal||g.status==='cancelled')continue
   for(const t of data.tasks){
     if(t.goalId!==g.id||t.revision!==g.revision||t.retriedBy||!t.parallelId)continue
     const file=entry(g,t)
     if(t.status==='completed'&&(!file||g.status==='verified'))continue
     rows.push({goal:g.id,revision:g.revision,task:t.id,file:t.outputFile,entry:file,
       state:t.paused?t.resumeTicket?'conditional':'paused':t.status==='completed'?'review':t.status,
       next:t.paused&&!t.resumeTicket&&t.plannedDependencies?.length&&t.plannedDependencies.every(id=>data.tasks.some(p=>
         p.id===id&&p.goalId===g.id&&p.revision===g.revision&&p.status==='completed'&&p.report?.verdict==='PASS'&&
         !p.pendingWrite&&!p.retriedBy))?'resume only when authorized':undefined,
       waiting:t.resumeTicket?.deps??t.blockers})
   }
 }
 return rows
}
export function routing(goal,deliverables){
 const claims=new Set()
 if(goal.teamId)for(const t of deliverables){
   const file=entry(goal,t)
   if(!file)continue
   for(const id of t.plannedDependencies??[]){
     const part=deliverables.find(p=>p.id===id)
     if(part?.outputFile&&part.outputFile!==file)
       claims.add('Verify '+part.outputFile+' through '+file+' with current behavior, including removal of withdrawn requirements')
   }
 }
 return [...claims]
}
