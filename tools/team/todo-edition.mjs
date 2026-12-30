import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
export function todoEdition(dest,patch,stage){
 const include=name=>{
   copyFileSync(new URL(name+'.mjs',import.meta.url),join(dest,'lib',name+'.mjs'))
   patch(name)
 }
 patch('workspace-full',
 ['let guidance = phase === "live"',`if(teamOn(settings.persistentTeam))return "Todo Full. Keep accepting Human inputs. For new delivery call pstack_task_parallel once with a single owner and original request. No engineering decomposition. Handle queries and controls directly. Do not write, poll or wait. Report only verified outcomes."
    let guidance = phase === "live"`],
 ['const { data, goal, tasks } = parallel ?',`if(tree.data.team?.enabled&&parallel){
        if(!request?.trim())throw Error("Original input required")
        const priority=Math.max(...parallel.tasks.map(t=>t.priority??0))
        parallel={tasks:[{id:"owner-"+tree.data.nextId,readOnly:parallel.tasks.every(t=>t.readOnly===true),prompt:request,title:request.slice(0,70),priority,
          criteria:[request.length>400?"Meet every condition of the original request and verify the integrated delivery":request]}]}
      }
      const { data, goal, tasks } = parallel ?`],
 ['if(goal.teamId)goal.contract=contract(tree.cwd);',`if(goal.teamId&&parallel){
        goal.todo=true
        tasks[0].todoOwner=true
        tasks[0].prompt=request
      }`])
 patch('workspace-tasks',['One batch in submission order.', 'For Todo Full submit one owner with the full user input.'])
 patch('workspace-brief',['projectExports:goal.contract,conversation:',`responsibility:goal.todo?"Own the complete Human request. Decide engineering approach, integrate and verify. Preserve explicit conditions.":undefined,projectExports:goal.contract,conversation:`])
 if(stage<39)return
 include('todo-locks')
 if(stage<40)return
 patch('capability-pool',
 ['if (!task.granted || task.role === "acceptance"','if((task.todoOwner||task.todoChild)&&writers.has(name)&&!task.park&&!task.paused&&!task.approvalId&&!view?.readOnly&&task.role==="worker")return true; if (!task.granted || task.role === "acceptance"'],
 ['if (!state.recoveryLoaded &&',`if((task?.todoOwner||task?.todoChild)&&task.id===state.id&&!task.parentReadOnly&&!view?.readOnly&&mode("filesystem.write")!=="disabled")touch(state,"filesystem.write")
    if (!state.recoveryLoaded &&`])
 patch('session-runtime',['tracker.finish(fileRecord, !result.isError);','tracker.finish(fileRecord, !result.isError && result.value?.written!==false);'],['if (!result.isError && fileWriter(exec.name))','if (!result.isError && result.value?.written!==false && fileWriter(exec.name))'],['next,()=>inspectTool(tools,exec))','next,()=>inspectTool(tools,exec),exec)'])
 patch('workspace-full',
 ['await withCwdLock(tree.cwd, () => registerPlan','delete task.autoFiles; await withCwdLock(tree.cwd, () => registerPlan'],
 ['if (readers.has(name) || isCheck(exec)) return;',`if((task.todoOwner||task.todoChild)&&/^(apply_patch|bash|shell|rename|delete|move|remove|exec|terminal)/i.test(name))return "Use native write/edit or isolated pstack_check"
    if (readers.has(name) || isCheck(exec)) return;`],
 ['writers.has(name) && task.granted &&','writers.has(name) && (task.granted||task.todoOwner||task.todoChild) &&'])
 patch('workspace-goals',['if (scopedConflict(task, peer))',`if(task.autoFiles&&peer.autoFiles&&!task.readFiles?.length&&!peer.readFiles?.length&&!peer.pendingWrite)continue
    if (scopedConflict(task, peer))`])
 patch('workspace-tasks',
 ['import { begin, recover }',`import { locks as fileLocks,canonical } from './todo-locks.mjs'
import { registerPlan } from './workspace-goals.mjs'
import { begin, recover, inspect } `],
 ['async withWriteLease(session, cwd, args, execute, probe) {',`async withWriteLease(session,cwd,args,execute,probe,exec){
      const job=assignment(session),tree=trees.get(job?.coordinatorSessionId)
      const t=tree?.data.tasks.find(x=>x.id===job.taskId)
      if(!t?.todoOwner&&!t?.todoChild)return service.nativeWrite(session,cwd,args,execute,probe)
      if(exec&&!['edit','write','edit_file','write_file'].includes(exec.name))throw Error('Unsupported write')
      const denied=service.writeDenial(session,cwd,args)
      if(denied)throw Error(denied)
      const path=args.file_path??args.path
      if(args.file_path&&args.path&&args.path!==args.file_path)throw Error('Ambiguous file')
      const file=relative(cwd,resolve(cwd,path)).normalize('NFC')
      const owner={agent:exec?.agent.session.id??session.id,task:t.id,coordinator:job.coordinatorSessionId,generation:t.generation??0,revision:t.revision,priority:t.priority}
      const before=inspect(cwd,file).digest
      const key=canonical(cwd,path)
      if(fileLocks.level(key))tree.budget?.end(owner.agent)
      const lease=await fileLocks.acquire(cwd,[path],owner,exec?.signal)
      let ok=false
      try{
        const stale=()=>exec?.signal?.aborted||owner.generation!==(t.generation??0)||owner.revision!==t.revision||t.paused||t.park||t.approvalId||t.sessionId!==session.id||t.report||t.stopReason||t.pauseRequested
        if(stale())throw Error('Inactive Todo')
        if(inspect(cwd,file).digest!==before)return {isError:false,value:{written:false,state:'reread'},content:[{type:'text',text:'NOT WRITTEN. Read changed file and regenerate.'}]}
        await locked(owner.coordinator,async()=>{
          if(stale()||service.writeDenial(session,cwd,args))throw Error('Stale Todo')
          if(!t.writeScopes.length||t.autoFiles&&!t.writeScopes.includes(file)){
            if(t.pendingWrite||t.replan||t.inputs?.length||t.outputFile)throw Error('Explicit grant required')
            const peers=[...trees.values()].filter(p=>p!==tree&&p.cwd===cwd).flatMap(p=>p.data.tasks)
            t.autoFiles=true
            await withCwdLock(cwd,()=>registerPlan(tree,t,{plan:t.plan||t.prompt,writeScopes:[file]},scopes,peers))
            await save(tree)
          }
          if(!t.granted||!t.writeScopes.some(p=>file===p||file.startsWith(p+'/'))||inspect(cwd,file).digest!==before)throw Error('Grant unavailable or file changed')
        })
        const result=await service.nativeWrite(session,cwd,args,execute,probe)
        ok=!result?.isError
        return result
      }finally{lease.finish(t.pendingWrite?'unknown':ok?'confirmed':'released')}
    },
    async nativeWrite(session, cwd, args, execute, probe) {`],
 ['!task?.granted || task.checkpoint || task.park || !task.writeScopes.length',`!task || (!(task.todoOwner||task.todoChild)||task.writeScopes.length)&&(!task.granted||!task.writeScopes.length) || task.checkpoint || task.park`],
 ['job.writeScopes.length && !job.writeScopes.some','!task?.autoFiles && job.writeScopes.length && !job.writeScopes.some'])
 if(stage<41)return
 include('todo-board')
 patch('workspace-tasks',['import { locks as fileLocks',`import { projectTodos, boardView } from './todo-board.mjs'
import { locks as fileLocks`],
 ['recordDeliveries(data);capture(data);','recordDeliveries(data);capture(data);projectTodos(data);'],
 ['delivery:overview(tree.data)','todo:boardView(tree.data),delivery:overview(tree.data)'])
}