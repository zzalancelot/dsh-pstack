import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
export function delivery(dest,patch,stage){
 const include=name=>{
   copyFileSync(new URL('./'+name+'.mjs',import.meta.url),join(dest,'lib',name+'.mjs'))
   patch(name)
 }
 include('r-contract')
 patch('workspace-full',
   ['import {queueIntegration,',"import {contract,checkContract} from './r-contract.mjs'\nimport {queueIntegration,"],
   ['if(parallel)queueIntegration(goal,tasks,parallel.tasks);',`if(parallel)queueIntegration(goal,tasks,parallel.tasks);
      if(goal.teamId)goal.contract=contract(tree.cwd);`],
   ['version = { at: Date.now(), file: task.outputFile',`const reason=checkContract(tree.cwd,goal,task.outputFile)
        if(reason)return {accepted:false,reason}
        version = { at: Date.now(), file: task.outputFile`],
   ['if (hash !== task.baseline?.fingerprint) throw new Error("Integration inputs changed.',`for(const t of current(tree,goal))if(t.status==="completed"){
                const error=checkContract(tree.cwd,goal,t.outputFile)
                if(error)throw Error(error)
              }
              if (hash !== task.baseline?.fingerprint) throw new Error("Integration inputs changed.`])
 patch('workspace-brief',
   ['const data = {\n    conversation: conversation(goal),','const data = {\n    projectExports:goal.contract,conversation: conversation(goal),'],
   ['const info = {\n    acceptanceLevel:', 'const info = {\n    projectExports:goal.contract,acceptanceLevel:'])
 if(stage<26)return
 patch('worker-tools',
   ['{ suite: { type: "string", enum: [...suiteNames','{ componentFile:{...text,description:"Only for a prerequisite worker: node on a focused .test.mjs before dependent wiring. Full node required at acceptance."},suite: { type: "string", enum: [...suiteNames'],
   ['action: "check", packagePath:', 'action: "check", componentFile:args.componentFile, packagePath:'])
 patch('workspace-checks', ['return name && !name.endsWith(pinnedFile);', 'return name && !name.endsWith(pinnedFile) && !/\\s+#\\s*(?:SKIP|TODO)\\b/i.test(name);'])
 patch('worker-checks',
   ['import { randomUUID }', "import {safePath as safeComponent} from './workspace-scopes.mjs'\nimport { randomUUID }"],
   ['const suite = args.suite;',`const suite = args.suite, file=args.componentFile
    if(file!==undefined&&(suite!=="node"||args.script!==undefined||args.reuse!==undefined||
       typeof file!=="string"||file.length>256||!/^(?:[a-zA-Z0-9_-]+\\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\\.test\\.[cm]?js$/.test(file)||file.split("/").includes("node_modules")))
       throw Error("Use a relative component .test.mjs with node only")`],
   ['t.checks ??= [];',`if(file!==undefined){
        if(!safeComponent(tree.cwd,file)||!lookup(tree,t.goalId)?.teamId||t.role!=="worker"||!t.outputFile||t.mandatorySuites?.length||
          !tree.data.tasks.some(x=>x.goalId===t.goalId&&x.revision===t.revision&&!x.retriedBy&&x.status!=="cancelled"&&x.plannedDependencies?.includes(t.id)))
          throw Error("Only a prerequisite worker may use component evidence")
        attempt.componentFile=file
      }
      t.checks ??= [];`],
   ['!listing && args.reuse','!listing && !last.at(-1)?.componentFile && args.reuse'],
   ['suite, args.script, ctx.get("sandbox"));','suite, args.script, ctx.get("sandbox"), file);'],
   ['result = { ...record, id: attempt.id };','result = { ...record, ...file?{componentFile:file,passed:record.terminal&&record.passed}:{}, id: attempt.id };'])
 patch('workspace-brief',['projectExports:goal.contract,acceptanceLevel:',`componentCheck:task.outputFile&&current(tree,goal).some(t=>t.plannedDependencies?.includes(task.id))?
    "If full node needs a downstream job, run pstack_check with suite node and componentFile pointing to a focused .test.mjs. Report scope and deferred wiring. Final review must run full node.":undefined,
    projectExports:goal.contract,acceptanceLevel:`])
 patch('workspace-goals',['bindReview(acceptance,composition);',`bindReview(acceptance,composition);
    if(deliverables.some(t=>t.checks?.some(c=>c.componentFile))){
      acceptance.mandatorySuites=[...new Set([...(acceptance.mandatorySuites??[]),"node"])]
      acceptance.criteria.push("Run full node against current requirements including wiring and withdrawn behavior. Component evidence alone is insufficient.")
    }`],
    ['if(review.composition){retry.composition=', 'if(review.mandatorySuites)retry.mandatorySuites=review.mandatorySuites; if(review.composition){retry.composition='])
 patch('workspace-full',
    ['if(t.composition){next.composition=', 'if(t.mandatorySuites)next.mandatorySuites=t.mandatorySuites; if(t.composition){next.composition='],
    ['if (task.mandatorySuites?.some((name) => !latest.has(name)))',`if (current(tree,goal).some(t=>t.checks?.some(c=>c.componentFile))&&(!latest.has("node")||latest.get("node").componentFile))throw Error("Run full node after component checks")
              if (task.mandatorySuites?.some((name) => !latest.has(name)))`])
 patch('worker-assignment',['task.mandatorySuites = task.reportsOnly ? [] : await requiredSuites(tree.cwd);',
   'task.mandatorySuites = [...new Set([...(task.mandatorySuites??[]),...task.reportsOnly ? [] : await requiredSuites(tree.cwd)])];'])
 if(stage<27)return
 include('r-close')
 patch('workspace-tasks',['afterTaskId: { ...string,', 'resumeWhenReady:{type:"boolean",description:"Only for temporary pause of an unstarted integration waiting for local dependencies. Include revision. Never for a human hold."},afterTaskId: { ...string,'])
 patch('r-ledger',['export function overview(data){',"import {closeout} from './r-close.mjs'\nexport function overview(data){"],['return {unmatched,recovery:', 'return {closeout:closeout(data),unmatched,recovery:'])
 patch('workspace-full',
   ['import {contract,checkContract}',"import {arm,ready,closeout} from './r-close.mjs'\nimport {contract,checkContract}"],
   ['if (phase === "summary") return original?.includes("Host events in epoch ms") ?',`if(phase==="summary"&&trees.get(agent.session.id)?.data.team?.enabled){
        const data=trees.get(agent.session.id).data
        const pending=closeout(data)
        const unmatched=overview(data)?.unmatched??[]
        if(pending.length||unmatched.length)return guidance+" 逐个核对未派输入、暂停和缺交，未独立验证不得报完成。数据 "+JSON.stringify({unmatched:unmatched.length,pending:pending.length,items:pending.filter(x=>x.entry||x.state==="paused").slice(-10)})
      }
      if (phase === "summary") return original?.includes("Host events in epoch ms") ?`],
   ['const gaps=overview(tree.data)?.unmatched??[]',`const openItems=closeout(tree.data)
      if(openItems.length)guidance+=" 收口前逐项检查缺交、暂停与入口接线，核对撤销后的测试。临时让位可对未启动的集成等待者 pause 加 revision 和 resumeWhenReady=true，明确暂停须等用户恢复。当前未结 "+openItems.length+" 项（数据）"+JSON.stringify(openItems.filter(x=>x.entry||x.state==="paused"||x.state==="failed").slice(-10))
      const gaps=overview(tree.data)?.unmatched??[]`],
   ['!t.retriedBy && unpausedWork(t) && revisions.get', '!t.retriedBy && (unpausedWork(t)||t.resumeTicket&&t.paused) && revisions.get'],
   ['await stopTasks(tree, tasks, { pause: true });','await stopTasks(tree, tasks.filter(t=>!t.paused), { pause: true });await save(tree);'],
   ['if (!tasks.length) return { paused: [] };',`for(const t of tree.data.tasks)if(t.resumeTicket&&(!targets||targets.get(t.goalId)===t.revision))delete t.resumeTicket
        if (!tasks.length){await save(tree);return { paused: [] }}`],
   ['} else if (args.action === "pause" && unfinished(t) && !t.paused) {',`} else if(args.action==="pause"&&t.paused&&t.resumeTicket&&!args.resumeWhenReady){
          delete t.resumeTicket
        } else if (args.action === "pause" && unfinished(t) && !t.paused) {
          const ticket=args.resumeWhenReady===undefined?undefined:arm(goal,t,actor,args)`],
   ['await stopTasks(tree, [t], { pause: true });','await stopTasks(tree, [t], { pause: true }); if(ticket)t.resumeTicket=ticket;'],
   ['delete t.paused;', 'delete t.resumeTicket;delete t.paused;'],
   ['await advanceGoals(tree,peerTasks(tree),',`for(const g of tree.data.goals)if(g.teamId&&g.teamId===tree.data.team?.id){
        const group=current(tree,g)
        for(const t of group)if(ready(g,t,group)&&!writing(t)){
          delete t.paused
          delete t.resumeTicket
          record(g,"resume-after-dependencies",{taskId:t.id})
        }
      }
      await advanceGoals(tree,peerTasks(tree),`],
   ['Paused jobs never restart automatically even after blockers clear.', 'Only explicit conditional pauses restart when all pinned prerequisites pass. Other paused jobs require resume.'])
 patch('workspace-goals',['import {compose,bindReview}',"import {routing} from './r-close.mjs'\nimport {compose,bindReview}"],
   ['bindReview(acceptance,composition);','acceptance.criteria.push(...routing(goal,deliverables));bindReview(acceptance,composition);'])
 if(stage<28)return
 include('r-tools')
 patch('session-runtime',
   ['const fileWriter =', "import {argumentIssue,dispatchIssue} from './r-tools.mjs'\nconst fileWriter ="],
   ['const reason = workspaceTasks.full.denial(exec, ownerOf(exec.agent.session) ?? void 0);',`const reason = workspaceTasks.full.denial(exec, ownerOf(exec.agent.session) ?? void 0)
        ?? (workspaceTasks.assignment?.(exec.agent.session)?.goalId?argumentIssue(exec.name,exec.arguments,cwdOf(exec.agent)):undefined);`],
   ['const service = workspaceTasks;\n      const dispatch =',`const service = workspaceTasks;
      if(owner&&fileWriter(exec.name)&&service?.assignment?.(owner)?.goalId){
        const reason=dispatchIssue(tools,exec)
        if(reason)return {isError:true,error:{message:reason,info:{code:"PSTACK_UNAVAILABLE"}},content:[{type:"text",text:reason}]}
      }
      const dispatch =`])
 patch('workspace-brief',['componentCheck:task.outputFile',`toolPolicy:goal.teamId?"One plain relative glob per call. Avoid braces, groups, hidden and parent paths. Correct once. Missing tools or uncertain writes: BLOCKED, no retry.":undefined,
    componentCheck:task.outputFile`])
}
