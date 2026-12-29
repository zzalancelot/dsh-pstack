// Bind a combined review to the accepted source units, not to worker names.
export function compose(data,group){
 const refs=group.filter(t=>t.role!=='acceptance').flatMap(t=>t.inputs??[])
 const ids=new Set(refs.map(r=>r.taskId))
 if(ids.size<2)return []
 const evidence=[]
 for(const id of ids){
   const source=data.tasks.find(t=>t.id===id)
   const goal=data.goals.find(g=>g.id===source?.goalId)
   const review=data.tasks.findLast(t=>t.goalId===goal?.id&&t.revision===goal?.revision&&t.role==='acceptance'&&!t.retriedBy)
   const output=source?.outputVersion
   if(!goal||goal.teamId!==data.team.id||goal.status!=='verified'||goal.productVerdict!=='PASS'||
      goal.withdrawal||source.retriedBy||source.status!=='completed'||source.report?.verdict!=='PASS'||
      !output?.digest||source.revision!==goal.revision||review?.verdict!=='VERIFIED'||
      refs.some(r=>r.taskId===id&&(r.revision!==goal.revision||r.file!==output.file||r.digest!==output.digest)))return null
   const checks=review.checks?.filter(c=>c.passed&&c.terminal&&c.fingerprint===review.baseline?.fingerprint)
     .map(c=>({id:c.id,suite:c.suite}))
   if(!checks?.length)return null
   evidence.push({goal:goal.id,revision:goal.revision,task:id,file:output.file,digest:output.digest,review:review.id,checks})
 }
 return evidence
}
export function bindReview(task,composition){
 if(!composition.length)return
 task.composition=composition
 for(const row of composition)task.criteria.push('Recheck '+row.goal+' revision '+row.revision+' through the combined entry using '+row.file)
 task.mandatorySuites=[...new Set([...(task.mandatorySuites??[]),...composition.flatMap(row=>row.checks.map(c=>c.suite)).filter(s=>s&&!['custom','inspect'].includes(s))])]
}
