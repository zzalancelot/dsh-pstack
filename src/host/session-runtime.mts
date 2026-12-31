import { fileWriter, shellWriter, scopeBoundary } from './write-tools.mjs'
import { createNative,installCreationGuard } from './creation.mjs'
import { createCloseout, type DeliveryIssue, type DeliveryReview } from './closeout.mjs'
import { preflightSession, workspaceOf, type Preflight, type Candidate, type Observations } from './preflight.mjs'
export { preflightSession } from './preflight.mjs'
import {createWorkUnits,executionPhase,terminal,type UnitStatus,type NativeAgent} from './work-units.mjs'
import type { Agent, Arguments, State, Window, Execution, Work, RuntimeContext, GateArgs, Updates, AuditEvent } from './runtime-services.mjs'
import type { Session } from './session-services.mjs'
import type { NativeRoute } from '../shared/models.mjs'
import type { Settings } from './settings.mjs'
import type { DelegateDispatch, DelegateExecution, DelegateArgs } from './delegation.mjs'
import type { Notice } from './model-context.mjs'
import type { registerModeTracking } from './mode-state.mjs'
import { errorMessage, isRecord } from '../shared/contracts.mjs'
type Entry = ReturnType<typeof registerModeTracking>
type Authorization = Entry & Partial<Extract<Entry, {isActive: unknown}>>
import { createNativeTrace, type NativeTrace } from './native-trace.mjs'
import { createRunLedger } from './run-ledger.mjs'
import { registerHistory } from './history.mjs'
import { preflightNotice, workerPreflightNotice, reviewNotice, closeoutNotice, retainedNotice, retainedEntry } from './model-context.mjs'
import { registerPublicTool } from './tool-surface.mjs'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { latestMode, modeIsActive } from './mode-command.mjs'
import { sessionAuthorization, currentSelection } from './model-catalog.mjs'

import { projectFingerprint, projectFingerprintSync } from './project-checks.mjs'
import { verifyProject, awaitShared, reviewerRoute } from './verification.mjs'
import { configRevision } from './settings-persistence.mjs'
import { readonlyDenial } from './research-policy.mjs'
import { isDelegationInputError, delegationErrorMessage } from './delegation-errors.mjs'
import { createFileAttribution } from './file-attribution.mjs'
import { registerTodoLifecycle } from './todo-lifecycle.mjs'

const EVENT = 'pstack/audit'
const notice = (text: string) => ({ id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice', summary: 'pstack 会话编排与验证检查' }, content: [{ type: 'text', text }] })
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
const explicitSelection = (args: Arguments) => ['provider', 'model', 'reasoning_effort'].some(key => args[key] !== undefined)
const selectionUsageError = (args: Arguments) => explicitSelection(args) && (
  !['provider', 'model'].every(key => typeof args[key] === 'string' && args[key].trim()) ||
  (args.reasoning_effort !== undefined && (typeof args.reasoning_effort !== 'string' || !args.reasoning_effort.trim()))
) ? 'pstack: 原生 subagent 要求同时提供非空 provider 和 model；reasoning_effort 也不能单独提供或为空。请用 pstack_implement 或 pstack_subagent 自动解析绑定。' : ''
const codingRoles = new Set(['feature-refactoring', 'bug-fix', 'perf-issue', 'hillclimb'])

/** Preflight waits for entry consent, then reads the host's effective policy. */
export function registerSessionRuntime(ctx: RuntimeContext, settings: Settings, entryAuthorization?: Authorization) {
  const reviewer = reviewerRoute(settings)
  const sessions = ctx.get('sessions'), tools = ctx.get('tools')
  const enabled = typeof ctx.on === 'function' && typeof tools?.register === 'function' && typeof sessions?.get === 'function'
  const cwdOf = (agent: Agent) => workspaceOf(ctx, agent.session)
  let workspaceTasks: Work | undefined
  const policy = (session: Session): Settings & {modulePaths?: string[]} => {
    const job = workspaceTasks?.assignment(session)
    if (!job) return settings
    if (!job.auditLog) throw new Error('Worker assignment is missing its audit log')
    return { ...settings, decisionLog: job.auditLog, modulePaths: job.writeScopes }
  }
  function fingerprintOf(session: Session, sync: true): string
  function fingerprintOf(session: Session, sync?: false): Promise<string>
  function fingerprintOf(session: Session, sync = false) {
    const config = policy(session)
    return (sync ? projectFingerprintSync : projectFingerprint)(workspaceOf(ctx, session), config.decisionLog, config.modulePaths)
  }
  const ledger = createRunLedger()
  let trace: NativeTrace
  if (enabled && process.env.PSTACK_TRACE_DIR) {
    try { trace = createNativeTrace(process.env.PSTACK_TRACE_DIR, settings) }
    catch { /* Diagnostics must never block plugin startup. */ }
    if (!trace) ctx.logger?.warn?.('pStack Trace unavailable. Use an absolute PSTACK_TRACE_DIR.')
  }
  const states = new Map<string, State>()
  const observedSpawns = new Map<string, Observations>()
  const preflights = new WeakMap<State, { revision: string; pending: Promise<Preflight> }>()
  const mutators = new Map<string, Set<{overlaps: boolean}>>()
  const childWindows = new Map<string, Window>()
  const fileTrackers = new WeakMap<State, ReturnType<typeof createFileAttribution>>()
  const shutdown = new AbortController(), reviews = new Set<Promise<unknown>>()
  const units=createWorkUnits(shutdown.signal)
  const active = (agent: Agent) => workspaceTasks?.assignment(agent.session)?.mode === 'lite' ? false : entryAuthorization?.isActive ? entryAuthorization.isActive(agent.session) : modeIsActive(agent.session, settings)
  const canList = (session: Session) => workspaceTasks?.assignment(session)?.mode === 'lite' ? false : entryAuthorization?.canList?.(session) ?? active({ session })
  // Full coordinators cannot use Standard tools. Keep canList independent:
  // workspaceTasks.visible uses it to resolve the pending /pstack entry.
  const standard = (agent: Agent) => canList(agent.session) && !workspaceTasks?.visible?.(agent, true)
  if (enabled) registerTodoLifecycle(ctx, session => active({ session }))
  const stateOf = (session: Session): State => {
    // The header remains fixed when DSH enters another worktree. Evidence,
    // attribution trackers and cached preflight must all follow the same root.
    const cwd = workspaceOf(ctx, session)
    const old = states.get(session.id)
    if (old?.cwd === cwd) return old
    const state: State = { cwd, taskId: randomUUID(), issues: [], actualRoutes: {}, verification: null, preflight: null,
      prepared: null, codingBinding: null, fallbackReason: '', closeout: null, startFingerprint: null, codeChanged: false, childResults: {}, exhausted: new Set(), childRuns: {}, messageRoutes: {}, requestRoutes: {}, writingRoutes: {}, writingEvidence: [], attributionGaps: [] }
    states.set(session.id, state)
    return state
  }
  // Standalone sessions own their run, never their native subagents. A Full
  // assignment is finalized by its durable Lite/Standard delivery validator.
  const ends=new WeakMap<State,string>()
  const idleAgents=new WeakMap<State,WeakRef<NativeAgent>>()
  function nativePhase(state:State,hint:string){
    const agent=idleAgents.get(state)?.deref()
    // turn/end can precede both an inbox handoff and driver shutdown.
    // On hosts without the controller, only a real idle signal and an
    // observed empty native inbox can confirm quiescence.
    if(!agent)return hint==='start'||hint==='running'?'running':'waiting'
    if(agent.status!==undefined&&agent.status!=='idle')return 'running'
    const inbox=agent.inbox
    if(!inbox||inbox.hasPending||inbox.nextTurn?.length||inbox.nextStep?.length)return 'waiting'
    return inbox.hasPending===false||Array.isArray(inbox.nextTurn)&&Array.isArray(inbox.nextStep)?'idle':'waiting'
  }
  const revisions=new WeakMap<State,number>()
  const pendingIdle=new Map<string,NodeJS.Timeout>()
  function clearIdle(id:string){
    clearTimeout(pendingIdle.get(id))
    pendingIdle.delete(id)
  }
  shutdown.signal.addEventListener('abort',()=>{
    for(const id of pendingIdle.keys())clearIdle(id)
  },{once:true})
  function independent(session:Session){
    return session.header?.origin!=='subagent'&&!workspaceTasks?.assignment(session)&&
      !workspaceTasks?.visible?.({session})&&active({session})
  }
  function announce(session:Session,state:State,status:UnitStatus){
    if(states.get(session.id)!==state||!independent(session))return
    const last=units.get(session.id)
    if(last?.taskId===state.taskId&&terminal(last.status))return
    units.publish({sessionId:session.id,taskId:state.taskId,status,
      ...(state.closeout&&terminal(status)?{verdict:state.closeout.verdict}:{})})
  }
  if(enabled){
    units.listen<Session>((name,fn)=>ctx.on(name,fn,{global:true,prepend:false}))
    units.observe((candidate,hint,agent)=>{
      const session=sessions.get(candidate.id),state=states.get(candidate.id)
      if(!state||!session||session!==candidate||!independent(session))return
      const last=units.get(session.id)
      if(last?.taskId===state.taskId&&terminal(last.status))return
      clearIdle(session.id)
      if(hint==='idle'&&agent)idleAgents.set(state,new WeakRef(agent))
      if(hint==='running'||hint==='start'||hint==='disposed')idleAgents.delete(state)
      if(hint==='error')ends.set(state,'error')
      const seq=(revisions.get(state)??0)+1
      revisions.set(state,seq)
      let attempt=0
      const fresh=()=>revisions.get(state)===seq&&!shutdown.signal.aborted&&states.get(session.id)===state&&sessions.get(session.id)===session
      function retry(){
        if(!fresh()||attempt>=3)return
        const timer=setTimeout(()=>{pendingIdle.delete(session!.id);void reconcile()},[150,1000,5000][attempt++]!)
        timer.unref?.()
        pendingIdle.set(session!.id,timer)
      }
      const reconcile=async()=>{
        if(!fresh())return
        try{
          const controller=ctx.get('sessionController')
          const phase=controller?.state?executionPhase(await controller.state({sessionId:session.id},
            AbortSignal.any([shutdown.signal,AbortSignal.timeout(5000)]))):nativePhase(state,hint)
          if(!fresh())return
          const end=ends.get(state),verdict=state.closeout?.verdict
          if(phase!=='idle'){
            announce(session,state,state.verifying?'verifying':phase)
            if(end&&phase==='running')retry()
          }
          else if(end==='aborted')announce(session,state,'cancelled')
          else if(end==='error'||hint==='disposed'&&!end)announce(session,state,'failed')
          else if(state.verifying)announce(session,state,'verifying')
          else if(end==='completed'&&verdict)announce(session,state,verdict==='NOT_VERIFIED'?'failed':'completed')
          else if(end)announce(session,state,'waiting')
        }catch{retry()}
      }
      queueMicrotask(reconcile)
    })
  }
  const fold = (session: Session, event: { type: string; data: AuditEvent }) => {
    if (event.type !== EVENT) return
    if (event.data.kind === 'task') {
      states.delete(session.id)
      Object.assign(stateOf(session), { taskId: event.data.taskId, startFingerprint: event.data.fingerprint })
      return
    }
    const state = stateOf(session), data = event.data
    if (data.taskId !== state.taskId) return
    if (data.kind === 'preflight') state.preflight = data.value
    if (data.kind === 'issue') {
      if (!state.issues.some(item => item.id === data.value.id)) state.issues.push(data.value)
      state.issues = state.issues.slice(-64)
    }
    if (data.kind === 'usage') state.actualRoutes[data.route] = (state.actualRoutes[data.route] ?? 0) + 1
    if (data.kind === 'child') state.childRuns[data.id] = data.runId
    if (data.kind === 'verification') state.verification = data.value
    if (data.kind === 'closeout') state.closeout = data.value
    if (data.kind === 'fallback') state.fallbackReason = data.reason
    if (data.kind === 'prepared') state.prepared = data.value
  }
  // Memory only, for the same reason as the panel: an unmarked custom event type
  // makes the session log unreadable to this harness.
  // Only the legacy task boundary is needed on replay. Host event data
  // cannot grant fallback consent, issue an approval or certify a review.
  function replay(session: Session, event: {type: string; data: unknown}) {
    if (event.type !== EVENT || !isRecord(event.data)) return
    const { kind, taskId, fingerprint } = event.data
    if (kind !== 'task' || typeof taskId !== 'string' || !taskId ||
        (fingerprint != null && typeof fingerprint !== 'string')) return
    if (states.get(session.id)?.taskId === taskId) return
    fold(session, {type: EVENT, data: { kind, taskId, fingerprint: fingerprint ?? null }})
  }
  const record = (session: Session, ...[kind, data]: { [K in keyof Updates]: [K, Updates[K]] }[keyof Updates]) => {
    const event = { kind, taskId: stateOf(session).taskId, ...data } as AuditEvent
    fold(session, { type: EVENT, data: event })
    if(kind==='task'){
      clearIdle(session.id)
      announce(session,stateOf(session),'created')
      units.native(session,'start')
    }
    if(kind==='closeout')announce(session,stateOf(session),'verifying')
    trace?.audit(session, event)
    if (kind === 'verification' || kind === 'closeout') ledger.outcome(session, kind, data.value)
  }
  const issue = (session: Session, kind: string, message: string, route = '', details: Partial<DeliveryIssue> = {}) => {
    const state = stateOf(session)
    const prior = state.issues.find(item => item.kind === kind && item.route === route && item.message === message && item.actor === details.actor && item.code === details.code && item.tool === details.tool)
    if (!prior) record(session, 'issue', { value: { id: randomUUID(), kind, message, route, ...details } })
  }
  const windowsOf = (owner: Session) => [...childWindows.values()].filter(window => window.owner.id === owner.id)
  const filesOf = (owner: Session, state: State) => {
    const existing = fileTrackers.get(state)
    if (existing) return existing
    const tracker = createFileAttribution(cwdOf({ session: owner }), settings.decisionLog,
      actor => state.messageRoutes[actor], proof => {
        if (states.get(owner.id) !== state) return
        trace?.fileChange(state.taskId, proof)
        state.codeChanged = true
        state.writingRoutes[proof.route] = (state.writingRoutes[proof.route] ?? 0) + 1
        state.writingEvidence.push(proof); state.writingEvidence = state.writingEvidence.slice(-256)
        const window = childWindows.get(proof.actor)
        if (window?.state === state) window.credited = true
      })
    fileTrackers.set(state, tracker)
    return tracker
  }
  // A lifecycle window is a fallback for hosts that scope child tool hooks
  // elsewhere. Its own tools are not peers, but any other mutator or child is.
  // Always fingerprint the owner's project, even if the child changes cwd.
  const finishChild = (id: string, completed = false) => {
    const window = childWindows.get(id)
    if (!window) return
    childWindows.delete(id)
    const { owner, state } = window
    if (states.get(owner.id) !== state) return // Never credit a previous task.
    let after
    try { after = fingerprintOf(owner, true) } catch { /* unobservable */ }
    if (!window.before || !after || window.before === after) return
    state.codeChanged = true
    const route = state.messageRoutes[id]
    if (completed && route && !window.overlaps && !window.failed && !window.credited && !window.targeted) {
      state.writingRoutes[route] = (state.writingRoutes[route] ?? 0) + 1
    } else if (!window.credited) state.attributionGaps.push({ childId: id, route: route ?? '' })
  }
  const inspectFresh = async (agent: Agent, selection: NativeRoute | undefined, signal: AbortSignal) => {
    const initial = stateOf(agent.session)
    const entry = await entryAuthorization?.ready(agent.session)
    const result = await preflightSession(ctx, policy(agent.session), agent, selection, signal, observedSpawns.get(agent.session.id))
    if (stateOf(agent.session) !== initial) throw new Error('The workspace or task changed during preflight. Run preflight again.')
    if (entry) {
      result.entryAuthorization = entry
      for (const message of entry.issues) issue(agent.session, 'authorization', message)
    }
    record(agent.session, 'preflight', { value: result })
    for (const [binding, row] of Object.entries(result.roles)) {
      if (!['available', 'inherit'].includes(row.status)) issue(agent.session, 'configuration', `配置角色 ${binding} 的路由 ${row.route} 在当前会话不可用。`, row.route)
    }
    return result
  }
  const inspect = async (agent: Agent, selection?: NativeRoute, signal = new AbortController().signal): Promise<Preflight> => {
    signal.throwIfAborted()
    const state = stateOf(agent.session)
    const revision = configRevision({ settings, observedSpawns: observedSpawns.get(agent.session.id), selection: currentSelection(agent, selection), authorization: sessionAuthorization(agent, selection, ctx) })
    let cached = preflights.get(state)
    const memoized = !!cached && cached.revision === revision
    if (!memoized || !cached) {
      // The memo is shared across callers, so it owns its signal: a caller that cancels only stops waiting.
      cached = { revision, pending: inspectFresh(agent, selection, new AbortController().signal) }
      preflights.set(state, cached)
    }
    try {
      const value = plain(await awaitShared(cached.pending, signal))
      return memoized ? { ...value, memoized: true } : value
    }
    catch (error) {
      if (!signal.aborted && preflights.get(state) === cached) preflights.delete(state)
      throw error
    }
  }
  const prepare = async (args: Partial<DelegateArgs>, exec: DelegateExecution) => {
    exec.signal.throwIfAborted()
    if (args.route && !args.binding) throw new Error('An explicit route requires its role or pool binding')
    if (args.fallbackReason) preflights.delete(stateOf(exec.agent.session))
    const result = await inspect(exec.agent, undefined, exec.signal)
    if (args.binding) {
      const row = args.binding.startsWith('pool:') ? result.pools[args.binding.slice(5)] : result.roles[args.binding] ?? result.extraBindings[args.binding]
      if (!row) throw new Error('Unknown configured binding')
      const defaultChoice: Candidate | null = 'candidates' in row ? row.status === 'empty' ? { route: 'inherit', status: 'inherit', invocation: {} } : row.selected : row
      const choices = 'candidates' in row && row.candidates.length ? row.candidates : defaultChoice ? [defaultChoice] : []
      const nativeChoice = choices.find(c => c.invocation && ['available','inherit'].includes(c.status))
      const chosen = args.route ? choices.find(candidate => candidate.route === args.route)
        : defaultChoice?.invocation || !nativeChoice ? defaultChoice : nativeChoice
      if (!args.route && chosen && chosen !== defaultChoice) {
        record(exec.agent.session, 'fallback', { reason: 'Native delegate selected ' + chosen.route + ' instead of ' + defaultChoice?.route })
      }
      if (args.route && !chosen) throw new Error('Requested route is not a candidate of this binding')
      if (!chosen || !['available', 'inherit'].includes(chosen.status)) issue(exec.agent.session, 'routing', `绑定 ${args.binding} 不可用；非空池失败不等于空池。`, args.binding)
      else {
        record(exec.agent.session, 'prepared', { value: { binding: args.binding, ...chosen } })
        if (codingRoles.has(args.binding)) stateOf(exec.agent.session).codingBinding = args.binding
      }
      result.resolved = chosen ?? { status: 'blocked' }
    }
    if (args.fallbackReason?.trim()) {
      record(exec.agent.session, 'fallback', { reason: args.fallbackReason.trim() })
      result.fallback = { route: result.resolved?.status === 'available' ? result.resolved.route : 'inherit', reason: args.fallbackReason.trim(), degraded: true }
    }
    return result
  }
  const closeout = createCloseout({
    settings, reviewer, stateOf, cwdOf, policy, workspaceTasks: () => workspaceTasks, fingerprintOf, windowsOf, issue, record,
  })
  const ownerOf = (session: Session) => {
    const visited = new Set()
    while (session.header?.parentSession && !visited.has(session.id)) {
      visited.add(session.id)
      const parent = sessions.get(session.header.parentSession)
      if (!parent) return null
      session = parent
    }
    return session
  }
  const codingDenial = (exec: Execution) => {
    if (!exec.agent || !fileWriter(exec.name)) return
    const root = ownerOf(exec.agent.session)
    const boundary = root && workspaceTasks?.writeDenial(root, cwdOf(exec.agent), exec.arguments, root===exec.agent.session?exec.name:undefined)
    if (boundary) {
      if (root===exec.agent.session && boundary===scopeBoundary) {
        workspaceTasks?.recordScopeRefusal?.(exec)
        return { reason: boundary, info: {code:'PSTACK_SCOPE_REQUIRED'} }
      }
      return { reason: boundary }
    }
    if (exec.agent.session.header?.origin === 'subagent' || !active(exec.agent)) return
    const state = stateOf(exec.agent.session), role = state.codingBinding ?? 'feature-refactoring'
    const expected = settings.models[role]?.split('@')[0]
    const selected = currentSelection(exec.agent), actual = selected?.provider && selected?.model ? `${selected.provider}/${selected.model}` : ''
    if (!expected || expected === 'inherit' || expected === actual || state.fallbackReason) return
    const path = exec.arguments?.file_path ?? exec.arguments?.path
    if (typeof path === 'string' && resolve(cwdOf(exec.agent), path) === resolve(cwdOf(exec.agent), policy(exec.agent.session).decisionLog)) return
    return { reason: `[PSTACK_CODING_ROUTE_REQUIRED] 编码角色 ${role} 配置为 ${expected}，当前协调 Agent 为 ${actual || '模型待确认'}，不能直接写文件。请使用 pstack_implement，binding=${role}，交给配置模型实施。路由失败时应先说明原因，再为替代委派提供 fallbackReason；不能静默改用会话模型。`,
      info: { code: 'PSTACK_CODING_ROUTE_REQUIRED' } }
  }
  // The host cancels only the main agent on Stop; native pstack subagents are
  // DSH subagents and otherwise survive a root abort. Interrupt every child
  // descendant with user authority without throwing on a missing service or a
  // per-child failure. Idempotent, so repeat interrupts are safe.
  const interruptDescendants = (session: Session) => {
    const id = session?.id
    if (!id) return
    const subagents = ctx.get('subagents')
    if (!subagents || typeof subagents.listDescendants !== 'function' || typeof subagents.interrupt !== 'function') return
    void (async () => {
      try {
        const entries = await subagents.listDescendants(id, shutdown.signal)
        if (!Array.isArray(entries)) return
        const children = new Set(entries.filter(entry => entry?.kind === 'child' && entry.id).map(entry => entry.id))
        // An unresponsive descendant must not delay the other interrupts.
        for (const child of children) {
          void Promise.resolve().then(() => subagents.interrupt(child, { kind: 'user' }))
            .catch(error => ctx.logger?.warn?.(`failed to interrupt subagent ${child}: ${errorMessage(error)}`))
        }
      } catch (error) {
        ctx.logger?.warn?.(`failed to list subagent descendants for ${id}: ${errorMessage(error)}`)
      }
    })()
  }
  if (enabled) {
    registerHistory(ctx, agent => standard(agent) && !workspaceTasks?.assignment(agent.session))
    const removeCodingGuard = tools.guard?.(codingDenial)
    ctx.effect?.(() => async () => {
      if (typeof removeCodingGuard === 'function') await removeCodingGuard()
      shutdown.abort(); await Promise.allSettled(reviews)
      await ledger.shutdown()
      if ((await trace?.close())?.includes('storage-error')) ctx.logger?.warn?.('pStack Trace write failed')
    })
    // DSH may expand a direct slash command after pre-step. Wait for the
    // committed instruction in the same step, never opt in on raw user text.
    const pendingEntry = new WeakMap<Session, { rpcId?: string }>()
    const summaryOf = (session: Session, rpcId?: string) =>
      rpcId ? workspaceTasks?.full?.summaryTaskId?.(session.id, rpcId) : undefined
    ctx.on('session/event', (session, event) => {
      trace?.host(session, event)
      if (event.type === 'step/end' || event.type === 'turn/end') pendingEntry.delete(session)
      if (event.type === 'user/message' && session.header?.origin !== 'subagent' &&
          session.isOwnSeq?.(event.seq) !== false && (typeof event.surfaceOp !== 'object' || event.surfaceOp?.op !== 'replace')) {
        const source = event.data.source
        if (source?.kind === 'user' && ledger.needsEntry(session)) pendingEntry.set(session, source)
        const pending = pendingEntry.get(session)
        if (pending && source?.kind === 'skill-invocation' && source.form === 'instructions' &&
            ['pstack', ...settings.aliases].includes(source.name) && !workspaceTasks?.assignment(session)) {
          pendingEntry.delete(session)
          record(session, 'task', { taskId: randomUUID(), fingerprint: null })
          const state = stateOf(session)
          ledger.start(session, state.cwd, state.taskId, [source], summaryOf(session, pending.rpcId))
        }
      }
      ledger.event(session, event)
      if (event.type === 'tool/result' && typeof event.surfaceOp === 'object' && event.surfaceOp?.op === 'replace') return
      replay(session, event)
      if((event.type==='turn/end'||event.type==='turn/start')&&session.isOwnSeq?.(event.seq)!==false&&!(typeof event.surfaceOp==='object'&&event.surfaceOp?.op==='replace')){
        const unitState=states.get(session.id)
        if(unitState){
          if(event.type==='turn/end')ends.set(unitState,event.data?.reason?.kind??'unknown')
          else ends.delete(unitState)
        }
        units.native(session,event.type==='turn/end'?'end':'start')
      }
      const owner = ownerOf(session)
      const pstackOwned = !!owner && active({ session: owner }) && states.has(owner.id)
      // Only pstack-owned sessions (root or worker) cascade a Stop into their
      // native subagent descendants. A non-pstack or inactive session must not
      // list or interrupt anything.
      if (event.type === 'turn/end' && event.data?.reason?.kind === 'aborted' && pstackOwned) interruptDescendants(session)
      if (!pstackOwned || (owner !== session && !stateOf(owner).childRuns[session.id])) return
      if (typeof session.isOwnSeq === 'function' && !session.isOwnSeq(event.seq)) return
      const state = stateOf(owner), tracker = filesOf(owner, state)
      const request = event.type === 'request/header' ? event.data.header?.config : event.type === 'request/context' ? event.data : null
      if (request?.provider && request?.model) state.requestRoutes[session.id] = `${request.provider}/${request.model}`
      if (event.type === 'tool/call' && (fileWriter(event.data.name) || shellWriter(event.data.name))) {
        let args = event.data.arguments ?? {}
        if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = {} } }
        const record = tracker.begin({ actor: session.id, callId: event.data.callId, name: event.data.name, args,
          actorCwd: workspaceOf(ctx, session), runId: state.childRuns[session.id] })
        const window = childWindows.get(session.id)
        if (record?.known && window) window.targeted = true
      }
      if (event.type === 'tool/result' && owner === session && !event.data.message?.isError &&
          !event.data.message?.content?.some(p => p.type === 'tool-result' && p.isError) &&
          Object.values(state.childResults).some(c => c.status === 'failed')) {
        const callId = event.data.message?.source?.callId
        const call = session.snapshotEvents?.().findLast(e => e.type === 'tool/call' && e.data.callId === callId)
        if (call && ['read','grep','glob','bash'].includes(call.data.name ?? '')) state.parentEvidence = true
      }
      if (event.type === 'tool/result') tracker.result(session.id, event.data.message?.source?.callId,
        !event.data.message?.isError && !event.data.message?.content?.some(part => part.type === 'tool-result' && part.isError))
      if (event.type === 'tool/result' && event.data.message?.content?.some(part => part.type === 'tool-result' && part.isError)) {
        const window = childWindows.get(session.id)
        if (window) window.failed = true
      }
      if (event.type === 'turn/end' && owner !== session) finishChild(session.id, event.data.reason?.kind === 'completed')
      if (event.type === 'turn/end' && owner !== session && event.data.reason?.kind === 'error') {
        const message = event.data.reason.error?.message ?? ''
        if (/cyber_policy|content.{0,20}(policy|flagged)/i.test(message)) {
          issue(owner, 'routing', `子代理 ${session.id} 被上游内容策略拒绝；该分支未完成。请公开说明原生错误，停止此分支，不自动改写重试。`)
        }
      }
      if (event.type !== 'assistant/message') return
      const source = event.data.message?.source
      if (source?.provider && source?.model) {
        const route = `${source.provider}/${source.model}`
        record(owner, 'usage', { route })
        stateOf(owner).messageRoutes[session.id] = route
        stateOf(owner).requestRoutes[session.id] = route
        tracker.flush(session.id)
        if (owner !== session) {
          const spawns = observedSpawns.get(owner.id) ?? {}
          observedSpawns.set(owner.id, spawns)
          spawns[route] ??= { firstObservedAt: new Date().toISOString(), childSessionId: session.id, runId: stateOf(owner).childRuns[session.id] }
        }
      }
    })
    ctx.on('subagent/start', info => {
      trace?.child('start', info)
      ledger.child(info, sessions)
      const parent = sessions.get(info.parentSessionId)
      const owner = parent && ownerOf(parent)
      if (owner && active({ session: owner }) && states.has(owner.id)) {
        record(owner, 'child', { id: info.id, runId: info.runId })
        if (info.local === true) stateOf(owner).childResults[info.id] = { id: info.id, status: 'running' }
        const peers = windowsOf(owner), tools = mutators.get(owner.id)
        const window: Window = { id: info.id, owner, state: stateOf(owner), cwd: cwdOf({ session: owner }), overlaps: peers.length > 0 || !!tools?.size }
        for (const peer of peers) peer.overlaps = true
        for (const marker of tools ?? []) marker.overlaps = true
        try { window.before = fingerprintOf(owner, true) } catch { /* no credit without baseline */ }
        childWindows.set(info.id, window)
        const child = sessions.get(info.id)
        for (const event of child?.snapshotEvents?.() ?? []) {
          if (child?.isOwnSeq && !child.isOwnSeq(event.seq)) continue
          const request = event.type === 'request/header' ? event.data.header?.config : event.type === 'request/context' ? event.data : null
          if (request?.provider && request?.model) window.state.requestRoutes[info.id] = `${request.provider}/${request.model}`
        }
      }
    })
    ctx.on('subagent/end', info => {
      trace?.child('end', info)
      ledger.end(info)
      const parent = sessions.get(info.parentSessionId)
      const owner = parent && ownerOf(parent)
      const state = owner && states.get(owner.id)
      if (state?.childRuns[info.id] === info.runId && info.stopReason) {
        state.childResults[info.id] = { ...state.childResults[info.id], id: info.id, stopReason: info.stopReason,
          status: info.stopReason === 'completed' && info.lastAssistantMessage?.length ? 'completed' : 'failed' }
      }
      const window = childWindows.get(info.id)
      if (window?.state.childRuns[info.id] === info.runId) finishChild(info.id)
    })
    const restore = (session: Session) => { for (const event of session.snapshotEvents?.() ?? []) if (!session.isOwnSeq || session.isOwnSeq(event.seq)) replay(session, event) }
    ctx.on('session/created', restore)
    ctx.on('session/disposed', (session: Session) => {
      const current=sessions.get(session.id)
      if(current&&current!==session)return
      clearIdle(session.id)
      const state=states.get(session.id)
      if(state)announce(session,state,'cancelled')
      if(!units.get(session.id)?.parentId)units.forget(session.id)
      else units.native(session,'disposed')
      ledger.dispose(session)
      finishChild(session.id)
      for (const window of windowsOf(session)) childWindows.delete(window.id)
      states.delete(session.id); observedSpawns.delete(session.id)
    })
    for (const session of sessions.list?.() ?? []) restore(session)
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      if (decision.kind !== 'enter' || payload.signal.aborted || payload.agent.session.header?.origin === 'subagent') return decision
      const sources = decision.messages.map(message => message.source)
      const entering = sources.some(source => source?.kind === 'skill-invocation' && ['pstack', ...settings.aliases].includes(source.name))
      const exiting = sources.some(source => source?.kind === 'skill-invocation' && source.name === 'pstack-off')
      const session = payload.agent.session
      if (exiting || (!entering && !active(payload.agent) && !workspaceTasks?.full?.preview?.(session))) return decision
      if (!entering && !sources.some(source => source?.kind === 'user')) return decision
      const intake = workspaceTasks?.full?.notice(payload.agent, decision.messages)
      let fingerprint = null
      try { if (!intake || workspaceTasks?.assignment(session)) fingerprint = await fingerprintOf(session) } catch { /* closeout reports missing coverage */ }
      record(session, 'task', { taskId: randomUUID(), fingerprint })
      const state = stateOf(session)
      // 'always' allows ordinary conversations to use pstack tools without
      // opting their messages into the ledger. Workers attach via recordWorkers.
      if (!workspaceTasks?.assignment(session) && (entering ||
          (typeof session.deriveMessages === 'function' && latestMode(session, 'pstack', settings.aliases) === 'pstack'))) {
        const users = sources.filter(source => source?.kind === 'user')
        const prior = users.length === 1 ? summaryOf(session, users[0]?.rpcId) : undefined
        ledger.start(session, state.cwd, state.taskId, sources.filter(source => source !== undefined), prior)
      }
      const messages = entering ? retainedEntry(session, decision.messages, settings.aliases) : decision.messages
      if (intake && !workspaceTasks?.assignment(session)) {
        return { ...decision, messages: [...messages, notice(intake)] }
      }
      const result = await inspect(payload.agent, payload.modelSelection, payload.signal)
      const summary = workspaceTasks?.assignment(session)?.goalId ? workerPreflightNotice(result) : preflightNotice(result, entering)
      const text = [summary, intake].filter(Boolean).join('\n')
      if (!text) return { ...decision, messages }
      return { ...decision, messages: [...messages, notice(retainedNotice(session, text, entering))] }
    })
    const fullDenial = (exec: Execution) => {
      if (!exec.agent || !workspaceTasks?.full) return
      const owner = ownerOf(exec.agent.session)
      const reason = workspaceTasks.full.denial(exec, owner ?? undefined) ??
        (owner && (fileWriter(exec.name) || shellWriter(exec.name)) && !workspaceTasks.assignment(owner)
          ? workspaceTasks.writeDenial(owner, cwdOf(exec.agent), exec.arguments, owner === exec.agent.session ? exec.name : undefined) : undefined)
      if (reason?.startsWith('[PSTACK_SCOPE_REQUIRED]')) workspaceTasks.recordScopeRefusal?.(exec)
      if (reason) return { reason, info: { code: reason.match(/^\[(PSTACK_[A-Z_]+)\]/)?.[1] ?? 'PSTACK_WORKSPACE_POLICY' } }
      return undefined
    }
    installCreationGuard(ctx)
    const removeFullGuard = tools.guard?.(fullDenial)
    ctx.effect?.(() => () => { if (typeof removeFullGuard === 'function') removeFullGuard() })
    ctx.on('tools/pre-execute', async (exec, next) => {
      if (exec.name === 'send_message' && states.get(exec.agent?.session?.id)?.exhausted.has(exec.arguments?.agent ?? ''))
        return { kind: 'deny', reason: 'Transport retry budget exhausted for this child. Report BLOCKED without retrying.' }
      const policyError = fullDenial(exec)
      if (policyError) return { kind: 'deny', ...policyError }
      const root = exec.agent && ownerOf(exec.agent.session)
      const conflict = root && workspaceTasks?.resourceDenial?.(root, exec)
      if (conflict) return { kind: 'deny', reason: '[PSTACK_RESOURCE_REQUIRED] ' + conflict, info: { code: 'PSTACK_RESOURCE_REQUIRED' } }
      const denied = codingDenial(exec)
      if (denied) return { kind: 'deny', ...denied }
      if (!exec.agent || exec.agent.session.header?.origin === 'subagent' || !active(exec.agent) || !/^(?:subagent(?:_fork)?|pstack_delegate)$/.test(exec.name)) return next()
      const args = exec.arguments ?? {}, state = stateOf(exec.agent.session)
      const usageError = selectionUsageError(args)
      if (usageError) {
        issue(exec.agent.session, 'usage', usageError)
        return { kind: 'deny', reason: usageError }
      }
      const provider = explicitSelection(args) ? args.provider : currentSelection(exec.agent)?.provider
      if (typeof provider === 'string' && settings.disabledProviders?.includes(provider.trim())) {
        const reason = `pStack 已禁用渠道 ${provider}，请更换渠道或在渠道管理中重新启用。`
        issue(exec.agent.session, 'routing', reason)
        return { kind: 'deny', reason }
      }
      if (explicitSelection(args)) {
        const authorization = sessionAuthorization(exec.agent, undefined, ctx)
        const route = `${args.provider ?? ''}/${args.model ?? ''}`
        if (!authorization.known || !authorization.routes.includes(route)) {
          const reason = `pstack: ${route} 被当前会话授权阻止。配置存在不等于可调用；禁止静默继承父模型。`
          issue(exec.agent.session, 'routing', reason, route)
          return { kind: 'deny', reason }
        }
      } else if (!state.fallbackReason) {
        const parent = currentSelection(exec.agent)
        const matchesParent = state.prepared && ['inherit', `${parent?.provider}/${parent?.model}`].includes(state.prepared.route)
        const configured = Object.values(settings.models).some(route => route !== 'inherit')
        if ((!matchesParent && configured) || state.issues.some(item => item.kind === 'routing')) {
          const reason = 'pstack: 请用 pstack_implement 或 pstack_subagent 明确角色或模型池；不能省略配置路由来隐藏降级。'
          issue(exec.agent.session, 'routing', reason)
          return { kind: 'deny', reason }
        }
      }
      return next()
    })
    // A tool exit code is not write evidence. Compare actual source bytes around
    // dispatch, and withhold attribution if another observed mutator overlaps.
    ctx.on('tools/execute', async (exec, next) => {
      const policyError = fullDenial(exec)
      if (policyError) return { isError: true, error: { message: policyError.reason, info: policyError.info }, content: [{ type: 'text', text: policyError.reason }] }
      if (!exec.agent || !(fileWriter(exec.name) || shellWriter(exec.name))) return next()
      const owner = ownerOf(exec.agent.session), state = owner && states.get(owner.id)
      const service = workspaceTasks
      const job = owner && service?.assignment(owner)
      const nativeShell = shellWriter(exec.name) && (!job || job.nativeLite)
      const dispatch = owner && (fileWriter(exec.name) || nativeShell) && service?.withWriteLease
        ? () => service.withWriteLease(owner, cwdOf(exec.agent), exec.arguments, create=>create?createNative(exec,next):next(), owner===exec.agent.session?exec.name:undefined, exec.signal)
        : next
      if (!state || !active({ session: owner }) || (owner !== exec.agent.session && !state.childRuns[exec.agent.session.id])) return dispatch()
      const key = owner.id, peers = mutators.get(key) ?? new Set(), marker = { overlaps: peers.size > 0 }
      for (const window of windowsOf(owner)) {
        if (window.id !== exec.agent.session.id) { window.overlaps = true; marker.overlaps = true }
      }
      const window = childWindows.get(exec.agent.session.id)
      for (const peer of peers) peer.overlaps = true
      if (window && marker.overlaps) window.overlaps = true
      peers.add(marker); mutators.set(key, peers)
      const route = state.messageRoutes[exec.agent.session.id]
      const tracker = filesOf(owner, state)
      const fileRecord = tracker.begin({ actor: exec.agent.session.id, callId: exec.callId, name: exec.name, args: exec.arguments,
        actorCwd: cwdOf(exec.agent), runId: state.childRuns[exec.agent.session.id] })
      if (window && fileRecord?.known) window.targeted = true
      let before
      try {
        try { before = await fingerprintOf(owner) } catch { /* unobservable */ }
        const result = await dispatch()
        tracker.finish(fileRecord, !result.isError)
        if (window && result.isError) window.failed = true
        if (before && !result.isError && states.get(key) === state) {
          try {
            const after = await fingerprintOf(owner)
            if (before !== after) {
              state.codeChanged = true
              if (route && !marker.overlaps && !fileRecord?.known) {
                state.writingRoutes[route] = (state.writingRoutes[route] ?? 0) + 1
                if (window) window.credited = true
              }
            }
          } catch { /* no attribution without a source comparison */ }
        }
        return result
      } catch (error) {
        tracker.finish(fileRecord, false)
        if (window) window.failed = true
        throw error
      } finally { peers.delete(marker); if (!peers.size) mutators.delete(key) }
    })
    ctx.on('tools/result', (exec, result) => {
      if (!exec.agent) return
      if (result.isError) trace?.toolFailure(exec.agent.session.id, exec.callId, exec.name, result.error?.info?.code)
      const owner = ownerOf(exec.agent.session)
      if (!owner || !active({ session: owner }) || !states.has(owner.id)) return
      if (owner !== exec.agent.session && !stateOf(owner).childRuns[exec.agent.session.id]) return
      if (result.isError && (fileWriter(exec.name) || shellWriter(exec.name))) {
        const window = childWindows.get(exec.agent.session.id)
        if (window) window.failed = true
      }
      // Keep enforced capability boundaries visible without turning them into
      // model-route failures. Only our structured denial for this actual preset
      // qualifies; real routing/provider failures remain sticky until fallback.
      const policy = result.isError && readonlyDenial(exec)
      if (policy && result.error?.info?.code === policy.info.code) {
        issue(owner, 'policy', policy.reason, '', { code: policy.info.code, tool: exec.name, actor: exec.agent.session.id })
        return
      }
      if (/^(?:subagent(?:_fork)?|pstack_delegate)$/.test(exec.name) && result.isError) {
        // Refusing an extra discussion seat says nothing about route permission.
        if (result.error?.info?.code === 'PSTACK_PARTICIPANT_LIMIT') return
        if (result.error?.info?.code && isDelegationInputError(result.error)) {
          issue(owner, 'usage', delegationErrorMessage(result.error), '', {
            code: result.error.info.code, tool: exec.name, actor: exec.agent.session.id,
          })
          return
        }
        const args = exec.arguments ?? {}, usageError = selectionUsageError(args)
        if (usageError) issue(owner, 'usage', usageError)
        else {
          const route = args.provider ? `${args.provider}/${args.model}` : 'inherit'
          const details = typeof result.error?.message === 'string' ? result.error.message.slice(0, 500) : ''
          issue(owner, 'routing', `委派调用失败：${route}。该调用未证明模型参与；请检查原生工具错误并报告失败与实际路由。${/cyber_policy|content.{0,20}(policy|flagged)/i.test(details) ? ' 上游内容策略拒绝了该任务；停止该分支并说明原因，不自动改写重试。' : ''}`, route)
        }
      }
      if (!result.isError && fileWriter(exec.name)) {
        stateOf(owner).codeChanged = true
      }
    })
    ctx.on('agent/turn-stopping', async ({ agent }) => {
      if (agent.session.header?.origin === 'subagent' || !active(agent) || !states.has(agent.session.id)) return
      // Dispatch is an intake receipt. Only the acceptance stage closes a Full goal.
      if (workspaceTasks?.visible?.(agent) && workspaceTasks.full?.status(agent.session.id)) return
      try {
        const state = stateOf(agent.session)
        await closeout(agent, state.closeout?.kind ?? (state.codeChanged ? 'code' : 'read-only'))
      }
      catch (error) {
        record(agent.session, 'closeout', { value: { verdict: 'NOT_VERIFIED', reviewer: reviewer || 'unavailable',
          message: `自动收尾检查无法完成：${errorMessage(error)}`, actualRoutes: stateOf(agent.session).actualRoutes } })
      }
    })
    const register = (name: string, description: string, properties: object, required: string[],
      execute: (args: GateArgs, exec: Execution) => Promise<unknown>) => registerPublicTool(tools, { name, description,
      parameters: { type: 'object', properties, required, additionalProperties: false },
      output: { schema: { type: 'object', additionalProperties: true }, render(args: GateArgs, value: Notice) {
        const view = name === 'pstack_verify' ? reviewNotice(args, value) : closeoutNotice(value)
        return [{ type: 'text', text: JSON.stringify(view) }]
      } },
      execute(args, exec) {
        if (!exec.agent || !active(exec.agent) || exec.agent.session.header?.origin === 'subagent') throw new Error('Load /pstack in this session first.')
        return execute(args, exec)
      },
    }, standard)
    if (reviewer) register('pstack_verify', 'Independent read-only review with fingerprint and evidence. Require explicit PASS.', {
      scope: { type: 'string', maxLength: 12000, description: 'Concrete intent, changed surfaces and checks the reviewer should challenge' },
    }, ['scope'], async (args, exec) => {
      if (typeof args.scope !== 'string' || args.scope.length > 12000) throw new Error('Invalid review scope')
      const state = stateOf(exec.agent.session)
      const job = workspaceTasks?.assignment?.(exec.agent.session)
      const reviewPolicy = policy(exec.agent.session)
      if (job?.role === 'acceptance' && !job.reportVersion) throw new Error('Submit an acceptance report before verification')
      if (state.verifying) throw new Error('Verification already in progress')
      let result
      state.verifying = true
      announce(exec.agent.session,state,'verifying')
      try {
        const context = await workspaceTasks?.reviewContext?.(exec.agent.session, state.writingEvidence, state.taskId)
        const strict = job?.acceptanceLevel === 'L3' || (job?.reportVersion ?? 0) > 1
        const pending = verifyProject({ ...reviewPolicy, ...(strict ? { verificationReuse: 'off' } : {}), reviewContext: context }, cwdOf(exec.agent), args.scope, AbortSignal.any([exec.signal, shutdown.signal]), { llm: ctx.get('llm') })
        reviews.add(pending)
        try { result = await pending } finally { reviews.delete(pending) }
      }
      catch (error) { result = { id: randomUUID(), reviewer, verdict: 'BLOCKED' as const, summary: errorMessage(error), findings: [] } }
      finally { state.verifying = false }
      if (stateOf(exec.agent.session) !== state) throw new Error('The workspace or task changed during verification. Run verification again.')
      const value: DeliveryReview & {revision?: unknown} = { ...result, taskId: state.taskId }
      if (job?.role === 'acceptance') {
        const current = workspaceTasks?.assignment(exec.agent.session)
        if (job.reportVersion === undefined || !current || job.taskId !== current.taskId || job.reportVersion !== current.reportVersion) throw new Error('Acceptance report changed')
        value.reportVersion = job.reportVersion
        if (value.verdict !== 'PASS') {
          if (!workspaceTasks?.full) throw new Error('Acceptance service unavailable')
          value.revision = await workspaceTasks.full.reopen(exec.agent.session, value, { taskId: job.taskId, reportVersion: job.reportVersion })
        }
      }
      record(exec.agent.session, 'verification', { value })
      return value
    })
    register('pstack_closeout', 'Reconcile todo_write first. Verify review, decision log, routes and plan. Unfinished work stays pending and yields NOT_VERIFIED.', {
      kind: { type: 'string', enum: ['code', 'read-only'] },
    }, [], async (args, exec) => {
      exec.signal.throwIfAborted()
      const receipt = await closeout(exec.agent, args.kind)
      // DSH snapshots tool values before rendering, so ownership must
      // survive JSON serialization. Unknown owners keep the full proof.
      const job = workspaceTasks?.assignment(exec.agent.session)
      if (exec.concludeTurn && job?.role === 'acceptance' && job.reportVersion && receipt.verdict !== 'NOT_VERIFIED') {
        exec.concludeTurn()
        return { ...receipt, acceptanceTask: job.taskId, reportVersion: job.reportVersion }
      }
      return job ? receipt : { ...receipt, coordinator: true }
    })
  }
  return { enabled, units, trace, inspect, prepare, closeout, canList, standard, isActive: (session: Session) => active({ session }),
    isLite: (session: Session) => !!entryAuthorization?.isLite?.(session) && !workspaceTasks?.assignment(session),
    retain: (session: Session, id: string) => entryAuthorization?.retain?.(session, id),
    release: (session: Session, id: string) => entryAuthorization?.release?.(session, id),
    assignment: (session: Session) => workspaceTasks?.assignment(session),
    recordWorkers: ledger.workers, restoreWorkers: ledger.restoreWorkers, usage: ledger.usage,
    flushRuns: ledger.flush, clearRuns: ledger.clear,
    attachWorkspaceTasks(service: Work) { workspaceTasks = service },
    transport(parent: Session, id: string, dispatch?: DelegateDispatch, route?: string) {
      const state = stateOf(parent)
      if (dispatch && state.taskId !== dispatch.taskId) return
      if (route && dispatch) {
        record(parent, 'fallback', { reason: 'TRANSPORT: ' + dispatch.route + ' → ' + route })
        state.childResults[id] = { id, status: 'running', switchedTo: route }
      } else {
        state.exhausted.add(id)
        const name = dispatch?.name ?? parent.snapshotEvents?.().findLast(e => e.type === 'subagent/catalog' && e.data.childId === id)?.data.name
        if (name) state.exhausted.add(name)
        state.childResults[id] = { ...state.childResults[id], id, status: 'failed', error: 'TRANSPORT' }
      }
    },
    taskId: (session: Session) => stateOf(session).taskId,
    execution(id: string, { forTaskSwitch = false } = {}) {
      const session = sessions?.get?.(id)
      if (!session) return null
      // The task preference survives /pstack-off. Keep checking live work even
      // when the normal model display is hidden, without reactivating pstack.
      const showModels = active({ session })
      if (!showModels && !forTaskSwitch) return null
      const state = states.get(id)
      const participants = windowsOf(session).filter(window => window.state === state).map(window => ({
        id: window.id, route: window.state.requestRoutes[window.id] ?? window.state.messageRoutes[window.id] ?? '',
        label: sessions.get(window.id)?.header?.agentPreset === 'pstack-readonly' ? '研究评审' : '执行代理',
      }))
      for (const task of workspaceTasks?.participants(id) ?? []) {
        const child = states.get(task.id)
        participants.push({ ...task, route: child?.requestRoutes[task.id] ?? child?.messageRoutes[task.id] ?? '' })
      }
      if (state?.verifying) participants.push({ id: 'independent-review', route: reviewer, label: '独立验证' })
      if (!showModels) return { coordinator: '', participants: participants.map(({ id, label }) => ({ id, label, route: '' })) }
      return { coordinator: state?.requestRoutes[id] ?? state?.messageRoutes[id] ?? '', participants }
    },
    query(id: string | null) { const state = id && states.get(id); return state ? plain({ ...state, observedSpawns: observedSpawns.get(id) ?? {}, verificationRequired: !!reviewer }) : null },
  }
}
