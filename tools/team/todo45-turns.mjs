import {locks,identity} from './todo-locks.mjs'
import {LIVE,RUNNING,occupied} from './workspace-state.mjs'
import {currentMember} from './persistent-team.mjs'
import {holdsSlot} from './parallel-work.mjs'
const listeners=new WeakMap()
export const yielding=t=>t.fileWaits?.some(w=>w.agent===t.sessionId&&w.yielded)&&RUNNING.has(t.status)
export function signalTurns(tasks){
 for(const t of tasks)for(const fn of listeners.get(t)??[])fn()
}
function available(tree,t,limit){
 const live=tree.data.tasks.filter(p=>p!==t&&(!yielding(p)&&LIVE.has(p.status)||holdsSlot(p)))
 const writers=tree.data.tasks.filter(p=>p!==t&&!yielding(p)&&p.granted&&p.writeScopes?.length&&!['completed','cancelled','failed'].includes(p.status))
 if(t.granted&&t.writeScopes?.length&&writers.length>=(tree.budget?.limits.writers??Infinity))return false
 return live.length<limit&&live.filter(p=>p.goalId&&p.role!=='acceptance').length<(tree.budget?.limits.workers??Infinity)&&
   live.filter(p=>p.memberId).length<(tree.data.team?.elastic?.max??Infinity)
}
export async function enterFile(tree,t,paths,file,owner,exec,shutdown,limit,locked,save,schedule){
 const control=new AbortController()
 const signal=AbortSignal.any([shutdown,control.signal,...exec?.signal?[exec.signal]:[]])
 const ticket=locks.acquire(tree.cwd,paths,owner,signal)
 const queued=locks.queue.find(q=>q.id===identity(owner))
 if(!queued)return ticket
 const w={agent:owner.agent,task:t.id,session:t.sessionId,generation:owner.generation,revision:owner.revision,
   files:paths.length===1?[file]:[...paths],file,priority:queued.priority,order:queued.order,since:queued.at,yielded:owner.agent===t.sessionId&&!t.resourceLease&&!t.pendingWrite&&!t.holdSlot}
 const stale=()=>!RUNNING.has(t.status)||t.sessionId!==w.session||t.revision!==w.revision||(t.generation??0)!==w.generation||
   !currentMember(tree.data,t)||t.pauseRequested||t.paused||t.park||t.report||t.approvalId||t.stopReason
 const change=()=>{
   if(stale())control.abort()
   else if(resume&&(!w.yielded||available(tree,t,limit)))resume()
 }
 let resume,lease
 const update=fn=>locked(owner.coordinator,async()=>{
   fn()
   if(!shutdown.aborted)await save(tree)
 })
 const list=listeners.get(t)??new Set()
 listeners.set(t,list);list.add(change)
 const clear=()=>{t.fileWaits=t.fileWaits?.filter(x=>x!==w);if(!t.fileWaits?.length)delete t.fileWaits}
 ticket.catch(()=>{})
 try{
   tree.budget?.end(owner.agent)
   await update(()=>{
     if(stale()||signal.aborted)throw Error('Stale wait')
     ;(t.fileWaits??=[]).push(w)
   })
   if(w.yielded)await locked(owner.coordinator,()=>schedule(tree))
   lease=await ticket
   // A competing job may now occupy the released slot. Re-enter only
   // on scheduler changes, without waking a model or retrying the tool.
   while(true){
     let event
     await update(()=>{
       if(signal.aborted||stale())throw Error('Cancelled wait')
       if(!w.yielded||available(tree,t,limit)){clear();return}
       w.capacity=true
       event=new Promise(resolve=>{resume=resolve})
     })
     if(!event)return lease
     signal.addEventListener('abort',resume,{once:true})
     if(!signal.aborted)await event
     signal.removeEventListener('abort',resume)
     resume=undefined
   }
 }catch(e){
   control.abort()
   const held=lease??await ticket.catch(()=>null)
   held?.finish()
   await update(clear)
   throw e
 }finally{list.delete(change)}
}
export async function restoreTurns(data,stateOf){
 let dirty=false
 for(const t of data.tasks){
   if(t.fileLease){delete t.fileLease;dirty=true}
   if(t.fileSet){
     const g=t.fileSet
     delete t.fileSet;dirty=true
     // An idle pre-crash holder has no live lease. Rejoin behind active waiters.
     if(!t.pendingWrite)t.fileWaits=[{...g,task:t.id,priority:-10,order:Number.MAX_SAFE_INTEGER,since:Date.now()}]
   }
   if(!t.fileWaits?.length)continue
   const waits=t.fileWaits
   delete t.fileWaits
   dirty=true
   if(!RUNNING.has(t.status)||t.paused||t.pauseRequested||t.pendingWrite||t.approvalId||t.report||t.stopReason)continue
   const idle=await stateOf(t.sessionId).catch(()=>null)
   const current=data.goals.some(g=>g.id===t.goalId&&g.revision===t.revision&&!g.withdrawal&&!['cancelled','verified'].includes(g.status))
   if(!idle||occupied(idle)||!current||!currentMember(data,t)||t.resourceLease||
      waits.some(w=>w.task!==t.id||w.session!==t.sessionId||w.revision!==t.revision||w.generation!==(t.generation??0)||
        w.agent!==w.session||!Array.isArray(w.files)||!w.files.length||
        data.tasks.some(p=>p.pendingWrite&&w.files.some(name=>name.toLowerCase()===p.pendingWrite.file.toLowerCase())))){
     t.status='cancelling';t.error='Interrupted file wait requires inspection'
     continue
   }
   t.granted=false;t.status='parked';t.phase='resources'
   t.waitingSince=waits[0].since;t.waitOrder=waits[0].order
   t.interruptedFiles=[...new Set(waits.flatMap(w=>w.files))].sort()
   t.reclaim={files:t.interruptedFiles,priority:waits[0].priority,order:t.waitOrder,since:t.waitingSince}
   t.updatedDependency='Interrupted file queue. Read current files and regenerate. Use acquire-files with recoveryFiles and revision or release-files to abandon. Never replay prior writes.'
   t.checks=[]
 }
 return dirty
}
