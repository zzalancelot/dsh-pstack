// One queue per declared output within the current requirement. Existing
// checkpoint/slot protocols keep their own ordering and authority.
export function queueIntegration(goal,tasks,rows){
  if(!goal.teamId)return
  const byPath=new Map()
  for(const [i,t] of tasks.entries()){
    if(rows[i].integration && (!t.outputFile || t.parentReadOnly))throw Error('Integration needs a writable output')
    if(!t.outputFile)continue
    const group=byPath.get(t.outputFile)??[]
    group.push({t,explicit:rows[i].integration})
    byPath.set(t.outputFile,group)
  }
  for(const [file,group] of byPath){
    if(group.length===1&&!group[0].explicit)continue
    if(group.some(({t})=>t.delivery!=='complete'||t.afterCheckpoint||t.holdSlot)){
      if(group.some(row=>row.explicit))throw Error('Use independent checkpoint or integration protocols')
      continue
    }
    const queue={file,jobs:group.map(({t})=>t.parallelId),revision:goal.revision}
    ;(goal.integrations??=[]).push(queue)
    let prior
    for(const {t} of group){
      if(prior){
        t.plannedDependencies=t.dependencies=[...new Set([...t.dependencies??[],prior.id])]
        t.blockers=[...new Set([...t.blockers??[],prior.id])]
        t.status='parked'
      }
      prior=t
    }
  }
}

// Validate before cancelling any worker. The host remaps plannedDependencies
// through replacements and expires the earlier proof during revise.
export function migration(goal,group,dependency){
  const active=queues(goal)
  if(goal.integrations?.length&&!active.length)throw Error('Missing integration revision')
  const members=new Set()
  for(const q of active){
    let prior
    for(const job of q.jobs){
      const matches=group.filter(t=>t.parallelId===job)
      const t=matches[0]
      if(matches.length!==1||t.revision!==goal.revision||t.outputFile!==q.file||
        prior&&!t.plannedDependencies?.some(id=>dependency(id)===prior.id))
        throw Error('Cannot rebuild integration')
      members.add(t.id)
      prior=t
    }
  }
  return {members,queues:active.map(q=>({...q,revision:goal.revision+1}))}
}
export function queues(goal){
  return goal.integrations?.filter(q=>q.revision===goal.revision)??[]
}
export function intermediate(goal,task){
  return queues(goal).some(q=>q.file===task.outputFile&&q.jobs.slice(0,-1).includes(task.parallelId))
}
export function combined(goal,group){
  return queues(goal).map(q=>{
    const steps=q.jobs.map(job=>group.find(t=>t.parallelId===job))
    if(steps.some((t,i)=>t?.revision!==goal.revision||t.status!=='completed'||t.report?.verdict!=='PASS'||
        t.outputVersion?.file!==q.file||!t.outputVersion.digest||
        (i&&t.outputBefore!==steps[i-1].outputVersion.digest)))return {file:q.file,missing:true}
    return {file:q.file,steps:steps.map(t=>({id:t.id,job:t.parallelId,digest:t.outputVersion.digest}))}
  })
}

// Never infer permission to replay side effects. Only replace a terminal
// pre-grant attempt once. Standard approval is requested afresh.
export async function replaceMissing(tree,goal,group,stateOf,create){
  if(goal.withdrawal||goal.status==='cancelled'||goal.status==='verified'||!tree.data.team?.enabled)return
  for(const q of queues(goal)){
    for(const job of q.jobs){
      const t=group.find(t=>t.parallelId===job)
      if(!t||t.status!=='failed'||!t.sessionId||t.outputFile!==q.file||t.role!=='worker'||
         t.retriedBy||t.retryOf||t.retryCount||t.dependencyFailure||t.stopReason||t.approvalId||
         t.granted||t.plan||t.baseline||t.report||t.inputs?.length||t.reuseTaskId||t.resourceLease||
         t.writeScopes?.length||t.snapshots?.length||t.pendingWrite||t.checks?.length||
         tree.draining(t)||tree.data.tasks.some(p=>p.pendingWrite?.file===q.file)||
         goal.approvals.some(a=>a.taskIds.includes(t.id)&&a.status!=='answered'))continue
      const state=await stateOf(t.sessionId).catch(()=>null)
      if(state?.running!==false||state.queue?.length||state.pendingInput?.length||tree.draining(t))continue
      const next=create(t)
      if(!next)continue
      next.outputFile=t.outputFile
      next.parallelId=t.parallelId
      next.delivery='complete'
      next.freshSession=true
      next.retryOf=t.id
      next.retryCount=1
      next.priority=t.priority
      if(t.plannedDependencies){
        next.plannedDependencies=next.dependencies=[...t.plannedDependencies]
        next.status='parked'
      }
      t.retriedBy=next.id
      if(goal.primaryTaskId===t.id){goal.primaryTaskId=next.id; delete goal.sessionId}
    }
  }
}
