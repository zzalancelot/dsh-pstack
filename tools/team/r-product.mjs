// A new proof is scoped to its own revision. A later review does not revive an old PASS.
export function outcomes(data){
 return (data.delivery?.inputs??[]).map(item=>{
   const links=item.links.map(link=>{
     const goal=data.goals.find(g=>g.id===link.goal&&g.teamId===data.team.id)
     if(!goal)return {...link,state:'unknown'}
     const group=data.tasks.filter(t=>t.goalId===goal.id&&t.revision===goal.revision&&!t.retriedBy)
     const review=group.findLast(t=>t.role==='acceptance')
     const checks=review?.checks?.filter(c=>c.terminal&&c.passed&&!c.componentFile&&c.fingerprint&&c.fingerprint===review.baseline?.fingerprint)??[]
     const blocked=group.find(t=>t.paused||t.pendingWrite||t.approvalId)
     const state=goal.revision!==link.revision?'superseded':
       blocked?.pendingWrite?'unconfirmed-write':blocked?.paused?'paused':blocked?'approval':
       goal.withdrawal?.state??(goal.status==='cancelled'?'cancelled':
       goal.status==='verified'?goal.productVerdict==='PASS'&&review?.verdict==='VERIFIED'&&checks.length?'verified':'needs-evidence':
       goal.repairBlock?.reason??(goal.repairs>=2&&goal.status==='failed'?'repair-limit':goal.status))
     return {...link,state,current:goal.revision,review:review?.id,checks:checks.map(c=>c.id),
       regressions:review?.regressions??[],repairs:goal.repairs,outputs:group.filter(t=>t.outputFile).map(t=>[t.id,t.outputFile,t.outputVersion?.digest])}
   })
   const open=links.find(x=>!['verified','withdrawn','superseded'].includes(x.state))
   return {input:item.id,links,state:open?.state??(links.length?links.at(-1).state:'needs-classification'),
     settled:links.length>0&&!open&&links.some(x=>x.state!=='superseded')}
 })
}