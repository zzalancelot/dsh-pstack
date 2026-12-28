import { bytes,digest,gitProvider } from './team-workspace.mjs'
import { dataRequest,baseVersion,regress, type BusinessEvidence } from './team-business.mjs'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { errorMessage } from '../shared/contracts.mjs'
import { projectFingerprint } from './project-checks.mjs'
import { discoverArtifacts } from './worker-discovery.mjs'
import { inventory } from './worker-results.mjs'
import { checkStatus, artifactScript, checkScript, probeSandbox, projectScripts, runCheck } from './workspace-checks.mjs'
import type { Check, GoalTask, Task, Tree } from './workspace-domain.mjs'
import { registerPlan } from './workspace-goals.mjs'
import { allowsInventory, lookup, reportOnly } from './workspace-policy.mjs'
import type { Assignment, FullOptions, TaskExecution, WorkerInput } from './workspace-services.mjs'
import { RUNNING } from './workspace-state.mjs'

type CheckOptions = Pick<FullOptions, 'ctx' | 'tools' | 'pool' | 'assignment' | 'locked' | 'save' | 'wake' | 'scopes' | 'updateWorker'> & {
  withCwdLock: NonNullable<FullOptions['withCwdLock']>
  open(id: string): Promise<Tree>
  peerTasks(tree: Tree): Task[]
}

// One discovery cache per Full service. Never share in-flight requests across plugin instances.
export function createWorkerChecks({ ctx, tools, pool, assignment, locked, save, wake, scopes, updateWorker,
  withCwdLock, open, peerTasks }: CheckOptions) {
  const discoveries = new Map<string, ReturnType<typeof discoverArtifacts>>()
  function shellGate(task: Task, job: Assignment) {
    if (task.role === 'analyst') return 'Analysis uses inventory and scoped reads only'
    if (task.permissionMode === 'strict' && task.taskType === 'research' && (reportOnly(task) || task.reportsOnly))
      return 'Strict research: use inventory and scoped reads only'
    if (task.permissionMode === 'ask' && task.shellApproved !== true)
      return task.shellApproved === false || job.context?.policy?.noEscalation
        ? 'Shell authorization prohibited. Use scoped reads or report BLOCKED.'
        : 'Use inventory if possible. Otherwise pstack_work action=permission capability=isolatedShell with question, then stop.'
    return undefined
  }
  async function shellReady(task: Task, exec: TaskExecution) {
    const available = await probeSandbox(tools(), exec, task, ctx.get('sandbox'))
    exec.signal?.throwIfAborted()
    if (assignment(exec.agent.session)?.taskId !== task.id || !RUNNING.has(task.status) || task.park || task.paused)
      throw new Error('Stale sandbox probe')
    task.capabilities = { ...task.capabilities, isolatedShell: available, sandboxProbedAt: Date.now() }
    return available
  }

  // Keep the dispatcher's live assignment guard across awaits. Store the attempt
  // under lock, release it during execution, then match the attempt before saving.
  async function check(args: WorkerInput, exec: TaskExecution, job: Assignment, active: (tree: Tree) => GoalTask) {
    const id = job.coordinatorSessionId
    if(args.suite==='prepare'&&args.script==='node --version')delete args.script
    const suite = args.suite
    if (!suite) throw new Error('Unknown suite')
    const listing = args.suite === 'inventory'
    if (listing && [args.script, args.packagePath, args.target, args.reuse].some(v => v !== undefined))
      throw new Error('Inventory accepts no script, paths, target or reuse. Run exactly pstack_check({"suite":"inventory"}) in the assigned workspace.')
    if (args.packagePath !== undefined || args.target !== undefined) {
      if (args.suite !== 'artifact' || args.script !== undefined) throw new Error('Artifact identity checks do not accept scripts')
      args.script = artifactScript(args.packagePath, args.target)
    }
    if (listing) {
      if (!pool.canRead(exec.agent))
        throw new Error('Inventory requires filesystem.read and accepts no script. Request pstack_work(action="capabilities", capability="filesystem.read").')
      pool.noteUse(exec.agent, 'read')
      const tree = await open(id), task = active(tree)
      // Non-research workers can inspect the tree under a read grant. Never
      // register scopes or record a passing test for a directory listing.
      if (!allowsInventory(task) && !task.report && (task.taskType === 'development' || task.role === 'acceptance')) {
        const listing = await inventory(job.cwd, task, exec.signal)
        if (active(tree) !== task || !pool.canRead(exec.agent)) throw new Error('Stale inventory request')
        return { discoveryOnly: true, counts: JSON.parse(listing.output),
          next: 'Use glob/read for files. This listing is not test evidence. Use pstack_check for actual tests or runtime HTTP checks.' }
      }
    } else if(suite!=='prepare')checkScript(suite, args.script)
    const tree = await open(id)
    if (!listing) {
      const candidate = active(tree)
      const gate = shellGate(candidate, job)
      if (candidate.report) throw new Error('Already reported')
      if (gate) throw new Error(gate)
      // Probe before recording an optional check: unavailability does not
      // invalidate a completed inventory. Required suites still fail closed.
      if (['custom','inspect'].includes(suite) && allowsInventory(candidate) && !candidate.mandatorySuites?.length &&
          !candidate.checks?.some(c => c.suite === args.suite) && !await shellReady(candidate, exec)) {
        await locked(id, () => save(tree))
        throw new Error('Sandbox unavailable. Use inventory and scoped reads, or report BLOCKED for missing proof.')
      }
    }
    const owner=active(tree),contract=lookup(tree,owner.goalId)
    if(suite==='prepare'){
      const examples=contract.business?.items.filter(c=>c.self&&!c.carried&&c.author===owner.id&&c.task===owner.id)??[]
      const space=owner.space
      if(contract.deliveryPolicy?.version!==2||!examples.length||!space||!owner.granted||owner.paused||owner.approvalId||
        owner.revision!==contract.revision||args.script!==undefined)throw Error('Use prepare without script after owner registration')
      const revision=contract.revision
      const manifest=()=>examples.map(c=>{
        const file=c.file!,body=bytes(job.cwd,file)
        if(!body||!body.toString().includes('node:test')||!body.toString().includes('node:assert')||!owner.writeScopes.includes(file))
          throw Error('Write the assigned example first: '+file)
        return {file,hash:digest(body),revision,base:space.base}
      })
      const files=manifest()
      if(owner.selfTests){
        if(owner.selfTests.length!==files.length||files.some(f=>!owner.selfTests?.some(s=>s.file===f.file&&s.hash===f.hash&&s.base===f.base&&s.revision===revision)))
          throw Error('Stale baseline example')
        return {prepared:true,reused:true}
      }
      const clean=()=>!gitProvider.diff(space).some(p=>!files.some(f=>f.file===p))
      if(!clean())throw Error('Prepare examples before implementation')
      const captured=[]
      for(const file of files){
        if(active(tree)!==owner||shellGate(owner,job))throw Error('Stale authority')
        const check=randomUUID()
        const r=await runCheck(tools(),{...exec,callId:check,agent:exec.agent,signal:exec.signal},job.cwd,owner,'node',undefined,ctx.get('sandbox'),file.file)
        if(!r.terminal||r.exitCode!==1||!r.outputHash||!/^# fail [1-9]\d*$/m.test(r.output)||
          !['skipped','cancelled','todo'].every(k=>r.output.includes('# '+k+' 0')))throw Error('Expected failing named case. Confirm already satisfied behavior with Human.')
        captured.push({...file,outputHash:r.outputHash,check})
      }
      const evidence=captured
      return locked(id,async()=>{
        if(active(tree)!==owner||contract.revision!==revision||owner.paused||owner.approvalId||!owner.granted||owner.selfTests||
          !clean()||JSON.stringify(files)!==JSON.stringify(manifest()))throw Error('Stale preparation')
        owner.selfTests=evidence
        await save(tree)
        return {prepared:true,next:'Implement and run suite=node'}
      })
    }
    // Recheck the prerequisite on every attempt so a new manifest unblocks immediately.
    if (['npm','check','integration','e2e'].includes(suite) && !existsSync(resolve(job.cwd, 'package.json')))
      throw new Error('[PSTACK_NO_MANIFEST] No package.json. Use inspect or the project build script.')
    if (suite === 'check' && !(await projectScripts(job.cwd)).check)
      throw new Error('[PSTACK_NO_SCRIPT] No npm check script. Use node for node --test, npm for npm test or custom for assertions.')
    // Invalidate a previous pass before starting the same suite. Timeouts,
    // missing terminal results and host restarts must never restore old proof.
    const attempt = { id: randomUUID(), suite, at: Date.now(), passed: false, output: 'No terminal result' }
    const task = await locked(id, async () => {
      const t = active(tree)
      if (t.report) throw new Error('Already reported')
      if (listing && !allowsInventory(t))
        throw new Error('Inventory only supports read-only research without required shell checks')
      if (!t.granted && t.role !== 'acceptance') {
        if (t.plan || t.replan || t.approvalId || t.writeScopes?.length || t.dependencies?.length)
          throw new Error('Register a plan before tests')
        await withCwdLock(tree.cwd, () => registerPlan(tree, t, { plan: 'Read-only verification' }, scopes, peerTasks(tree)))
        await updateWorker(tree, t)
        if (!t.granted) {
          await save(tree)
          wake(id)
          exec.concludeTurn?.()
          throw new Error('Task parked')
        }
      }
      t.checks ??= []
      const last = t.checks.filter(c => c.suite === args.suite).slice(-2)
      if (args.suite === 'node' && last.length === 2 && last.every(c => !c.passed && /\b(?:tests 0|0 tests)\b/i.test(c.output)) &&
          last.every(c => c.fingerprint === last[0]?.fingerprint) &&
          last[0]?.fingerprint === await projectFingerprint(job.cwd, t.auditLog, t.writeScopes))
        throw new Error('[PSTACK_EMPTY_SUITE] Repeated empty node suite. Inspect project tests or change plan.')
      if (!listing && args.reuse && !t.writeScopes?.length && t.role !== 'acceptance' && !args.script && last.at(-1)?.passed &&
          last.at(-1)?.fingerprint === await projectFingerprint(job.cwd, t.auditLog, t.writeScopes))
        return { cached: JSON.parse(JSON.stringify(last.at(-1))) as Check }
      if(t.role==='acceptance'&&suite==='node')delete t.businessProof
      if(t.contractTask?.kind==='reviewer')delete t.redTest
      t.checks.push(attempt)
      await save(tree)
      return t
    })
    if ('cached' in task) return { ...task.cached, reused: true }
    // A worker may issue multiple checks in one turn. Share the in-flight
    // lookup without serializing local checks or storing promises on disk.
    const key = exec.agent.session.id
    if (!listing && !task.remoteDiscovery && !discoveries.has(key)) {
      discoveries.set(key, discoverArtifacts(tools(), exec, task, lookup(tree, task.goalId)))
    }
    const remote = listing ? undefined : task.remoteDiscovery ?? await discoveries.get(key)
    let dataProof:Task['dataProof']
    let selfTests:Task['selfTests'],localProof:Task['localProof']
    let red:Task['redTest']
    let proof:BusinessEvidence|undefined
    let result: (Check & {listing?: unknown}) | undefined, failure: unknown
    try {
      if (remote && !task.remoteDiscovery) await locked(id, async () => {
        const t = active(tree)
        if (!t.checks?.some(c => c.id === attempt.id)) throw new Error('Task plan changed during discovery')
        t.remoteDiscovery = remote
        await save(tree)
      })
      const record = listing ? await inventory(job.cwd, task, exec.signal) : await runCheck(tools(), exec, job.cwd, task, suite, args.script, ctx.get('sandbox'))
      result = { ...record, id: attempt.id }
      const goal=lookup(tree,task.goalId)
      const trusted=suite==='node'&&result.passed&&result.terminal&&dataRequest(tree,goal,task)
      if(trusted&&task.businessBase===baseVersion(tree.cwd)&&active(tree)===task&&!shellGate(task,job)){
        const r=await runCheck(tools(),{...exec,callId:randomUUID(),agent:exec.agent,signal:exec.signal},
          job.cwd,task,'node',undefined,ctx.get('sandbox'),trusted.file!)
        if(r.terminal&&r.passed&&r.fingerprint&&r.outputHash&&r.commandHash&&r.fingerprint===result.fingerprint&&
          /^# pass [1-9]\d*$/m.test(r.output)&&['fail','skipped','cancelled','todo'].every(k=>r.output.includes('# '+k+' 0')))
          dataProof={version:r.fingerprint,check:attempt.id,root:task.businessBase,hash:trusted.hash!,output:r.outputHash}
      }
      const examples=goal.business?.items.filter(c=>c.self&&!c.carried&&c.author===task.id)??[]
      if(examples.length&&task.space&&result.terminal&&(suite==='node'||(goal.deliveryPolicy?.version!==2&&suite==='custom'&&result.passed&&!task.selfTests))){
        const baseline=suite==='custom'
        if(baseline&&gitProvider.diff(task.space).some(p=>!examples.some(c=>c.file===p)))throw Error('Capture examples before implementation')
        const captured=[]
        for(const c of examples){
          const file=c.file!
          const body=bytes(job.cwd,file)
          if(!body||!body.toString().includes('node:test')||!body.toString().includes('node:assert')||
            !task.writeScopes.includes(file)||active(tree)!==task||task.paused||shellGate(task,job))throw Error('Missing authorized owner case')
          const hash=digest(body)
          if(!baseline&&!task.selfTests?.some(x=>x.hash===hash&&x.file===file))throw Error('Missing or changed baseline example. Run suite=prepare before implementation')
          const r=await runCheck(tools(),{...exec,callId:randomUUID(),agent:exec.agent,signal:exec.signal},
            job.cwd,task,'node',undefined,ctx.get('sandbox'),file)
          if(!r.terminal||r.fingerprint!==result.fingerprint||!r.outputHash||
            !/^# tests [1-9]\d*$/m.test(r.output)||!['skipped','cancelled','todo'].every(k=>r.output.includes('# '+k+' 0'))||
            (baseline?r.exitCode!==1||!/^# fail [1-9]\d*$/m.test(r.output):!r.passed||r.exitCode!==0))
            throw Error(baseline?'Expected a real failing baseline. Ask Human if already satisfied.':'Local example failed: '+c.id+' '+r.output.slice(-800))
          captured.push({file,hash,revision:goal.revision,base:task.space.base,outputHash:r.outputHash,check:attempt.id})
        }
        if(baseline)selfTests=captured
        else if(result.exitCode===0&&result.fingerprint&&(result.passed||/^(?:#|ℹ) tests 0$/m.test(result.output))){
          result.passed=true
          localProof={check:attempt.id,version:result.fingerprint,keys:examples.map(c=>c.id)}
        }
      }
      if(task.contractTask?.kind==='reviewer'&&result.passed&&result.terminal&&!listing){
        const file=task.contractTask.file
        const body=bytes(job.cwd,file)
        if(!body||!body.toString().includes('node:test')||!body.toString().includes('node:assert'))throw Error('Expected Node test assertions')
        if(active(tree)!==task||shellGate(task,job))throw Error('Stale test assignment')
        const attemptResult=await runCheck(tools(),{...exec,callId:randomUUID(),agent:exec.agent,signal:exec.signal},
          job.cwd,task,'node',undefined,ctx.get('sandbox'),file)
        if(!attemptResult.terminal||attemptResult.exitCode!==1||!/^# fail [1-9]\d*$/m.test(attemptResult.output)||
           !attemptResult.outputHash||!result.fingerprint||attemptResult.fingerprint!==result.fingerprint)
          throw Error('Expected a failing named baseline case. Ask Human if the requirement is already satisfied.')
        red={check:attempt.id,hash:digest(body),outputHash:attemptResult.outputHash,version:result.fingerprint}
      }
      if(goal.business&&task.role==='acceptance'&&suite==='node'){
        proof=await regress(tree,goal,task,attempt.id,async file=>{
          exec.signal.throwIfAborted()
          if(active(tree)!==task||shellGate(task,job)||task.paused||task.approvalId)throw Error('Stale business execution')
          return {...await runCheck(tools(),{...exec,callId:randomUUID(),agent:exec.agent,signal:exec.signal},job.cwd,task,'node',undefined,ctx.get('sandbox'),file),id:attempt.id}
        })
        // An empty auto-discovery suite alone is never a pass. A complete,
        // explicit manifest can supply its cases on a green, stable run.
        if(proof.status==='passed'&&proof.checks.length&&result.terminal&&result.exitCode===0&&
          /^(?:#|ℹ) tests 0$/m.test(result.output)&&result.fingerprint===proof.candidate)result.passed=true
      }
    } catch (error) { failure = error }
    finally { if (!listing) discoveries.delete(key) }
    return locked(id, async () => {
      const t = active(tree)
      const record = t.checks?.find(item => item.id === attempt.id)
      if (!record) throw new Error('Task plan changed during test')
      if (!listing && (result?.terminal || /no sandbox backend|sandbox.*unavailable|no supported read-only test sandbox/i.test(errorMessage(failure))))
        t.capabilities = { ...t.capabilities, isolatedShell: !!result?.terminal, sandboxProbedAt: Date.now() }
      if(dataProof)t.dataProof=dataProof
      if(selfTests&&!t.selfTests)t.selfTests=selfTests
      if(localProof)t.localProof=localProof
      if(red)t.redTest=red
      if(proof&&t.checks?.findLast(c=>c.suite==='node')===record)t.businessProof=proof
      if (failure) record.output = errorMessage(failure).slice(0, 600)
      else if (result) {
        const { listing: transient, ...evidence } = result
        Object.assign(record, evidence)
      }
      if (t.stopOnExit && result?.terminal && result.shellExitCode === t.stopOnExit && !result.passed &&
          !/cannot create temp file for here-document|sandbox-exec:|bwrap:|operation not permitted|permission denied|command not found/i.test(record.output)) {
        const evidence = 'Check ' + record.id + ' exited ' + result.exitCode + ': ' + record.output
        t.report = { version: 1, verdict: 'BLOCKED', evidence, at: Date.now() }
        t.phase = 'reported'
        await updateWorker(tree, t)
        await save(tree)
        exec.concludeTurn?.()
        wake(id)
        return { ...result, stopped: true, reason: 'Requested nonzero exit. No retry.' }
      }
      await save(tree)
      if (failure && !listing && allowsInventory(t) && pool.canRead(exec.agent) && /no sandbox backend|sandbox.*unavailable/i.test(errorMessage(failure)))
        throw new Error(errorMessage(failure) + ' Use pstack_check suite=inventory and targeted reads instead.')
      if (failure) throw failure
      const receipt = proof ? {...result,business:proof} : remote ? { ...result, remote } : result
      if(proof&&proof.status!=='passed')return {...receipt,next:'Report BLOCKED with the business evidence. Do not edit checks, repeat attempts or claim product delivery.'}
      if (!t.delivery && result?.terminal && result.fingerprint) {
        const { latest, missing } = checkStatus(t.checks, result.fingerprint)
        // Other calls from this step can still be in flight.
        const pending = missing.filter(name => latest.get(name)?.fingerprint)
        if (pending.length) {
          const hint = !result.passed && args.script
            ? ' Fix genuine failures. For expected errors assert child status and streams in memory (e.g. spawnSync). No temp files. Nonzero exit/rc markers fail checks.'
            : ''
          return { ...receipt, next: 'PASS needs fresh passing checks for: ' + pending.join(', ') + '.' + hint }
        }
      }
      if (t.delivery && result?.passed) return { ...receipt, next: t.delivery === 'hold'
        ? 'If the current stage file was saved, checkpoint now with evidence and hold=true.'
        : t.holdSlot ? 'Call pstack_work checkpoint with hold=false and evidence now. Host retains the slot.'
        : t.delivery === 'fail' ? 'Run the requested negative case with its actual exit status.'
        : 'If all assigned files and checks are complete, submit pstack_work report PASS with evidence now. No stages, duplicate checks or checkpoint.' }
      if (!result?.passed || !exec.concludeTurn || t.role !== 'acceptance' || t.acceptanceLevel !== 'L2') return receipt
      const outstanding = t.mandatorySuites?.filter(name => !t.checks?.findLast(c => c.suite === name)?.passed)
      return { ...receipt, next: outstanding?.length ? 'Check required suites: ' + outstanding.join(', ') :
        'Compare fresh evidence to criteria. If covered submit pstack_work report now. Otherwise check only missing claims. Do not register, replan or duplicate checks.' }
    })
  }

  return { shellGate, shellReady, check }
}
