export function followup(patch,include){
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
 ['Report only verified outcomes."','Report only verified outcomes. Prefer these committed states over old receipts: "+currentProgress(trees.get(agent.session.id)?.data.todoBoard)'])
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
}
