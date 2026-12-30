export function delivery46(patch,include){
 stage2(patch,include)
 stage3(patch,include)
 stage4(patch,include)
 include('r46-notice')
 patch('workspace-checks',['function checkNotice(value) {',`import {diagnostic} from './r46-notice.mjs'
function checkNotice(value) {
  if(value?.suite==='node'&&value.outputHash)return diagnostic(value)`])
}
function stage2(patch,include){
 patch('workspace-full',
 ['if(tree.data.team?.enabled&&!args&&!parallel)', 'const ownerTests=parallel?.tasks?.length===1?parallel.tasks[0].testFiles:undefined; if(tree.data.team?.enabled&&!args&&!parallel)'],
 ['tasks[0].todoOwner=true',`tasks[0].todoOwner=true
        if(ownerTests?.length){
          if(!tasks[0].outputFile||ownerTests.length>15||ownerTests.some(f=>!/^([a-zA-Z0-9_-]+\\/)*[\\w-]+\\.test\\.[cm]?js$/.test(f)))throw Error("Exact test files require outputFile")
          tasks[0].ownerTests=[...new Set(ownerTests)]
        }`])
 patch('workspace-tasks',
 ['outputFile: { ...string, description: "Primary relative','testFiles:{type:"array",items:string,description:"Owner-approved exact companion test paths for outputFile only."}, outputFile: { ...string, description: "Primary relative'],
 ['t.fileSet||t.replan||t.outputFile||t.inputs?.length||','t.fileSet||t.replan||'],
 ['!t.autoFiles&&t.writeScopes.length&&!t.writeScopes.some','!t.outputFile&&!t.autoFiles&&t.writeScopes.length&&!t.writeScopes.some'],
 ['if(t.reclaim||!t.writeScopes.length||t.autoFiles&&files.some','if(t.reclaim||!t.writeScopes.length||(t.outputFile||t.autoFiles)&&files.some'],
 ['if(!t.writeScopes.length)t.autoFiles=true','if(!t.writeScopes.length&&!t.outputFile)t.autoFiles=true'],
 ['if(!t.writeScopes.length||t.autoFiles&&!t.writeScopes.includes(file)){','if(!t.writeScopes.length||(t.autoFiles||t.outputFile)&&!t.writeScopes.includes(file)){'],
 ["if(t.pendingWrite||t.replan||t.inputs?.length||t.outputFile)throw Error('Explicit grant required')","if(t.pendingWrite||t.replan)throw Error('Explicit grant required')"],
 ['t.autoFiles=true\n            await withCwdLock','if(!t.outputFile)t.autoFiles=true\n            await withCwdLock'],
 ['if(t.interruptedFiles?.includes(file)&&before', 'if((t.interruptedFiles?.includes(file)||exec&&t.outputFile)&&before'],
 ['if (target === job.auditLog) return;',`if (target === job.auditLog) return;
      if(task?.todoOwner&&task.outputFile&&target!==task.outputFile&&!task.ownerTests?.includes(target))
        return JSON.stringify({kind:"scope-request",to:"owner",task:task.id,revision:task.revision,allowed:false})`],
 ['!task?.autoFiles && job.writeScopes.length','!(task?.todoOwner&&task.outputFile)&&!task?.autoFiles && job.writeScopes.length'])
 patch('workspace-goals',['const writeScopes = scopes([...task.writeScopes, ...args.writeScopes ?? []]);',`const writeScopes = scopes([...task.writeScopes, ...args.writeScopes ?? []]);
  if(task.todoOwner&&task.outputFile&&writeScopes.some(f=>f!==task.outputFile&&!task.ownerTests?.includes(f)))throw Error("scope-request: owner authorization required")`])
 patch('worker-tools',['For an atomic set, read current files','Ordinary work: read and use native edit/write directly within the approved scope. No file commands required. Only for an optional atomic reservation, read current files'])
}
function stage3(patch,include){
 include('r46-version')
 patch('worker-checks',['import {bindComponent}',"import {stamp,archive} from './r46-version.mjs'\nimport {bindComponent}"],
 ['t.checks.push(attempt);',`if(suite==='node'&&lookup(tree,t.goalId)?.todo)attempt.version=await stamp(tree,t)
      t.checks.push(attempt);`],
 ['Object.assign(record, evidence);',`if(record.version){
          if(record.version.key!==(await stamp(tree,t)).key||t.pendingWrite||result.fingerprint!==record.version.local){
            result.passed=evidence.passed=false
            result.terminal=evidence.terminal=false
            record.stale=true
          }else if(result.passed&&result.terminal&&t.role==='worker')archive(tree,t,record)
        }
        Object.assign(record, evidence);`])
 patch('workspace-full',['import { subscribe,currentProgress }',"import {stamp} from './r46-version.mjs'\nimport { subscribe,currentProgress }"],
 ['if (args.stages) validateStages',`const node=latest.get('node')
            if(goal.todo&&node?.version&&(node.version.key!==(await stamp(tree,task)).key||node.stale))throw Error("Stale check version")
            if (args.stages) validateStages`])
}
function stage4(patch,include){
 patch('worker-tools',['enum: ["acquire-files"', 'enum: ["ready","blocked","acquire-files"'],
 ['Ordinary work: read','Report ready with revision and evidence for independent review, or blocked with evidence. Ordinary work: read'])
 patch('workspace-full',['async function worker(args, exec) {',`const preparing=new Map()
  async function worker(args, exec) {`],
 ['if(args.action==="assist"||args.action==="join")return locked',`if(args.action==="ready"||args.action==="blocked"){
      const tree=trees.get(id),t=active(tree),g=lookup(tree,t.goalId)
      if(!g.todo||!(t.todoOwner||t.todoChild)||t.role!=="worker"||g.withdrawal||g.revision!==args.revision||t.revision!==g.revision||
         t.pendingWrite||t.pauseRequested||t.approvalId||t.stopReason||t.resourceLease||t.replan||t.retiredAt||t.retriedBy||
         t.requiredMode==="standard"&&t.mode!=="standard"||typeof args.evidence!=="string"||!args.evidence.trim())throw Error("Inactive or incomplete submission")
      if(t.report){
        if(t.runtimeReady&&args.action==="ready"&&args.evidence===t.report.evidence)return {accepted:true,check:t.runtimeReady.check,reused:true}
        throw Error("Already reported")
      }
      if(preparing.has(t.sessionId))throw Error("Submission pending")
      if(args.action==="blocked")return worker({action:"report",verdict:"BLOCKED",evidence:args.evidence},exec)
      const key=t.sessionId;preparing.set(key,{})
      try{
        let c=t.checks?.at(-1)
        if(!c?.version||c.suite!=="node"||c.componentFile||c.version.key!==(await stamp(tree,t)).key){
          await worker({action:"check",suite:"node"},exec)
          c=active(trees.get(id)).checks?.at(-1)
        }
        if(!c?.terminal||!c.passed||!c.version||c.stale||c.componentFile||t.pendingWrite||c.version.key!==(await stamp(tree,t)).key)
          return {accepted:false,kind:"check-required",check:c?.id}
        return await worker({action:"report",verdict:"PASS",evidence:args.evidence,runtimeKey:c.id,proof:preparing.get(key)},exec)
      }finally{preparing.delete(key)}
    }
    if(args.action==="assist"||args.action==="join")return locked`],
 ['if (coverage?.length) task.report.coverageById',`if(args.runtimeKey){
            if(!preparing.has(task.sessionId)||args.proof!==preparing.get(task.sessionId)||task.checks?.at(-1)?.id!==args.runtimeKey||task.pendingWrite||task.stopReason||task.pauseRequested)throw Error("Stale submission")
            task.runtimeReady={check:args.runtimeKey,revision:task.revision,session:task.sessionId}
          }
          if (coverage?.length) task.report.coverageById`],
 ['if (task.finalAttempt || task.checkpoint || task.park || task.report &&',`if(task.runtimeReady){
        exec.concludeTurn?.();wake(id)
        return {accepted:true,check:task.runtimeReady.check,delivery:"awaiting-independent-review"}
      }
      if (task.finalAttempt || task.checkpoint || task.park || task.report &&`])
 patch('workspace-lifecycle',['task.diagnostics = { verdict, verificationId: proof.verificationId',`if(task.todoOwner&&proof.verificationCurrent===true&&proof.issues?.some(i=>i.id==="unfinished-plan")){
      task.ownerReview={kind:"plan-residue",check:task.checks?.at(-1)?.id,revision:task.revision}
    }
    task.diagnostics = { verdict, verificationId: proof.verificationId`],['import { canReclose }',"import {stamp} from './r46-version.mjs'\nimport { canReclose }"],
 ['if (task.goalId && (task.mode === "lite" || task.report && task.report.verdict !== "PASS")) {',`if(task.runtimeReady){
          const c=task.checks?.at(-1),r=task.runtimeReady,g=lookup(tree,task.goalId)
          if(!g.todo||g.withdrawal||g.revision!==r.revision||task.revision!==r.revision||r.session!==task.sessionId||task.role!=="worker"||
            task.report?.verdict!=="PASS"||task.pendingWrite||task.stopReason||task.pauseRequested||task.approvalId||writing(task)||
            !c?.terminal||!c.passed||c.id!==r.check||c.version?.key!==(await stamp(tree,task)).key||
            stopReason(stageUsage(taskEvents(child,task)),task,stageLimits??{})||runtime.query?.(task.sessionId)?.closeout?.verdict==="NOT_VERIFIED")throw Error("Ready requires owner review")
        }
        if (task.goalId && (task.runtimeReady || task.mode === "lite" || task.report && task.report.verdict !== "PASS")) {`])
}
// end
