import { followup } from './todo-followup.mjs'
import { harden } from './todo45-edition.mjs'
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
 ['const { data, goal, tasks } = parallel ?',`if(tree.data.team?.enabled&&!args&&!parallel)parallel={tasks:[{}]}
      if(tree.data.team?.enabled&&parallel){
        if(!parallel.tasks.length||parallel.tasks.some(t=>t.readOnly)&&!parallel.tasks.every(t=>t.readOnly))throw Error("Specify one uniform owner policy")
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
 if(stage<42)return
 include('todo-join')
 patch('worker-tools',['enum: ["post", "inbox"','enum: ["assist", "join", "post", "inbox"'],
 ['to: strings,','condition:{type:"string",enum:["all-completed","any-completed","all-settled","any-settled"]}, to: strings,'],
 ['checkpoint: save unfinished','Todo owner: assist with key and message creates one helper. join with to=[child task IDs], condition and revision parks and ends turn. Use question for Human, pstack_resource for pools. checkpoint: save unfinished'])
 patch('workspace-board',['import { postKinds }',`import { outcome } from './todo-join.mjs'
import { postKinds }`],
 ['if (wait.revision === goal.revision',`if(wait.condition){
    const result=outcome(tasks,t,wait)
    if(result==='waiting'&&goal.revision===wait.revision)return true
    t.joinResult={result,from:wait.from,revision:wait.revision}
    delete t.boardWait
    t.blockers=[]
    return false
  }
  if (wait.revision === goal.revision`])
 patch('workspace-brief',['responsibility:goal.todo?', 'joinResult:task.joinResult,responsibility:goal.todo?'])
 patch('workspace-full',['import { registerWorkerTools }',`import { outcome } from './todo-join.mjs'
import { registerWorkerTools }`],
 ['if (["post", "inbox", "wait-message"].includes(args.action))',`if(args.action==="assist"||args.action==="join")return locked(id,async()=>{
      const tree=await open(id),task=active(tree),goal=lookup(tree,task.goalId)
      if(!goal.todo||task.boardWait||task.park||task.replan||!task.todoOwner||task.todoChild||task.report||task.approvalId||task.pendingWrite||task.stopReason||task.pauseRequested||goal.withdrawal||task.revision!==goal.revision||args.revision!==goal.revision)throw Error('Inactive owner or revision')
      const rows=tree.data.tasks.filter(t=>t.todoChild===task.id&&!t.retriedBy)
      if(args.action==="join"){
        if(!Array.isArray(args.to)||!args.to.length||!args.to.every(x=>rows.some(t=>t.id===x))||task.resourceLease||task.resourcePools?.length||task.holdSlot||task.replan)throw Error('Invalid child wait or held resources')
        const wait={revision:goal.revision,from:[...new Set(args.to)],condition:args.condition}
        const result=outcome(rows,task,wait)
        if(result!=='waiting')return {result}
        if(rows.some(t=>t.boardWait?.from.includes(task.id)||t.blockers?.includes(task.id)&&!task.granted))throw Error('Circular wait')
        task.granted=false
        task.boardWait=wait
        task.blockers=wait.from
        task.park='message'
        await save(tree)
        tree.budget?.end(task.sessionId)
        exec.concludeTurn?.()
        wake(id)
        return {parked:true}
      }
      if(job.context?.policy.readOnly||job.context?.policy.noDelegation||!/^[a-z0-9_.-]{1,48}$/i.test(args.key??'')||!args.message?.trim()||args.message.length>512||task.parentReadOnly||task.taskType!=='development')throw Error('Invalid collaboration request')
      const prior=rows.find(t=>t.helpKey===args.key)
      if(prior){
        if(prior.prompt!==args.message)throw Error('Request key reused')
        return {taskId:prior.id,duplicate:true}
      }
      if(task.resourceLease)throw Error('Release resource leases before collaboration')
      if(rows.length>=7)throw Error('Helper limit')
      const child=newTask(tree.data,goal,{title:args.message.slice(0,64),prompt:args.message,criteria:[args.message],taskType:'development'},'worker',capabilities(tree.cwd,tools(),{session:tree.session}))
      Object.assign(child,{helpKey:args.key,todoChild:task.id,parallelId:'helper-'+child.id,delivery:'complete',priority:task.priority})
      enroll(tree.data,child,child.parallelId)
      if(settings.persistentTeam==='standard')requireStandard(goal,child)
      record(goal,'member-added',child.id)
      await save(tree)
      wake(id)
      return {taskId:child.id}
    })
    if (["post", "inbox", "wait-message"].includes(args.action))`])
 if(stage<43)return
 patch('workspace-full',
 ['const affected = new Set(selected);',`const affected = new Set(selected);
        if(goal.todo&&current(tree,goal).some(t=>selected.has(t.id)&&(t.todoOwner||t.todoChild)))
          for(const t of current(tree,goal))if(t.todoOwner||t.todoChild)affected.add(t.id)`],
 ['replacements.set(t.id, replacement);',`if(t.todoOwner)replacement.todoOwner=true
            if(t.todoChild)Object.assign(replacement,{todoChild:t.todoChild,helpKey:t.helpKey})
            replacements.set(t.id, replacement);`],
 ['for (const t of targets) {\n          const replacement',`for(const r of replacements.values())if(r.todoChild)r.todoChild=replacements.get(r.todoChild)?.id??r.todoChild
        for (const t of targets) {
          const replacement`],
 ['next.priority = t.priority ?? 0;',`if(t.todoOwner){
              next.todoOwner=true
              for(const c of tree.data.tasks)if(c.todoChild===t.id&&c.revision===goal.revision)c.todoChild=next.id
            }
            if(t.todoChild)Object.assign(next,{todoChild:t.todoChild,helpKey:t.helpKey})
            next.priority = t.priority ?? 0;`],
 ['const hash = await projectFingerprint(tree.cwd, task.auditLog, task.writeScopes);\n            const { latest',`if(task.todoOwner){
              const helpers=tree.data.tasks.filter(c=>c.todoChild===task.id&&c.revision===goal.revision&&!c.retriedBy)
              if(helpers.some(c=>c.status!=='completed'||c.report?.verdict!=='PASS'))throw Error('Incomplete helper delivery')
              if(helpers.length&&!task.checks?.some(c=>c.passed&&!c.componentFile&&c.todoSet===JSON.stringify(helpers.map(c=>c.id))))throw Error('Recheck integrated helpers')
            }
            const hash = await projectFingerprint(tree.cwd, task.auditLog, task.writeScopes);
            const { latest`])
 patch('worker-checks',['t.checks.push(attempt);',`if(t.todoOwner)attempt.todoSet=JSON.stringify(tree.data.tasks.filter(c=>c.todoChild===t.id&&c.revision===t.revision&&!c.retriedBy&&c.status==='completed').map(c=>c.id))
      t.checks.push(attempt);`])
 patch('workspace-goals',
 ['if (group.some((t) => t.status === "failed")) {',`if(goal.todo&&group.some(t=>t.todoOwner&&unfinished(t))&&group.some(t=>t.todoChild&&t.status==='failed')){
      stage(goal,'developing')
      continue
    }
    if (group.some((t) => t.status === "failed")) {`],
 ['if (owner.inputs) fix.inputs',`if(owner.todoOwner)fix.todoOwner=true
      if(owner.todoChild)fix.todoChild=owner.todoChild
      if (owner.inputs) fix.inputs`])
 patch('workspace-brief',['const rule = reportOnly(task) ?',`const rule = (task.todoOwner||task.todoChild)&&!policy.readOnly&&!reportOnly(task) ? "Read current files first. Native write/edit automatically requests exact files. Register explicit restrictions when required. On reread, read and regenerate. Never replay uncertain writes. Run appropriate isolated checks before reporting. No writes via checks. Release resource pools before waiting." : reportOnly(task) ?`],['joinResult:task.joinResult,',`joinResult:task.joinResult,ownerTask:task.todoChild,collaboration:task.todoOwner?"Use assist with key, message and revision when needed. Integrate and rerun checks after helpers finish. Report blockers on failure.":undefined,`])
 if(stage>=45){harden(patch,include);followup(patch,include)}
}