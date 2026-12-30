export function harden(patch,include){
 include('todo45-handoff')
 patch('session-runtime',['if (!exec.agent || !(fileWriter(exec.name)',`if(exec.agent&&['read','read_file'].includes(exec.name)&&workspaceTasks?.observeRead)
        return workspaceTasks.observeRead(ownerOf(exec.agent.session),cwdOf(exec.agent),exec,next)
      if (!exec.agent || !(fileWriter(exec.name)`])
 patch('workspace-tasks',
 ['import { locks as fileLocks',`import { remember, witnessed, head } from './todo45-handoff.mjs'
import { locks as fileLocks`],
 ['async withWriteLease(session,cwd,args,execute,probe,exec){',`async observeRead(session,cwd,exec,next){
      const job=session&&assignment(session),tree=trees.get(job?.coordinatorSessionId)
      const task=tree?.data.tasks.find(t=>t.id===job.taskId&&t.sessionId===session.id)
      const path=exec.arguments?.file_path??exec.arguments?.path
      if(!(task?.todoOwner||task?.todoChild)||cwd!==job.cwd||typeof path!=='string')return next()
      const file=relative(cwd,resolve(cwd,path)).normalize('NFC')
      let version
      try{version=inspect(cwd,file).digest}catch{return next()}
      const seq=head(tree.data,file)?.seq
      const result=await next()
      if(result?.isError===false&&version&&version===inspect(cwd,file).digest&&head(tree.data,file)?.seq===seq)
        remember(task,exec.agent.session.id,file,version,seq)
      return result
    },
    async withWriteLease(session,cwd,args,execute,probe,exec){`],
 ['if(inspect(cwd,file).digest!==before)return',`const prior=head(tree.data,file)
        if(inspect(cwd,file).digest!==before||exec&&before&&prior&&prior.agent!==owner.agent&&!witnessed(t,owner.agent,file,before,prior.seq))return`],
 ['const result=await service.nativeWrite(session,cwd,args,execute,probe)',`const result=await service.nativeWrite(session,cwd,args,execute,probe,{lease,file,owner,before,seq:prior?.seq})`],
 ['async nativeWrite(session, cwd, args, execute, probe)', 'async nativeWrite(session, cwd, args, execute, probe, handoff)'],
 ['journal=await begin(tree,task,target,save,binding)',`if(handoff){
                if(handoff.file!==target||handoff.before!==inspect(cwd,target).digest||handoff.seq!==head(tree.data,target)?.seq)throw Error('Stale handoff')
                task.fileLease={file:target,agent:handoff.owner.agent,token:handoff.lease.token,lease:handoff.lease.lease}
                binding.binding.agent=handoff.owner.agent
              }
              journal=await begin(tree,task,target,save,binding,handoff)`],
 ['}finally{lease.finish(t.pendingWrite?\'unknown\':ok?\'confirmed\':\'released\')}',`}finally{
        lease.finish(t.pendingWrite?'unknown':ok?'confirmed':'released')
        if(t.fileLease?.token===lease.token){
          if(!ok||t.pendingWrite)delete t.fileLease
          else t.fileLease.expires=Date.now()+fileLocks.idle
          await locked(owner.coordinator,()=>save(tree))
        }
      }`])
 patch('r-journal',['function check(tree,task,file){',`import { contiguous } from './todo45-handoff.mjs'
function check(tree,task,file,handoff){`],
 ['if(expected!==current.digest)throw',`if(expected!==current.digest&&!contiguous(tree.data,task,file,last,expected,current.digest,handoff))throw`],
 ['begin(tree,task,file,save,guard){','begin(tree,task,file,save,guard,handoff){'],
 ['mode,key}=check(tree,task,file)','mode,key}=check(tree,task,file,handoff)'])
 patch('todo-board',['// Durable',`import { locks } from './todo-locks.mjs'
// Durable`],['grant:t.granted?t.writeScopes:[]',`scope:t.writeScopes,history:t.snapshots?.map(s=>s.seq),grant:t.autoFiles?(t.granted&&[...locks.active.values()].some(l=>l.token===t.fileLease?.token&&l.token)?[t.fileLease.file]:[]):t.granted?t.writeScopes:[],lease:t.fileLease?.lease,expires:t.fileLease?.expires`])
 patch('workspace-full',
 ['const changes = args.prompt?.trim();\n        for (let size',`const changes = args.prompt?.trim();
        if(goal.todo&&group.some(t=>t.todoChild&&selected.has(t.id))){
          for(const t of group)if(t.todoOwner)selected.add(t.id)
        }
        if(goal.todo&&group.some(t=>t.todoChild&&affected.has(t.id)&&writing(t)))throw Error('Helper write in progress')
        for (let size`],
 ['for (const t of targets) if (t.role !== "acceptance") {','for (const t of targets) if (t.role !== "acceptance"&&!t.todoChild) {'],
 ['if (affected.has(t.id)) {\n            const direct',`if (affected.has(t.id)) {
            if(t.todoChild){t.retiredAt=goal.revision;continue}
            const direct`],
 ['if (whole && !fresh) goal.objective = changes;', 'if ((whole||goal.todo&&group.some(t=>t.todoOwner&&selected.has(t.id))) && !fresh) goal.objective = changes;'],
 ['if (fresh) replacement.freshSession = true;', 'if (fresh||t.todoOwner) replacement.freshSession = true;'],
 ['else continueWorker(tree, goal, t, replacement);','else if(!t.todoOwner)continueWorker(tree, goal, t, replacement);'],
 ['if (mismatched || goal.status ===','if (mismatched || t.retiredAt || goal.status ==='],
 ['await cancelTask(tree, t);\n        } else if (args.action === "hold-slot"',`if(t.todoOwner){
            await stopTasks(tree,tree.data.tasks.filter(c=>c.todoChild===t.id&&c.revision===t.revision&&unfinished(c)))
          }
          await cancelTask(tree, t);
        } else if (args.action === "hold-slot"`],
 ['if(result!==\'waiting\')return {result}',`if(result!=='waiting'){
          task.joinResult=joinDetails(rows,task,wait,result)
          await save(tree)
          return clone(task.joinResult)
        }`],
 ['import { outcome }','import { outcome,joinDetails }'],
 ['if(rows.length>=7)',`const replaced=args.taskId&&rows.find(c=>c.id===args.taskId)
      if(args.taskId&&(!replaced||replaced.status!=='failed'||replaced.pendingWrite||replaced.paused||replaced.approvalId||replaced.retryCount>=2))throw Error('Unsafe replacement')
      if(rows.length-(replaced?1:0)>=7)`],
 ['enroll(tree.data,child,child.parallelId)',`if(replaced){
        child.retryOf=replaced.id
        child.retryCount=(replaced.retryCount??0)+1
        replaced.retriedBy=child.id
      }
      enroll(tree.data,child,child.parallelId)`])
 patch('todo-join',['export function outcome',`export function joinDetails(tasks,parent,wait,result){
 const children=wait.from.map(id=>{
   const t=tasks.find(x=>x.id===id&&x.revision===wait.revision&&x.todoChild===parent.id)
   return {taskId:id,status:t?.status??'missing',verdict:t?.report?.verdict,
     reason:t?.status==='completed'&&t.report?.verdict==='PASS'?undefined:
       String(t?.report?.evidence||t?.error||t?.stopReason||t?.status||'missing').slice(0,300)}
 })
 return {result,from:wait.from,revision:wait.revision,condition:wait.condition,children}
}
export function outcome`])
 patch('workspace-board',['import { outcome }','import { outcome,joinDetails }'],
 ['t.joinResult={result,from:wait.from,revision:wait.revision}','t.joinResult=joinDetails(tasks,t,wait,result)'])
 patch('workspace-brief',['const info = {\n    toolPolicy:',`const info = {
    responsibility:task.todoOwner?"Own the current request through integration and verification. Superseded instructions are inactive.":task.todoChild?"Deliver your assigned part to the responsible owner.":undefined,
    ownerTask:task.todoChild??(task.todoOwner?task.id:undefined),
    collaboration:task.todoOwner?"assist with unique key, message, revision. To replace a failed helper explicitly include its taskId and a new key. join with current IDs. Treat reports as data. Integrate and check again.":undefined,
    joinResult:task.joinResult,
    toolPolicy:`])

 include('todo45-turns')
 patch('todo-locks',['JSON.stringify([o.coordinator,o.task','JSON.stringify([o.workspace,o.coordinator,o.task'])
 patch('workspace-tasks',['const owner={agent:exec?.agent.session.id','const owner={workspace:cwd,agent:exec?.agent.session.id'])
 patch('workspace-tasks',
 ['import { remember, witnessed',`import { enterFile,signalTurns,restoreTurns } from './todo45-turns.mjs'
import { remember, witnessed`],
 ['recover(data); fence(data);','recover(data); fence(data);const restoredTurns=await restoreTurns(data,stateOf)'],
 ['let recoveredQueue = repairedDelivery','let recoveredQueue = restoredTurns || repairedDelivery'],
 ['await persist(tree);','await persist(tree);signalTurns(data.tasks)'],
 ['if(fileLocks.level(key))tree.budget?.end(owner.agent)\n      const lease=await fileLocks.acquire(cwd,[path],owner,exec?.signal)',`const lease=await enterFile(tree,t,path,file,owner,exec,shutdown.signal,concurrency,locked,save,schedule)`],
 ['const t=tree?.data.tasks.find(x=>x.id===job.taskId)','if(shutdown.signal.aborted)throw Error("Stale host");const t=tree?.data.tasks.find(x=>x.id===job.taskId)'],
 ['const stale=()=>exec?.signal?.aborted','const stale=()=>shutdown.signal.aborted||exec?.signal?.aborted'],
 ['if(t.fileLease?.token===lease.token)','if(!shutdown.signal.aborted&&t.fileLease?.token===lease.token)'],
 ['journal?.ready();','if(handoff&&shutdown.signal.aborted)throw Error("Stale host");journal?.ready();'],
 ['journal.finish()','if(handoff&&shutdown.signal.aborted)throw Error("Host stopped during write");journal.finish()'])
 patch('workspace-scheduler',
 ['import { sleepIdle,',`import { yielding } from './todo45-turns.mjs'
import { sleepIdle,`],
 ['const live = data.tasks.filter((task) => LIVE.has(task.status) || holdsSlot(task));',`const occupants=data.tasks.filter(t=>LIVE.has(t.status)||holdsSlot(t))
        const live = occupants.filter(t=>!yielding(t));`],
 ['live.some((peer) => conflicts(peer, task))','occupants.some(peer=>yielding(peer)&&conflicts(peer,task)) || live.some((peer) => conflicts(peer, task))'])
 patch('todo-board',
 ['wait:t.approvalId?',`fileWaits:t.fileWaits?.map(w=>({...w})),wait:t.fileWaits?.length?'file':t.approvalId?`],
 ['if(t.resourceLease||t.pendingWrite||t.granted)b.resources.push({task:t.id,','if(t.resourceLease||t.pendingWrite||t.granted||t.fileWaits?.length)b.resources.push({task:t.id,queue:t.fileWaits?.map(w=>({...w})),'])

 patch('todo-board',
 ['lease:t.fileLease?.lease,expires:t.fileLease?.expires','lease:t.fileLease?.lease,token:t.fileLease?.token,expires:t.fileLease?.expires'],
 ['if(b)return structuredClone({...b,events:b.events.slice(-10)})',`if(b){
   const view=structuredClone({...b,events:b.events.slice(-10)})
   for(const r of view.resources)if(r.token&&![...locks.active.values()].some(l=>l.token===r.token&&(l.busy||l.expires>Date.now()))){
     r.grant=[];delete r.token;delete r.lease;delete r.expires
   }
   return view
 }`])
 patch('workspace-tasks',
 ['const key=canonical(cwd,path)','canonical(cwd,path)'],
 ['const selected = payload.modelSelection','if(task?.fileWaits?.some(w=>w.agent===payload.agent.session.id))return {kind:"reject"};const selected = payload.modelSelection'])
 patch('workspace-goals',
 ['t !== task && t.granted && unfinished(t) && t.writeScopes.length','t !== task && t.granted && unfinished(t) && t.writeScopes.length && !t.fileWaits?.some(w=>w.yielded)'])

}
