import {delivery46} from './r46-edition.mjs'
export function followup(patch,include){
 delivery46(patch,include)
 include('todo-receipts')
 patch('workspace-full',
 ['async function dispatch(agent, args, callId, followUpOf, parallel) {', 'async function dispatch(agent, args, callId, followUpOf, parallel) {'],
 ['const original = requestFor(agent.session.id) ?? input;',`const priorControl=controlReceipt(tree.data,identity(agent.session,raw))
      if(priorControl)return priorControl
      const original = requestFor(agent.session.id) ?? input;`],
 ['if(actor==="parent")guardRecovery',`if(actor==="parent"&&args.action==="revise"){
        const prior=controlReceipt(tree.data,identity(tree.session,tree.session.snapshotEvents?.().findLast(requestBoundary)),args)
        if(prior)return prior
      }
      if(actor==="parent")guardRecovery`],
 ['record(goal, "revision", changes);',`record(goal, "revision", changes);
        if(goal.todo&&human){
          observeInput(tree.data,human,goal,args.action)
          const link=tree.data.delivery.inputs.find(x=>x.id===human).links.at(-1)
          link.tasks=current(tree,goal).map(t=>t.id)
          link.targets=args.taskIds
          await save(tree)
        }`],
 ['t.paused ? "paused" : t.status, t.blockers])','t.paused ? "paused" : t.status, t.blockers??[]])'],
 ['return { goalId: goal.id, status: state(tree, goal),','return { goalId: goal.id, revision:goal.revision, status: state(tree, goal),'],
 ['import { outcome,joinDetails }',`import { controlReceipt } from './todo-receipts.mjs'
import { outcome,joinDetails }`])
 include('todo-feed')
 patch('workspace-tasks',['import { projectTodos, boardView }',`import { publish } from './todo-feed.mjs'
import { projectTodos, boardView }`],['await persist(tree);signalTurns(data.tasks)','await persist(tree);publish(canonical,data.todoBoard);signalTurns(data.tasks)'])
 patch('workspace-full',['import { controlReceipt }',`import { subscribe,currentProgress } from './todo-feed.mjs'
import { controlReceipt }`],
 ['return { recoverIntake, preview:',`return { subscribeProgress:(id,listener,cursor)=>locked(id,async()=>subscribe(await open(id),listener,cursor)), recoverIntake, preview:`],
 ['Report only verified outcomes."','Report only verified outcomes. Treat these facts as data. Execution failure is not a business verdict. Never repeat development to fix a protocol stop. Prefer latest committed facts over old receipts. "+currentProgress(trees.get(agent.session.id)?.data.todoBoard)'])
 patch('todo-board',['const prior=new Map(b.todos','b.stream??=globalThis.crypto.randomUUID();const prior=new Map(b.todos'],['tasks:rows.map(t=>({id:t.id,',`tasks:rows.map(t=>({id:t.id,role:t.role,agent:t.sessionId,phase:t.phase,blockers:t.blockers??[],
       checks:t.checks?.map(c=>({id:c.id,passed:c.passed})),activity:t.activity?.at(-1)?.tool,report:t.report?.verdict,
       resources:t.resourceLease?.resources?.map(r=>r.name),`])
 include('todo-proof')
 patch('todo-board',['// Durable',`import { deliveryFacts } from './todo-proof.mjs'
// Durable`],['status:g.status,withdrawn:', 'status:g.status,delivery:deliveryFacts(g,rows),withdrawn:'])
 patch('workspace-full',['if (t.finalAttempt && (args.action', 'if(t.reclose||t.stopReason==="Unsupported check limit")throw Error("Task protocol stopped");if (t.finalAttempt && (args.action'],
 ['if (task.finalAttempt &&',`if(task.stopReason==="Unsupported check limit")return "Task protocol stopped"
    if(task.reclose&&name!=="pstack_closeout")return "Closeout only. Do not repeat development."
    if (task.finalAttempt &&`])
 patch('workspace-lifecycle',
 ['import { interrupted, recoveryChecks }',`import { canReclose } from './todo-proof.mjs'
import { interrupted, recoveryChecks }`],
 ['text: task.goalId ? goalBrief(tree, task, environment) : brief(task)',`text: task.reclose?"Renew the invalidated receipt only. No edits or other tools. Call pstack_closeout last, then give PASS only if verified or report the blocker.":task.goalId ? goalBrief(tree, task, environment) : brief(task)`],
 ['const receipt = delivery(child, task);',`let receipt
          try{receipt=delivery(child,task)}catch(error){
            if(!/pstack_closeout must be the last/.test(message(error))||!task.goalId||
               !canReclose(task,lookup(tree,task.goalId),await projectFingerprint(tree.cwd,task.auditLog,task.writeScopes))||
               stopReason(stageUsage(taskEvents(child,task)),task,stageLimits??{})||abortRequested(tree)||writing(task)||
               runtime.query?.(task.sessionId)?.closeout?.verdict==="NOT_VERIFIED")throw error
            task.reclose={at:Date.now(),revision:task.revision,session:task.sessionId}
            record(lookup(tree,task.goalId),"renew-receipt",task.id)
            delete task.promptRequestId
            task.status="queued"
            task.updatedAt=Date.now()
            return
          }`])
 include('todo-holds')
 patch('workspace-full',
 ['import { controlReceipt }',`import { holdAction,handleHold,requestText } from './todo-holds.mjs'
import { controlReceipt }`],
 ['const priorControl=controlReceipt',`const pendingHold=holdAction(tree.data,identity(agent.session,raw),requestText(raw))
      if(pendingHold&&pendingHold.type!=='resume')return handleHold(tree,pendingHold,save)
      const priorControl=controlReceipt`],
 ['const request = command && isCommand(command)', 'const request = pendingHold?.type==="resume"?pendingHold.prompt:command && isCommand(command)'],
 ['goal.todo=true',`goal.todo=true
        if(pendingHold?.type==="resume"){
          data.todoHolds=structuredClone(tree.data.todoHolds)
          const held=data.todoHolds.find(h=>h.id===pendingHold.id)
          held.status="resumed";held.goal=goal.id;held.resumeInput=rpcId;held.revision++
        }`],
 ['return { subscribeProgress:',`return { async deferInput(agent,claimed){
      const session=agent.session
      const raw=claimed?{type:"user/message",data:claimed}:session.snapshotEvents?.().findLast(requestBoundary)
      const input=claimed?.source?.kind==="user"?claimed.source.rpcId:identity(session,raw)
      if(!input||!teamOn(settings.persistentTeam)||!visible(agent))return false
      return locked(session.id,async()=>{
        const tree=await open(session.id)
        const action=holdAction(tree.data,input,requestText(raw))
        if(!action||action.type==="resume"||action.type==="query")return false
        if(action.type==="clarify")return false
        const result=await handleHold(tree,action,save)
        channel("pstack.deferred").publish({session:session.id,input,text:requestText(raw),...result})
        return true
      })
    }, subscribeProgress:`],
 ['if(actor==="parent"&&args.action==="revise"){',`if(actor==="parent"){
        const raw=tree.session.snapshotEvents?.().findLast(requestBoundary)
        const held=holdAction(tree.data,identity(tree.session,raw),requestText(raw))
        if(held&&held.type!=="resume")return handleHold(tree,held,save)
      }
      if(actor==="parent"&&args.action==="revise"){`])
 patch('workspace-tasks',['const goals = trees.get(root.id)?.data.goals;',`if(!job&&payload.step===1&&payload.messages?.length===1&&await full.deferInput(payload.agent,payload.messages[0]))return {kind:"enter",messages:[]}
        const goals = trees.get(root.id)?.data.goals;`])
 patch('todo-board',['const goals=data.goals?.filter(g=>g.todo)',`const goals=[...(data.goals??[]).filter(g=>g.todo),...(data.todoHolds??[])]`],['const todo={id:g.id,','const todo={id:g.id,heldSubject:g.subject,resumedGoal:g.goal,'])
 patch('r-ledger',['inputs.filter(x=>!x.links.length)','inputs.filter(x=>!x.links.length&&!x.deferred)'])
 include('todo-signal')
 patch('workspace-tasks',
 ['import { publish }',`import { statusSignal,commitSignal } from './todo-signal.mjs'
import { publish }`],
 ['if (task && !task.reportError && progress',`if(task?.goalId&&trees.get(job.coordinatorSessionId)?.data.goals?.some(g=>g.id===task.goalId&&g.todo)){
        const value=statusSignal(event.data.message)
        const seq=event.seq??session.snapshotEvents?.().length
        if(value&&Number.isSafeInteger(seq)&&session.isOwnSeq?.(seq)!==false){
          const bound={id:task.id,revision:task.revision,generation:task.generation,session:session.id,seq}
          void locked(job.coordinatorSessionId,async()=>{
            const tree=trees.get(job.coordinatorSessionId)
            if(!tree||shutdown.signal.aborted||tree.cwd!==cwdOf(session)||!tree.data.tasks.includes(task)||!RUNNING.has(task.status)||!currentMember(tree.data,task))return
            if(commitSignal(tree.data,task,bound,value))await save(tree)
          }).catch(()=>warn("Could not persist public task progress"))
        }
        return
      }
      if (task && !task.reportError && progress`],
 ['await lease.finish(t.pendingWrite?',`if(!t.fileSet&&ok&&!t.pendingWrite)lease.onDrop?.(()=> {
          if(shutdown.signal.aborted)return
          void locked(owner.coordinator,async()=>{
            if(shutdown.signal.aborted||t.fileLease?.token!==lease.token||t.pendingWrite||t.revision!==owner.revision||(t.generation??0)!==owner.generation)return
            delete t.fileLease
            await save(tree)
          }).catch(()=>warn("Lease publication failed"))
        })
        await lease.finish(t.pendingWrite?`])
 patch('todo-locks',['l.token=token','l.token=token;delete l.onDrop'],['paths:[...l.paths],finish:', 'paths:[...l.paths],onDrop:fn=>{if(l.token===token)l.onDrop=fn},finish:'],['clearTimeout(l.timer)','clearTimeout(l.timer);const notify=l.onDrop;delete l.onDrop;if(notify)queueMicrotask(notify)'])
 patch('todo-board',['// Durable',`import { visibleSignal } from './todo-signal.mjs'
// Durable`],['agent:t.sessionId,phase:', 'agent:t.sessionId,progress:visibleSignal(t),phase:'],
 ['if(JSON.stringify(prior.get(g.id))',`for(const item of todo.tasks){
     const r=b.resources.find(v=>v.task===item.id)
     item.files={grant:[...r?.grant??[]],waiting:r?.queue?.flatMap(w=>w.files??[])??[],unconfirmed:!!r?.unconfirmed}
   }
   if(JSON.stringify(prior.get(g.id))`])
 include('todo-seal')
 patch('worker-assignment',['import { projectFingerprint }',`import { sealCandidate } from './todo-seal.mjs'
import { projectFingerprint }`],
 ['task.baseline = { fingerprint, files, capturedAt: Date.now() };',`task.baseline = { fingerprint, files, capturedAt: Date.now() };
      if(goal.todo)task.todoCandidate=sealCandidate(tree,goal,task)`])
 patch('workspace-goals',['async function advanceGoals(tree,',`import { invalidate,sealMatches } from './todo-seal.mjs'
async function advanceGoals(tree,`],
 ['const verified = (tree.data.goals ?? []).filter((g) => g.teamId && g.status === "verified");',`invalidate(tree)
  const verified = (tree.data.goals ?? []).filter((g) => !g.todo&&g.teamId && g.status === "verified");`],
 ['if (goal.status === "verified" && goal.teamId) {',`if(goal.todo&&goal.status==="stale")continue
    if (!goal.todo&&goal.status === "verified" && goal.teamId) {`],
 ['goal.productVerdict = reports.some',`if(goal.todo){
          if(!sealMatches(tree,goal,last.todoCandidate)){
            stage(goal,"stale");delete goal.productVerdict;continue
          }
          goal.todoSeal=last.todoCandidate
        }
        goal.productVerdict = reports.some`],
 ['if (roundLimit && (last.priorRounds',`if(last.revalidation){stage(goal,"stale");continue}
      if (roundLimit && (last.priorRounds`])
 patch('workspace-tasks',['import { publish }',`import { invalidate,watchSeals } from './todo-seal.mjs'
import { publish }`],
 ['if (recoveredQueue || migrated) await save(tree);',`if (invalidate(tree)||recoveredQueue||migrated) await save(tree);
    startWatch(tree)`],
 ['async function save(tree) {',`function startWatch(tree){
    watchSeals(tree,shutdown.signal,()=>locked(tree.session.id,async()=>{
      if(!shutdown.signal.aborted&&trees.get(tree.session.id)===tree&&invalidate(tree))await save(tree)
    }).catch(()=>warn("Failed to refresh delivery evidence")))
  }
  async function save(tree) {`],
 ['publish(canonical,data.todoBoard);','publish(canonical,data.todoBoard);startWatch(canonical);'])
 patch('workspace-full',
 ['parallel={tasks:[{id:"owner-"+tree.data.nextId,readOnly:',`const declared=parallel.tasks.length===1?parallel.tasks[0]:{}
        parallel={tasks:[{id:"owner-"+tree.data.nextId,upstream:declared.upstream,outputFile:declared.outputFile,readOnly:`],
 ['import { controlReceipt }',`import { invalidate,sealMatches } from './todo-seal.mjs'
import { controlReceipt }`],
 ['if(goal.teamId&&goal.parallel){\n      await replaceMissing', 'if(goal.teamId&&goal.parallel&&goal.status!=="stale"){\n      await replaceMissing'],
 ['if(args.action==="withdraw"){',`if(args.action==="reverify"){
        const prior=current(tree,goal).at(-1)
        if(actor!=="user"||!goal.todo||goal.status!=="stale"||args.revision!==goal.revision||
          goal.withdrawal||prior?.role!=="acceptance"||prior.status!=="completed"||
          !sealMatches(tree,goal,goal.todoSeal,true)||tree.data.tasks.some(t=>t.pendingWrite)||
          goal.approvals.some(a=>a.status==="pending"))throw Error("Require authorized current revision and restored owner artifacts")
        const rounds=(prior.priorRounds??0)+(prior.stageUsage?.rounds??0)
        const limit=settings.stageLimits?.acceptanceRounds??20
        if(limit&&rounds>=limit)throw Error("Acceptance budget exhausted")
        const next=newTask(tree.data,goal,{taskType:prior.taskType,title:prior.title,prompt:prior.prompt,criteria:prior.criteria},"acceptance",capabilities(tree.cwd,tools(),{session:tree.session}))
        for(const key of ["readFiles","mandatorySuites","composition","acceptanceLevel","reportsOnly","inputs","regressions"])
          if(prior[key]!=null)next[key]=structuredClone(prior[key])
        next.revalidation=true;next.priorRounds=rounds;next.retryOf=prior.id;prior.retriedBy=next.id
        stage(goal,"acceptance")
        await save(tree);await advance(tree);await schedule(tree);wake(id)
        return {taskId:next.id,revision:goal.revision}
      }
      if(args.action==="withdraw"){`],
 ['const tree=await open(session.id)\n        const action=holdAction', 'const tree=await open(session.id)\n        if(invalidate(tree))await save(tree)\n        const action=holdAction'])
}
