import type {Task,SessionState} from './workspace-domain.mjs'

export type UnitStatus='created'|'ready'|'running'|'waiting'|'paused'|'verifying'|'completed'|'failed'|'cancelled'
export type Unit=Readonly<{
  parentId?:string
  taskId:string
  sessionId?:string
  execution?:Task['status']
  resource?:string
  granted?:boolean
  status:UnitStatus
  verdict?:string
  version:number
}>
type NativeSession={id:string,header?:{origin?:string}}
export type NativeAgent<S=NativeSession>={session:S,status?:string,
  inbox?:{nextTurn?:readonly unknown[],nextStep?:readonly unknown[],hasPending?:boolean}}
export type UnitEvents<S> = {
  'agent/status':[{agent:NativeAgent<S>,status:string}]
  'agent/error':[{agent:{session:S}}]
  'agent/disposed':[{agent:{session:S}}]
}
type Hint='idle'|'running'|'error'|'disposed'|'end'|'start'
type Listener=(next:Unit,prior?:Unit)=>void
export const terminal=(status:UnitStatus)=>status==='completed'||status==='failed'||status==='cancelled'
export function executionPhase(state:SessionState){
  if(!state||typeof state.running!=='boolean'||state.queue!==null&&!Array.isArray(state.queue)||
    state.pendingInput!==null&&!Array.isArray(state.pendingInput))throw Error('Session state snapshot is invalid or unavailable')
  if(state.pendingInput?.length)return 'waiting'
  return state.running||state.queue?.length?'running':'idle'
}
export function phaseOfUnit(task:Task):UnitStatus{
  switch(task.status){
    case 'completed':case 'failed':case 'cancelled':return task.status
    case 'queued':return task.paused?'paused':'ready'
    case 'starting':return 'created'
    case 'parked':return task.paused?'paused':'waiting'
    case 'waiting':return 'waiting'
    case 'cancelling':return 'waiting'
    case 'running':return task.park||task.resourceHistory?.at(-1)?.state==='queued'?'waiting':task.pendingReport||task.phase==='reported'||task.role==='acceptance'?'verifying':'running'
  }
}

// One stream per plugin instance. Transport hints never manufacture a verdict.
// Full jobs publish only after persistence, standalone work after native idle
// and the pStack closeout of the same run.
export function createWorkUnits(signal:AbortSignal){
  const tasks=new Map<string,Unit>(),sessions=new Map<string,Unit>()
  const remembered=new WeakMap<Task,Unit>()
  const history=new Map<string,Unit>()
  const listeners=new Set<Listener>()
  const observers=new Set<(session:NativeSession,hint:Hint,agent?:NativeAgent)=>void>()
  const key=(parent:string,id:string)=>JSON.stringify([parent,id])
  function publish(value:Omit<Unit,'version'>,restore=false){
    if(signal.aborted)return
    const prior=value.parentId?tasks.get(key(value.parentId,value.taskId)):sessions.get(value.sessionId!)
    if(prior&&prior.taskId===value.taskId&&prior.sessionId===value.sessionId&&prior.status===value.status&&
      prior.execution===value.execution&&prior.verdict===value.verdict&&prior.resource===value.resource&&prior.granted===value.granted)return
    const next=Object.freeze({...value,version:(prior?.version??0)+1})
    if(prior?.sessionId&&prior.sessionId!==next.sessionId&&sessions.get(prior.sessionId)===prior)sessions.delete(prior.sessionId)
    if(next.parentId)tasks.set(key(next.parentId,next.taskId),next)
    if(next.sessionId)sessions.set(next.sessionId,next)
    // Keep the active set and a bounded recent terminal window only. Older
    // results still belong to the durable task tree, never to an agent object.
    const identity=key(next.parentId??'',next.taskId)
    history.delete(identity)
    if(terminal(next.status))history.set(identity,next)
    if(history.size>256){
      const oldest=history.keys().next().value!
      const row=history.get(oldest)!
      history.delete(oldest)
      if(tasks.get(oldest)===row)tasks.delete(oldest)
      if(row.sessionId&&sessions.get(row.sessionId)===row)sessions.delete(row.sessionId)
    }
    if(!restore)for(const fn of listeners){
      try{fn(next,prior)}catch{/* A UI subscriber cannot roll back a committed transition. */}
    }
  }
  function commit(parentId:string,rows:Task[],restore=false){
    for(const t of rows){
      const prior=remembered.get(t),status=phaseOfUnit(t)
      const resource=t.resourceHistory?.at(-1)?.state
      if(prior&&prior.resource===resource&&prior.granted===!!t.granted&&prior.status===status&&prior.execution===t.status&&prior.sessionId===t.sessionId&&prior.verdict===t.verdict)continue
      publish({parentId,taskId:t.id,status,execution:t.status,granted:!!t.granted,...(resource?{resource}:{}),
        ...(t.sessionId?{sessionId:t.sessionId}:{}),...(t.verdict?{verdict:t.verdict}:{})},restore)
      const snapshot=tasks.get(key(parentId,t.id))
      if(snapshot)remembered.set(t,snapshot)
    }
  }
  function native(session:NativeSession,hint:Hint,agent?:NativeAgent){
    if(signal.aborted||!session?.id||session.header?.origin==='subagent')return
    for(const fn of observers){
      try{fn(session,hint,agent)}catch{/* Host event dispatch must remain synchronous and safe. */}
    }
  }
  function listen<S extends NativeSession>(on:<K extends keyof UnitEvents<S>>(name:K,fn:(...args:UnitEvents<S>[K])=>void)=>void){
    on('agent/status',({agent,status})=>native(agent.session,status==='idle'?'idle':'running',agent))
    on('agent/error',({agent})=>native(agent.session,'error'))
    on('agent/disposed',({agent})=>native(agent.session,'disposed'))
  }
  signal.addEventListener('abort',()=>{listeners.clear();observers.clear();tasks.clear();sessions.clear();history.clear()},{once:true})
  return {commit,publish,native,listen,
    get:(id:string)=>sessions.get(id),task:(parentId:string,id:string)=>tasks.get(key(parentId,id)),
    subscribe(fn:Listener){listeners.add(fn);return ()=>listeners.delete(fn)},
    observe(fn:(session:NativeSession,hint:Hint,agent?:NativeAgent)=>void){observers.add(fn);return ()=>observers.delete(fn)},
    forget(id:string){sessions.delete(id)}
  }
}
export type WorkUnits=ReturnType<typeof createWorkUnits>
