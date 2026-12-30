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
}
