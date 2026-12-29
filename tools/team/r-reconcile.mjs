// A disk match alone cannot establish that a native write has returned.
// Keep completion witnesses local to the actual invocation. Reloaded,
// unacknowledged and older journals remain quarantined.
const returned=new WeakSet()
export function rejected(entry){ returned.add(entry) }

export async function reconcile(tree,peers,stateOf,save,unchanged){
  for(const task of tree.data.tasks){
    const p=task.pendingWrite
    if(!p||!returned.has(p)||!task.sessionId||!['cancelled','failed'].includes(task.status)||
       task.granted||tree.draining(task)||task.resourceLease||task.retriedBy)continue
    const goal=tree.data.goals.find(g=>g.id===task.goalId)
    if(!goal?.journaled||goal.teamId!==tree.data.team?.id||goal.revision!==task.revision)continue
    const state=await stateOf(task.sessionId).catch(()=>null)
    if(state?.running!==false||state.queue?.length||state.pendingInput?.length||
       p!==task.pendingWrite||tree.draining(task))continue
    const held=[...tree.data.tasks,...peers].some(t=>t!==task&&(
      t.pendingWrite?.file===p.file||t.sessionId===task.sessionId&&['starting','running','waiting','cancelling'].includes(t.status)||
      t.granted&&t.writeScopes?.some(path=>path===p.file||p.file.startsWith(path+'/'))))
    if(held)continue
    try{if(!unchanged(tree,goal,task,p))continue}catch{continue}
    const w=goal.withdrawal
    const prior=w?.reserved
    // The same path can have successful earlier writes still due for undo.
    if(w&&!tree.data.tasks.some(t=>t.goalId===goal.id&&t.snapshots?.some(s=>s.file===p.file)))
      w.reserved=w.reserved.filter(file=>file!==p.file)
    const log=task.reconciliations??=[]
    log.push({file:p.file,key:p.key,owner:p.owner,outcome:'no-effect',at:Date.now()})
    delete task.pendingWrite
    try{await save(tree)}catch(error){
      task.pendingWrite=p
      log.pop()
      if(w)w.reserved=prior
      throw error
    }
  }
}
