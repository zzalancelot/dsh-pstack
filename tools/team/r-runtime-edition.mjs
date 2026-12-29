import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
export function installRuntime(dest,patch,stage,elastic){
 const include=name=>{
   copyFileSync(new URL('./'+name+'.mjs',import.meta.url),join(dest,'lib',name+'.mjs'))
   patch(name)
 }
 const header='import { authorize, fence }'
 include('r-ledger')
 patch('workspace-tasks',
  [header,"import {identity,observe as observeInput,capture,overview} from './r-ledger.mjs'\nimport { authorize, fence }"],
  ['const migrated = await restoreBatches(tree, persist);',`if(data.team?.enabled){
      for(const e of session.snapshotEvents?.()??[])if(observeInput(data,identity(session,e)))recoveredQueue=true
      for(const g of data.goals??[])if(g.requestId&&!data.delivery?.inputs.some(x=>x.id===g.requestId&&x.links.length))
        observeInput(data,g.requestId,g,'dispatch')
    }
    const migrated = await restoreBatches(tree, persist);`],
  ['full.observeIntake(session, event);',`full.observeIntake(session, event);
    const human=identity(session,event)
    if(human&&trees.get(session.id)?.data.team?.enabled)void locked(session.id,async()=>{
      const tree=trees.get(session.id)
      if(tree&&observeInput(tree.data,human))await save(tree)
    }).catch(error=>ctx.logger?.warn?.(message(error)))`],
  ['recordDeliveries(data);','recordDeliveries(data);capture(data);'],
  ['requirements:tree.data.goals?', 'delivery:overview(tree.data),requirements:tree.data.goals?'])
 patch('workspace-full',
  ["import {queueIntegration,", "import {identity,observe as observeInput,overview} from './r-ledger.mjs'\nimport {queueIntegration,"],
  ['const rpcId = raw?.data.source?.rpcId;',`const rpcId=identity(agent.session,raw)
      if(data.team?.enabled){
        // The pinned intake only clones the workspace shell. Never attach
        // a tentative receipt to the live store if validation or save fails.
        if(data.delivery)data.delivery={inputs:data.delivery.inputs.map(item=>
          item.id===rpcId?{...item,links:[...item.links]}:item)}
        const previous=data.delivery?.inputs.at(-1)?.id
        const start=previous?events.findLastIndex(e=>identity(agent.session,e)===previous)+1:0
        for(let k=start;k<events.length;k++)observeInput(data,identity(agent.session,events[k]))
      }`],
  ['goal.requestId = rpcId;', "goal.requestId = rpcId; observeInput(data,rpcId,goal,'dispatch')"],
  ['if(args.action==="withdraw"){',`const human=actor==="parent"?identity(tree.session,tree.session.snapshotEvents?.().findLast(requestBoundary)):undefined
      if(args.action==="withdraw"){`],
  ['await revoke(tree,goal,args,save,stopTasks)',`await revoke(tree,goal,args,save,stopTasks)
        if(observeInput(tree.data,human,goal,args.action))await save(tree)`],
  ['if (args.action === "amend" || args.action === "revise" || args.action === "retry") {',`observeInput(tree.data,human,goal,args.action)
      if (args.action === "amend" || args.action === "revise" || args.action === "retry") {`],
  ['const view = clone({ team: tree.data.team, goals:', 'const view = clone({ delivery:overview(tree.data),team: tree.data.team, goals:'],
  ['if (!tree || !latest) return guidance;',`if (!tree || !latest) return guidance;
      const gaps=overview(tree.data)?.unmatched??[]
      if(gaps.length)guidance+=" 待核对输入（含可能无需派单的问询）"+gaps.length+"，最近ID "+JSON.stringify(gaps.slice(-4))`])
 if(stage>=14){
   patch('workspace-full',
     ['for(const goal of tree.data.goals)if(goal.integrations){','for(const goal of tree.data.goals)if(goal.teamId&&goal.parallel){'],
     ['record(goal,"integration-retry",{from:t.id,to:next.id})','record(goal,goal.integrations?.some(q=>q.jobs.includes(t.parallelId))?"integration-retry":"delivery-retry",{from:t.id,to:next.id})'])
   include('r-upstream')
   patch('r-integration',
     ['export async function replaceMissing(', "import {rebindWaiters} from './r-upstream.mjs'\nexport async function replaceMissing("],
     ['t.retriedBy=next.id','t.retriedBy=next.id;rebindWaiters(tree.data,goal,t,next)'],
     ['for(const q of queues(goal)){',`const recovery=[...queues(goal)]
  const covered=new Set(recovery.flatMap(q=>q.jobs))
  for(const t of group){
    if(!t.parallelId||covered.has(t.parallelId)||!t.outputFile||t.parentReadOnly||
       t.delivery!=="complete"||t.holdSlot||t.afterCheckpoint||t.checkpoint||t.paused||
       t.revision!==goal.revision||t.continueFrom||t.pool?.reads?.length||
       group.some(p=>p.afterCheckpoint===t.id||p!==t&&p.outputFile===t.outputFile))continue
    recovery.push({file:t.outputFile,jobs:[t.parallelId]})
  }
  for(const q of recovery){`])
 }
 if(stage>=15){
   include('r-composition')
   patch('workspace-goals',
     ['import {combined,intermediate}',"import {compose,bindReview} from './r-composition.mjs'\nimport {combined,intermediate}"],
     ['const integration=combined(goal,group)',`const composition=compose(tree.data,group)
    if(!composition||composition.length&&last.role==="acceptance"&&JSON.stringify(composition)!==JSON.stringify(last.composition)){
      if(goal.status!=="failed")record(goal,"composition-stale",last.id)
      delete goal.productVerdict
      stage(goal,"failed")
      continue
    }
    const integration=combined(goal,group)`],
     ['if (goal.requestedLevel || goal.acceptanceLevel === "L0") {','if(composition.length)goal.acceptanceLevel="L2";else if (goal.requestedLevel || goal.acceptanceLevel === "L0") {'],
     ['acceptance.priorRounds = group.filter','bindReview(acceptance,composition);acceptance.priorRounds = group.filter'],
     ['retry.readFiles = review.readFiles;',`retry.readFiles = review.readFiles;
        if(review.composition){retry.composition=review.composition;retry.mandatorySuites=review.mandatorySuites}`])
   patch('workspace-full',['next.readFiles = t.readFiles;',`next.readFiles = t.readFiles;
            if(t.composition){next.composition=t.composition;next.mandatorySuites=t.mandatorySuites;next.inputs=clone(t.inputs)}`])
   patch('workspace-brief',['const assignments = rows(payload.currentAssignments);',`if(task.composition)data.upstreamToRecheck=task.composition
    if(payload.integration)data.integration=payload.integration
    const assignments = rows(payload.currentAssignments);`])
 }
 if(stage>=16&&elastic){
     include('r-feedback')
     patch('workspace-scheduler',
       ['// Generated from src/host by npm run build.',"import {windowLimit,deferClaim} from './r-feedback.mjs'"],
       ['const initialSize = team?.members.length ?? 0;',`const window=elastic?windowLimit([data,...[...trees.values()].filter(p=>p!==tree).map(p=>p.data)],Math.min(concurrency,elastic.max,tree.budget?.limits.workers??Infinity)):Infinity
      const initialSize = team?.members.length ?? 0;`],
       ['const owner = chooseOwner(data, task, reserved);',`if(elastic&&deferClaim(task,live,crossTree,window,elsewhere,overlaps))continue
            const owner = chooseOwner(data, task, reserved);`])
 }
 if(stage>=17){
   include('r-restart')
   patch('r-ledger',
     ['export function identity(session,event){',"import {inputIndex} from './r-restart.mjs'\nexport function identity(session,event){"],
     ['let item=ledger.inputs.find(x=>x.id===id)','const index=inputIndex(ledger.inputs);let item=index.get(id)'],
     ['ledger.inputs.push(item)','ledger.inputs.push(item);index.set(id,item)'])
   patch('workspace-tasks',
     ['import {identity,observe as observeInput', "import {restore as restoreDelivery,inputIndex} from './r-restart.mjs'\nimport {identity,observe as observeInput"],
     ['if (data.tasks.some((task) => task.resourceLease))', 'const repairedDelivery=restoreDelivery(data);if (data.tasks.some((task) => task.resourceLease))'],
     ['let recoveredQueue = wasEnabled !== data.team?.enabled;', 'let recoveredQueue = repairedDelivery || wasEnabled !== data.team?.enabled;'],
     ['!data.delivery?.inputs.some(x=>x.id===g.requestId&&x.links.length)','!(data.delivery&&inputIndex(data.delivery.inputs).get(g.requestId)?.links.length)'])
 }
 if(stage>=19){
   patch('workspace-checks',['commandHash: digest(body),',`commandHash: digest(body),
      confinement:{callId:exec.callId,backend:process.platform==="darwin"?"seatbelt":"bwrap",
        policyHash:digest(sandbox),trialReads:!!reads,loopback,exitCode:value.exitCode,
        completed:!value.aborted&&!value.timedOut},`])
 }
 if(stage>=20){
   include('r-intake')
   patch('r-ledger',["const prefix=session.id+'/resume-intake/'",`const second=session.id+'/resume-intake-2/'
 if(source.rpcId.startsWith(second))return source.rpcId.slice(second.length)
 const prefix=session.id+'/resume-intake/'`],
     ['return {unmatched,unresolved:',`return {unmatched,recovery:inputs.filter(x=>x.recovery).map(x=>[x.id,x.recovery.state,x.recovery.attempt]),unresolved:`])
   patch('workspace-full',
     ["import {identity,observe as observeInput","import {createRecovery,guard as guardRecovery,unpack} from './r-intake.mjs'\nimport {identity,observe as observeInput"],
     ['function observeIntake(session, event) {',`const recoverIntake=createRecovery({trees,locked,stateOf,save,visible,controller,signal,warn})
  function observeIntake(session, event) {
    const managed=trees.get(session.id)?.data.team?.enabled
    if(managed&&event.type==="turn/end")void recoverIntake(session)`],
     ['if (event.type === "turn/end" && event.data?.reason?.kind === "max-tokens"','if (!managed && event.type === "turn/end" && event.data?.reason?.kind === "max-tokens"'],
     ['return { preview: isPreview','return { recoverIntake, preview: isPreview'],
     ['if (phase === "summary") return original?',`if(typeof user?.source?.rpcId==="string"&&unpack(agent.session,user.source.rpcId).attempt)
      guidance+=" 前一轮截断。只处理该条未决输入，先核对最新变更、撤销和已有派单。不得重新授权或重复执行，冲突时请求确认。"
    if (phase === "summary") return original?`],
     ['goal.requestId = rpcId;', 'guardRecovery(tree,raw);goal.requestId = rpcId;'],
     ['const tree = await open(id);\n      if (args.action === "stop-all") {',`const tree = await open(id);
      if(actor==="parent")guardRecovery(tree,tree.session.snapshotEvents().findLast(requestBoundary))
      if (args.action === "stop-all") {`])
   patch('workspace-tasks',['trees.set(id, tree);','trees.set(id, tree);if(data.team?.enabled)void full.recoverIntake(session,true);'])
 }
}
