import { invalidateBusiness } from './team-business.mjs'
import { reconcileOptions } from './team-speculation.mjs'
import { taskCwd, checkpointTask,recoverPublication } from './team-workspace.mjs'
import { createBudget } from './team-budget.mjs'
import { trackWait, configureTeam, teamOn, syncMembers, currentMember, recordDeliveries } from './persistent-team.mjs'
import { channel } from 'node:diagnostics_channel'
import { createNotice } from './coordinator-messages.mjs'
import { unreadNotice } from './workspace-board.mjs'
import { safePath, scopes, preemptiveFiles, mergedResourcePools } from './workspace-scopes.mjs'
import { isWorkspace, prepare, persist } from './workspace-store.mjs'
import { createWorkerAssignments } from './worker-assignment.mjs'
import { registerSessionArchives } from './session-archives.mjs'
import { activityRecorder, captureTransition } from "./parallel-work.mjs"
import { goalDelivered, isAgent, taskEvents, LIVE, RUNNING, SAFE_ID, TERMINAL, occupied, unfinished, unpausedWork } from './workspace-state.mjs'
import type { Agent, Session, SessionState, Task, Tree, Workspace } from './workspace-domain.mjs'
import type { Assignment, TaskExecution, TaskInput, WorkspaceContext, WorkspaceRuntime, WorkspaceSettings } from './workspace-services.mjs'
import { errorMessage as message, isRecord } from '../shared/contracts.mjs'

import { capabilityNeeds } from './capability-pool.mjs'
import { evidenceIndex, partialOutput } from './workspace-evidence.mjs'
import { rejectedText } from './report-coverage.mjs'
import { effectiveLimits, stageUsage, stopReason } from './stage-limits.mjs'
import { standardWorkers } from './standard-workers.mjs'
import { pruneCoordinator } from './worker-history.mjs'
import { createWorkerOptimizer } from './worker-optimizer.mjs'
import { scopeBoundary,writers } from './write-tools.mjs'
import { createdVersion,freshTarget } from './creation.mjs'
import { grant, registerPlan, changedInput, goalSessionId } from './workspace-goals.mjs'
import { fullService } from './workspace-full.mjs'
import { createTaskLifecycle } from './workspace-lifecycle.mjs'
import {createWorkUnits,executionPhase,terminal} from './work-units.mjs'
import { createTaskScheduler } from './workspace-scheduler.mjs'
import { allTasks, checkCapacity, find, manageBatch, recovered, recovery, restoreBatches, snapshot, summary } from './workspace-batches.mjs'
import { createResourceScheduler, recoverWaiter, resourceMetrics, resourceIssue, resourceLabel, resourcePools, filePool } from './workspace-resources.mjs'
import { registerPublicTool } from './tool-surface.mjs'
import { readFile } from 'node:fs/promises'
import { existsSync, readFileSync, renameSync, unlinkSync } from 'node:fs'
import { join, dirname, isAbsolute, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { intendedContent, workspaceSnapshots } from './workspace-snapshots.mjs'
import { busyMessage, FileLockManager, fileLocks } from './workspace-file-locks.mjs'

interface LoadOptions { quiet?: boolean }
interface WriteArgs { file_path?: string, path?: string, content?:unknown, cwd?:unknown }
interface CreateInput {title: string, prompt: string, writeScopes?: string[], preemptiveFiles?: string[] | undefined, resourcePools?: Task['resourcePools']}
const SWITCH_LOCK_REASON = '任务执行中，暂不能切换多会话任务模式'
const UNKNOWN_SWITCH_REASON = '执行状态暂不可确认，暂不能切换多会话任务模式'
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
const taskLabels: Record<string, string> = { queued: '排队中', starting: '启动中', cancelling: '停止中', running: '执行中', waiting: '等待输入' }

const commits = channel('pstack.persist')
function worker(cwd?: string) {
  if (!cwd || !isAbsolute(cwd)) return true
  for (let path = cwd; ; path = dirname(path)) {
    if (existsSync(join(path, '.pstack', 'task-session.json'))) return true
    if (dirname(path) === path) return false
  }
}

/** Durable, per-coordinator task trees. Scheduling and observation are demand driven. */
export function registerWorkspaceTasks(ctx: WorkspaceContext, settings: WorkspaceSettings, runtime: WorkspaceRuntime) {
  const controller = () => ctx.get('sessionController')
  const sessions = () => ctx.get('sessions')
  const tools = () => ctx.get('tools')
  const workingDirectory = () => ctx.get('workingDirectory')
  const trees = new Map<string, Tree>(), locks = new Map<string, Promise<unknown>>(), loads = new Map<string, Promise<Tree | null>>()
  // A coordinator being restored can still own a durable lease. Keep failed
  // loads here so an acquisition retries recovery instead of assuming it is free.
  const restoring = new Map<string, string>()
  const directories = new Map<string, FileLockManager>()
  function directoryLocks(cwd: string) {
    let manager = directories.get(cwd)
    if (!manager) {
      const peers = () => [...trees.values()].filter(tree => tree.cwd === cwd)
      manager = new FileLockManager(
        () => peers().flatMap(tree => tree.data.tasks),
        () => {
          if (shutdown.signal.aborted) return
          wakePeers(cwd)
          for (const tree of peers()) if (tree.waiters?.size)
            void locked(tree.session.id, () => resources.drain(tree)).catch(error => warn(message(error)))
        })
      directories.set(cwd, manager)
    }
    return manager
  }
  function syncHold(tree: Tree) {
    if (tree.data.tasks.some(unfinished)) runtime.retain?.(tree.session, 'workspace-tasks')
    else runtime.release?.(tree.session, 'workspace-tasks')
  }
  const shutdown = new AbortController()
  const units=runtime.units??createWorkUnits(shutdown.signal)
  if(runtime.enabled&&!runtime.units)units.listen<Session>((name,fn)=>ctx.on?.(name,fn,{global:true,prepend:false}))
  const budget = createBudget(settings, shutdown.signal, () => {
    for (const id of trees.keys()) wake(id, 10)
  })
  if (budget) {
    const limited = (id:string, message?:string) => {
      if (cachedAssignmentById(id) && /\b429\b|rate.limit|too many requests|overloaded|限流/i.test(message ?? '')) budget.throttle()
    }
    function cachedAssignmentById(id:string) {
      return [...trees.values()].some(tree => tree.data.tasks.some(t => t.sessionId === id && t.goalId && unfinished(t)))
    }
    ctx.on?.('agent/request-error', (p,next) => { limited(p.agent.session.id,p.failure?.message); return next() })
    ctx.on?.('agent/request-finish', (p,next) => {
      // Release before the host starts tools (possibly another Standard call).
      budget.end(p.agent.session.id,p.reason.kind!=='error'&&p.reason.kind!=='aborted')
      if (p.reason.kind === 'error') limited(p.agent.session.id,p.reason.failure.message)
      return next()
    })
  }
  const syncArchives = registerSessionArchives(ctx, shutdown.signal)
  function coordinatorMode(session: Session): boolean | 'full' {
    if (visible({ session }, true, full.preview(session))) return 'full'
    // Lite keeps the ordinary prompt filter without enabling workflow tools.
    return !!runtime?.canList?.(session) || !!runtime?.isActive?.(session) || !!runtime?.isLite?.(session)
  }
  const optimizer = createWorkerOptimizer(ctx, shutdown.signal, undefined, coordinatorMode, runtime?.trace)
  // Ordinary pauses and terminal tasks release their grants. A checkpoint
  // may retain file grants until explicitly released, resumed or cancelled,
  // which can unblock other coordinators parked on the same workspace directory.
  // These transitions are observed and persisted in several places outside
  // scheduler.refresh (closeout, batch, task-switch lock, startup failure and
  // deferred cancellation finalization), so wake peers from the one place every
  // one of them shares: save. The wake is asynchronous and coalesced per cwd and
  // only fires when a task becomes paused or terminal, so a no-op save or an
  // initial load (whose persisted set is seeded as the baseline below)
  // never re-wakes.
  const seenReleased = new WeakMap<Tree, Set<string>>()
  // One coalesced peer wake per cwd. A release persisted by any
  // coordinator must wake every coordinator sharing that cwd, because each
  // saver only observes its own persisted state; a later saver in the same
  // tick must not be dropped. Track the savers so a lone saver (whose own
  // refresh already advanced it) can still be skipped, while two or more
  // savers each wake to observe the others' released scopes.
  const pendingPeerWake = new Map<string, Set<Tree>>()
  let wakePeers: (cwd: string, except?: Tree | Set<Tree>) => void = () => {}
  const releasedIds = (tasks: Task[]) => new Set(tasks.filter(task => (task.paused && !task.granted) || TERMINAL.has(task.status)).map(task => task.id))
  function unavailableReason() {
    const currentController = controller()
    const reasons = []
    if (runtime?.enabled !== true) reasons.push('pstack runtime unavailable')
    if ((['create', 'resolveAgent', 'prompt', 'state', 'wait', 'cancel'] as const).some(name => typeof currentController?.[name] !== 'function')) {
      reasons.push('session controller unavailable')
    }
    return reasons.length ? reasons.join('; ') : null
  }
  function isEnabledNow() {
    return unavailableReason() === null
  }
  const concurrency = settings.taskConcurrency || Infinity

  const cwdOf = (session: Session) => workingDirectory()?.get?.(session) ?? session.header?.cwd
  const { assignment, cachedAssignment, ownsWorker, restrictWorker, updateWorker, prepareWorker } =
    createWorkerAssignments(ctx, { settings, runtime, cwdOf, validateSession, persist, profile: optimizer.profile, preparePrompt })

  function excluded(session: Session) {
    return session.header?.origin === 'subagent' || !!session.header?.parentSession || !!assignment(session) || worker(cwdOf(session))
  }
  function validateSession(session: Session | undefined, id: string) {
    if (!session || typeof session !== 'object' || Array.isArray(session) || session.id !== id
      || !session.header || typeof session.header !== 'object' || Array.isArray(session.header)) {
      throw Object.assign(new Error(UNKNOWN_SWITCH_REASON), { code: 'PSTACK_TASK_MODE_LOCKED' })
    }
    return session
  }
  async function resolveSession(id: string) {
    if (!SAFE_ID.test(id ?? '')) return null
    return bounded(async () => {
      const live = sessions()?.get?.(id)
      if (live != null) return validateSession(live, id)
      try {
        const result = await controller()?.resolveAgent?.(id)
        const session = result?.agent?.session
        return session == null ? null : validateSession(session, id)
      } catch (error) {
        if (isRecord(error) && error.code === 'session/not-found') return null
        throw error
      }
    })
  }
  async function load(id: string, options: LoadOptions = {}): Promise<Tree | null> {
    const existing = trees.get(id)
    if (existing) return existing
    const pending = loads.get(id)
    if (pending) return pending
    const operation = loadTree(id, options)
    loads.set(id, operation)
    try { return await operation } finally { if (loads.get(id) === operation) loads.delete(id) }
  }
  async function loadTree(id: string, options: LoadOptions = {}): Promise<Tree | null> {
    const session = await resolveSession(id)
    if (!session) return null
    if (workingDirectory()?.host?.(session)) throw new Error('Workspace tasks require a local coordinator workspace')
    const existing = trees.get(id)
    if (existing) return existing
    let cwd = cwdOf(session)
    // Current directory can differ from the immutable Session header after worktree entry.
    const directory = workingDirectory()
    if (typeof directory?.ensure === 'function') {
      cwd = await bounded(async signal => {
        const result = await controller().resolveAgent(id)
        validateSession(result?.agent?.session, id)
        if (!result.agent || !directory.ensure) throw new Error('Coordinator workspace directory is unavailable')
        return directory.ensure(result.agent, signal)
      })
    }
    if (!cwd || !isAbsolute(cwd)) throw new Error('Coordinator workspace directory is unavailable')
    const path = join(cwd, '.pstack', 'workspace-tasks', `${id}.json`)
    let data: Workspace
    try {
      const saved: unknown = JSON.parse(await readFile(path, 'utf8'))
      if (!isWorkspace(saved, id)) throw new Error('Invalid workspace task store')
      data = saved
    } catch (error) {
      if (!isRecord(error) || error.code !== 'ENOENT') throw error
      data = { version: 1, coordinatorSessionId: id, enabled: settings.defaultTaskMode === 'full', nextId: 1, nextBatchId: 1, activeBatchId: null, tasks: [], archivedBatches: [] }
    }
    if (!Number.isSafeInteger(data.nextBatchId) || data.nextBatchId < 1) data.nextBatchId = 1
    if (data.activeBatchId !== null && typeof data.activeBatchId !== 'string') data.activeBatchId = null
    // A restored worker may use a guarded tool without reacquiring first.
    if (data.tasks.some(task => task.resourceLease)) await resources.recover(cwd)
    if (data.enabled && data.tasks.some(unfinished)) runtime.restoreWorkers?.(id, cwd, data.tasks)
    const persistedReleased = releasedIds(data.tasks)
    const wasEnabled = data.team?.enabled
    configureTeam(data, settings.persistentTeam)
    if (data.team) {
      data.team.isolated = settings.teamWorkspace==='git' && data.team.enabled
      data.team.speculation=data.team.isolated?Math.min(2,settings.teamSpeculation??0):0
      if (settings.teamElastic && settings.persistentTeam === 'standard') {
        data.team.elastic = { min: settings.teamMinWorkers ?? 0, max: settings.teamMaxWorkers ?? 8, idleMs: (settings.teamIdleSeconds ?? 300) * 1000 }
        if (data.team.elastic.min && !data.team.members.length) data.team.members.push({id:'worker-1', generation:0})
      } else delete data.team.elastic
    }
    let recoveredQueue = wasEnabled !== data.team?.enabled
    for (const task of data.tasks) {
      if (recoverWaiter(task)) recoveredQueue = true
      if (task.status === 'queued' && task.shared !== true && task.prompt) {
        task.status = 'failed'
        task.error = 'Legacy queued worktree task requires an explicit shared-directory retry'
      }
    }
    const tree: Tree = { budget, data, path, cwd, session, fileLocks: directoryLocks(cwd), history: new Map(), archivedSessions: new Set() }
    for(const task of data.tasks)if(recoverPublication(tree,task))recoveredQueue=true
    seenReleased.set(tree, persistedReleased)
    const migrated = await restoreBatches(tree, persist)
    if (recoveredQueue || migrated) await save(tree)
    snapshots.committed(tree, allTasks(tree), true)
    // A quiet load (read-only batch status/close) must observe the tree without
    // waking queued workers; scheduling then happens only on a real operation.
    if (data.enabled && (data.goals?.some(g => !goalDelivered(g.status) && g.status !== 'cancelled') ||
        (!options.quiet && data.tasks.some(t => (t.status === 'queued' && t.shared) || t.resourceLease)))) wake(id)
    resources.publish(tree, data.tasks)
    trees.set(id, tree)
    units.commit(id,data.tasks,true)
    if(data.enabled&&data.tasks.some(t=>LIVE.has(t.status)))wake(id,10)
    restoring.delete(id)
    syncHold(tree)
    return tree
  }
  async function save(tree: Tree) {
    const canonical = trees.get(tree.session?.id) ?? tree
    const data = tree.data
    for (const goal of data.goals ?? []) goal.sessionId ??= goalSessionId(data, goal)
    if (data.team) for (const t of data.tasks) {
      if (t.memberId) t.permissionMode ??= settings.workerPermissions === 'ask' || settings.workerPermissions === 'strict' ? settings.workerPermissions : 'inherit'
    }
    for (const t of data.tasks) {
      try { checkpointTask(tree,t) }
      catch {
        t.error='Private checkpoint failed. Inspect the retained worktree before retrying.'
        t.status='failed'
        t.granted=false
        t.paused=false
        t.updatedAt=Date.now()
      }
      reconcileOptions(tree,t)
    }
    for(const goal of data.goals??[])invalidateBusiness(goal)
    recordDeliveries(data)
    syncMembers(data)
    for (const t of data.tasks) trackWait(data,t)
    data.tasks.forEach(captureTransition)
    const before = seenReleased.get(canonical) ?? releasedIds(data.tasks)
    await persist(tree)
    snapshots.committed(tree, data.tasks)
    units.commit(tree.session.id,data.tasks)
    if (commits.hasSubscribers) commits.publish({ at: Date.now(), data })
    resources.publish(canonical, data.tasks)
    runtime?.recordWorkers?.(data.tasks)
    syncHold(tree)
    const after = releasedIds(data.tasks)
    seenReleased.set(canonical, after)
    if ([...after].some(id => !before.has(id))) {
      syncArchives(tree.session.id)
      const savers = pendingPeerWake.get(tree.cwd) ?? new Set<Tree>()
      if (!savers.size) {
        pendingPeerWake.set(tree.cwd, savers)
        setTimeout(() => {
          pendingPeerWake.delete(tree.cwd)
          if (!shutdown.signal.aborted) wakePeers(tree.cwd, savers)
        }, 0)
      }
      savers.add(canonical)
    }
  }
  function locked<T>(id: string, action: () => Promise<T>) {
    const operation = (locks.get(id) ?? Promise.resolve()).catch(() => {}).then(action)
    locks.set(id, operation)
    void operation.finally(() => { if (locks.get(id) === operation) locks.delete(id) }).catch(() => {})
    return operation
  }
  // Serialize grant decisions across every coordinator that shares a workspace
  // directory, so two independent trees cannot grant overlapping writes at once.
  // Acquired inside each coordinator's own lock, never the reverse, so it cannot
  // deadlock.
  const cwdLocks = new Map<string, Promise<unknown>>()
  function withCwdLock<T>(cwd: string, action: () => Promise<T>) {
    const previous = cwdLocks.get(cwd) ?? Promise.resolve()
    const operation = previous.catch(() => {}).then(action)
    cwdLocks.set(cwd, operation)
    void operation.finally(() => { if (cwdLocks.get(cwd) === operation) cwdLocks.delete(cwd) }).catch(() => {})
    return operation
  }
  async function bounded<T>(action: (signal: AbortSignal) => Promise<T>, timeoutMs = 500) {
    const abort = new AbortController()
    const signal = AbortSignal.any([shutdown.signal, abort.signal])
    let timer: NodeJS.Timeout | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error('Task state query timed out')
          abort.abort(error); reject(error)
        }, timeoutMs)
      })
      const result = action(signal)
      return await Promise.race([result, timeout])
    } finally { clearTimeout(timer); abort.abort() }
  }
  function validateState(state: SessionState) {
    executionPhase(state)
    return state
  }
  const stateOf = (id: string) => bounded(async signal => {
    const current = controller()
    if (typeof current?.state !== 'function') throw new Error('Coordinator state service unavailable')
    return validateState(await current.state({ sessionId: id }, signal))
  })
  const warn = (text: string) => ctx.logger?.warn?.(text)
  const snapshots = workspaceSnapshots(runtime.snapshotRoot, withCwdLock, restorePeers, warn)
  const resources = createResourceScheduler(save, shutdown.signal, locked, trees, withCwdLock, warn)
  const deferred=new WeakSet<Task>()
  function released(tree:Tree,t:Task){
    if(deferred.delete(t)&&LIVE.has(t.status))invalidate(tree.session.id,t,nativeTasks.has(t))
  }
  const lifecycle = createTaskLifecycle({ cancelled: snapshots.cancelled, released, stageLimits: settings.stageLimits, controller, sessions, runtime, shutdown, bounded, stateOf, isEnabledNow,
    workspaceRegistry: () => ctx.get('workspaceRegistry'),
    ownsWorker, prepareWorker, locked, save, resources, trees, load, excluded, warn })
  const { abortRequested, cancelTreeOnAbort, cancelTask, observeAll, writing, pinWrite } = lifecycle
  const { schedule, refresh, wake, invalidate, protect, dueUnits, wakePeers: schedulerWakePeers } = createTaskScheduler({ concurrency, lifecycle, save, locked, trees, canRun,
    signal: shutdown.signal, warn, advance: tree => full.advance(tree), withCwdLock })
  wakePeers = schedulerWakePeers
  // The unit owns session reconciliation. Only durable transitions schedule
  // Full's graph, including jobs that never got far enough to have an Agent.
  const disposedUnits=new WeakSet<Task>()
  const offUnits=units.subscribe((next,prior)=>{
    if(!next.parentId||shutdown.signal.aborted)return
    const tree=trees.get(next.parentId)
    if(!tree)return
    const task=tree.data.tasks.find(t=>t.id===next.taskId)
    if(task&&disposedUnits.has(task)&&terminal(next.status)&&next.sessionId&&units.get(next.sessionId)===next)units.forget(next.sessionId)
    if(task?.goalId&&(prior?.resource!==next.resource||prior?.granted&&!next.granted||terminal(next.status)||next.status==='paused'||prior?.status==='paused'||
        next.execution==='parked'||next.execution==='queued'&&prior))invalidate(next.parentId)
    if(next.status==='running'||next.status==='waiting'||next.status==='verifying')protect(tree)
  })
  const nativeTasks=new WeakSet<Task>()
  const offNative=units.observe((session,hint)=>{
    if(shutdown.signal.aborted)return
    const local=sessions()?.get?.(session.id)
    if(local&&local!==session)return
    const root=trees.get(session.id)
    if(root?.session===session){
      if(hint==='idle'||hint==='end')invalidate(session.id)
      return
    }
    const unit=units.get(session.id)
    if(!unit?.parentId||terminal(unit.status))return
    const tree=trees.get(unit.parentId)
    const task=tree?.data.tasks.find(t=>t.id===unit.taskId&&t.sessionId===session.id)
    if(!tree||!task||!LIVE.has(task.status))return
    if(local&&!ownsWorker(tree,task,local))return
    if(!local&&hint!=='disposed')return
    lifecycle.changed(task)
    if(task.status==='starting'||writing(task))deferred.add(task)
    if(hint!=='start'&&hint!=='end')nativeTasks.add(task)
    invalidate(tree.session.id,task,nativeTasks.has(task))
  })
  shutdown.signal.addEventListener('abort',()=>{offUnits();offNative()},{once:true})
  const full = fullService({ snapshots, ctx, settings, resolveSession, pool: optimizer.pool, runtime, tools, guard, assignment, load, locked, save, schedule, wake:(id,delay)=>delay===undefined?invalidate(id):wake(id,delay), trees,
    visible, scopes, cancelTask, stopTasks: lifecycle.stopTasks, stateOf, controller, signal: shutdown.signal, writing, updateWorker, warn, withCwdLock, wakePeers })

  function preparePrompt(agent: Agent, job: Assignment) {
    optimizer.prepare(agent, job.optimization, job.allowPurge,
      () => full.promptContext(agent.session), job)
  }

  // UI reads and closeout must not dispatch queued work.
  async function observeAvailable(tree: Tree | null, id: string) {
    if (tree && !locks.has(id)) await locked(id, () => observeAll(tree,dueUnits(tree)))
  }

  async function coordinatorOf(id: string) {
    try {
      const session = await resolveSession(id)
      if (session) return session
    } catch { /* Failed resolution is unknown, including when a tree is cached. */ }
    throw Object.assign(new Error(UNKNOWN_SWITCH_REASON), { code: 'PSTACK_TASK_MODE_LOCKED' })
  }
  function executionOf(id: string) {
    if (typeof runtime?.execution !== 'function') throw new Error('Execution service unavailable')
    const execution = runtime.execution(id, { forTaskSwitch: true })
    if (!execution || typeof execution !== 'object' || Array.isArray(execution) || !Array.isArray(execution.participants)) {
      throw new Error('Execution snapshot invalid or unavailable')
    }
    return execution
  }
  const hasWork = (tree: Tree | undefined, id: string) => (tree?.data.tasks.some(task => !TERMINAL.has(task.status)) ?? false)
    || executionOf(id).participants.length > 0
  async function switchLock(tree: Tree | null, id: string) {
    if (!tree) return { locked: true, reason: '执行状态暂不可确认，暂不能切换多会话任务模式' }
    return executionLock(id, tree)
  }
  async function executionLock(id: string, tree?: Tree) {
    try {
      if (tree?.data.tasks.some(t => t.paused && unfinished(t)) && !tree.data.tasks.some(unpausedWork))
        return { locked: true, reason: '有已暂停的任务，请先恢复或取消后再切换多会话任务模式' }
      if (hasWork(tree, id)) return { locked: true, reason: SWITCH_LOCK_REASON }
      // Sample state immediately, before yielding to coordinator resolution.
      const [, state] = await Promise.all([coordinatorOf(id), stateOf(id)])
      if (occupied(state) || hasWork(tree, id)) {
        return { locked: true, reason: SWITCH_LOCK_REASON }
      }
    } catch { return { locked: true, reason: '执行状态暂不可确认，暂不能切换多会话任务模式' } }
    return { locked: false, reason: '' }
  }
  // /pstack-off closes foreground tools. The existing Full workspace keeps
  // its workers, scheduling, and leases until their normal completion.
  function canRun(session: Session) {
    try {
      if (!isEnabledNow() || !session || session.header?.origin === 'subagent' || session.header?.parentSession) return false
      const cwd = cwdOf(session)
      if (excluded(session)) return false
      const cached = trees.get(session.id)
      if (cached) return cached.cwd === cwd && cached.data.enabled === true
      if (!cwd || !SAFE_ID.test(session.id)) return false
      const file = join(cwd, '.pstack', 'workspace-tasks', `${session.id}.json`)
      if (!existsSync(file)) return settings.defaultTaskMode === 'full'
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
      return isRecord(data) && data.version === 1 && data.coordinatorSessionId === session.id && data.enabled === true
    } catch { return false }
  }
  function visible(agent: { session: Session }, listing = false, preview = false) {
    try {
      const session = agent?.session
      return !!session && ((listing && preview) || (listing && runtime.canList ? runtime.canList(session) : runtime.isActive(session))) && canRun(session)
    } catch { return false }
  }
  async function guard(agent: Agent, options: LoadOptions = {}) {
    const tree = await load(agent?.session?.id, options)
    const isVisible = visible(agent)
    if (!isVisible || !tree?.data.enabled || tree.cwd !== cwdOf(agent.session)) {
      const reason = !isEnabledNow() ? unavailableReason() : null
      throw new Error(`Task tools require an active root /pstack session with multi-session task mode enabled; task workers and subagents are excluded.${reason ? ` ${reason}` : ''}`)
    }
    return tree
  }
  function publicOutput(session: Session | undefined, task: Task) {
    const text = []
    for (const event of taskEvents(session, task)) {
      if (event.type !== 'assistant/message' || (session?.isOwnSeq && !session.isOwnSeq(event.seq))) continue
      const parts = event.data.message?.content?.filter(p => p.type === 'text').map(p => p.text) ?? []
      if (!capabilityNeeds(parts.join(''))) text.push(...parts)
    }
    return text.join('\n')
  }
  function resourceJob(agent: Agent) {
    const session = agent?.session
    if (!session || session.header?.origin === 'subagent' || session.header?.parentSession || session.header?.agentPreset === 'pstack-readonly') return
    const job = assignment(session)
    if (job?.resourcePools && job.cwd === cwdOf(session)) return job
    return undefined
  }
  async function resource(args: TaskInput, exec: TaskExecution) {
    const job = resourceJob(exec.agent)
    if (!job) throw new Error('Task tools require a resource assignment from the coordinator')
    const id = job.coordinatorSessionId
    const reply = await locked(id, async () => {
      const tree = await load(id)
      if (!tree?.data.enabled || taskCwd(tree,find(tree,job.taskId)) !== job.cwd) throw new Error('Resource coordinator unavailable')
      const task = find(tree, job.taskId)
      if (args.action === 'release' && writing(task)) throw new Error('Wait for the active file write to finish before releasing its lease')
      const active = () => !abortRequested(tree) && RUNNING.has(task.status) && task.sessionId === exec.agent.session.id &&
        (!!job.goalId || runtime.isActive(exec.agent.session)) && cwdOf(exec.agent.session) === job.cwd
      if (args.action === 'acquire' && !canRun(tree.session)) throw new Error('Resource coordinator inactive')
      if (args.action === 'acquire') {
        for (const [peer, cwd] of restoring) {
          if (cwd === tree.cwd && !await load(peer, { quiet: true })) throw new Error('Resource coordinator unavailable')
        }
      }
      // Older workers may still request the literal file:<path> name.
      if (args.action === 'acquire' && Array.isArray(args.pools) && task.preemptiveFiles?.length) {
        const aliases = new Map(task.preemptiveFiles.map(file => [`file:${file}`, filePool(file)]))
        args = { ...args, pools: args.pools.map(name => aliases.get(name) ?? name) }
      }
      const request = await resources.request(tree, task, { ...args, action: args.action ?? '' }, exec.signal, active)
      if (tree.waiters?.size) wake(id, 5000)
      return request
    })
    if (!('result' in reply)) return reply
    const { value, error } = await reply.result
    if (error) throw error
    return value
  }
  // Editors expose a single reliable path. Shell commands, patches and
  // ambiguous paths must conflict with every granted scope in this workspace.
  function toolScopes(cwd: string, args: WriteArgs, name?: string) {
    const path = args?.file_path ?? args?.path
    if ((name && !writers.has(name)) || typeof path !== 'string' || args.cwd !== undefined ||
        (args.file_path !== undefined && args.path !== undefined && args.path !== args.file_path) ||
        !safePath(cwd, path)) return []
    return [relative(cwd, resolve(cwd, path)).normalize('NFC')]
  }
  function priorityEdit(session: Session, paths: string[], name?: string) {
    return !!name && writers.has(name) && paths.length === 1 && runtime.isLite?.(session) === true
  }

  async function restorePeers(cwd: string) {
    for (const [id, directory] of restoring) {
      if (directory === cwd && !await load(id, { quiet: true })) throw Error('Resource coordinator unavailable')
    }
  }
  async function foregroundWrite<T>(session: Session, cwd: string, args: WriteArgs, execute: () => Promise<T>, name?: string, caller?: AbortSignal) {
    if (restoring.size) await restorePeers(cwd)
    const paths = toolScopes(cwd, args, name)
    const priority = priorityEdit(session, paths, name)
    const manager = priority ? directoryLocks(cwd) : directories.get(cwd)
    if (!manager) return execute()
    const signal = caller ? AbortSignal.any([shutdown.signal, caller]) : shutdown.signal
    const request = manager.enqueue(priority ? 'lite' : 'foreground', paths, session.id)
    return manager.run(request, cwd, withCwdLock, signal, () => {
      if (priority && (!runtime.isLite?.(session) || cwdOf(session) !== cwd ||
          toolScopes(cwd, args, name)[0] !== paths[0])) throw Error('Lite 会话或写入目标已变化，请重新确认文件。')
    }, execute)
  }

  const service = {
    liteWait(id: string) {
      for (const manager of directories.values()) {
        const wait = manager.liteWait(id)
        if (wait) return wait
      }
      return undefined
    },
    units,assignment, full, optimizeWorkers: optimizer.optimize, scanCapabilities: optimizer.pool.scan,
    async reviewContext(session: Session, writingEvidence: import("./file-attribution.mjs").WritingEvidence[], taskId: string) {
      const job = assignment(session)
      const id = job?.coordinatorSessionId ?? session.id
      if (!job && !trees.has(id) && !existsSync(join(cwdOf(session) ?? '.', '.pstack', 'workspace-tasks', id + '.json'))) return
      const tree = await load(id)
      if (!tree) return
      const task = job && find(tree, job.taskId)
      if (job && task?.sessionId !== session.id) throw new Error('Worker assignment mismatch')
      const group = allTasks(tree).filter(t => t.coordinatorTaskId === (task ? task.coordinatorTaskId : taskId))
      if (!job && !group.length) return
      const peers = group.filter(t => t !== task).map(({ id, sessionId, writeScopes, status }) => ({ id, sessionId, writeScopes, status }))
      const goal = task?.goalId && tree.data.goals?.find(g => g.id === task.goalId && g.revision === task.revision)
      return { sessionId: session.id, taskId: job?.taskId ?? taskId, worker: !!job, peers,
        ...(goal && goal.deliverable === 'clickable-prototype' ? { prototypeCriteria: goal.criteria } : {}),
        writeScopes: job?.writeScopes, baseline: job?.baseline, writingEvidence,
        resources: clone((task ? [task] : group).filter(t => t.resourceHistory?.length).map(t => ({ taskId: t.id, requests: t.resourceHistory }))) }
    },
    async panel(id: string, callId: string) {
      const tree = await load(id)
      if (!tree) return null
      const anchor = allTasks(tree).find(task => task.callId === callId)
      if (!anchor) return null
      const tasks = allTasks(tree).filter(task => task.coordinatorTaskId === anchor.coordinatorTaskId)
      if (tasks[0] !== anchor) return null
      const agents = tasks.map(task => {
        const state = task.sessionId ? runtime.execution?.(task.sessionId) : null
        const routes = state?.participants.map(p => p.route).filter(Boolean) ?? []
        return { id: task.id, name: task.title.slice(0, 120), status: task.paused && unfinished(task) ? 'paused' : task.status, model: routes.join(' · ') || task.model || state?.coordinator || '',
          label: [resourceLabel(task), task.sessionId, task.writeScopes?.join(', '), task.retryOf && '重试 ' + task.retryOf].filter(Boolean).join(' · '),
          progress: task.progress ?? '', conclusion: task.error?.slice(0, 700) || task.result?.slice(0, 1200) || '', activity: [] }
      })
      const failed = tasks.filter(t => t.status === 'failed' && !recovered(tree, t)).length
      const done = tasks.filter(t => t.status === 'completed').length
      const pending = tasks.filter(unfinished).length
      return { id: 'tasks-' + callId, title: '模块协作', workspace: true, agents, selected: [], resourceMetrics: resourceMetrics(tasks),
        status: tasks.some(unpausedWork) ? 'running' : pending ? 'paused' : failed ? 'not-verified' : 'completed',
        summary: `已交付 ${done} 项 · 未完成 ${pending} 项 · 未恢复失败 ${failed} 项` }
    },
    // Only explicitly mapped operations carry a resource requirement.
    // A generic shell command has no reliable resource identity.
    resourceDenial(session: Session, exec: TaskExecution) {
      const job = assignment(session)
      const required = job?.resourcePools?.filter(pool => pool.guardTools?.includes(exec.name))
      if (!required?.length || !job) return
      const tree = trees.get(job.coordinatorSessionId)
      const task = tree?.data.tasks.find(t => t.id === job.taskId && t.sessionId === session.id)
      const owns = (pool: {name: string}) => tree && task && exec.agent.session === session && RUNNING.has(task.status) && !abortRequested(tree) &&
        resources.exclusive(tree, task) && task.resourceLease?.resources.some(item => item.name === pool.name)
      if (!required.every(owns)) return '此操作需要任务会话先申请独占资源 ' + required.map(pool => pool.name).join('、')
      return undefined
    },
    // Recheck at dispatch under the same lock as acquisition and release.
    // Never hold that lock across native I/O or a nested tool invocation.
    async withWriteLease<T>(session: Session, cwd: string, args: WriteArgs, execute: (create?:boolean) => Promise<T>, name?:string, signal?:AbortSignal) {
      const job = assignment(session)
      if (!job) return foregroundWrite(session, cwd, args, execute, name, signal)
      if (!job.goalId && !job.preemptiveFiles?.length) return execute()
      const paths = toolScopes(cwd, args, name)
      const targets = paths.filter(file => file !== job.auditLog && !/^(?:\.git|\.pstack)(?:\/|$)/i.test(file))
      const expected = intendedContent(args)
      const id = job.coordinatorSessionId
      // Native editors have a reliable target. Wait outside the coordinator
      // lock and pin only the actual I/O. An earlier shell grant already
      // covers the whole workspace and must never queue behind its waiters.
      if (job.nativeLite && name && writers.has(name)) {
        const tree = await load(id)
        if (!tree) throw Error('Resource coordinator unavailable')
        const task = find(tree, job.taskId)
        if (!task.granted) {
          const validate = () => {
            const denial = service.writeDenial(session, cwd, args, name)
            if (denial) throw Error(denial)
            if (task.sessionId !== session.id || assignment(session)?.taskId !== task.id ||
                find(tree, task.id) !== task || !paths.length || toolScopes(cwd, args, name)[0] !== paths[0] ||
                task.pauseRequested || cwdOf(session) !== cwd) throw Error('Inactive or restricted Lite assignment')
          }
          validate()
          const manager = fileLocks(tree)
          const caller = signal ? AbortSignal.any([shutdown.signal, signal]) : shutdown.signal
          const request = manager.enqueue('worker', paths, session.id, task)
          return manager.run(request, tree.cwd, withCwdLock, caller, validate, async () => {
            const release = await locked(id, async () => {
              const stale = await changedInput(tree, task, false, 'write')
              if (stale) throw Error(stale)
              caller.throwIfAborted()
              validate()
              return pinWrite(tree, task, schedule)
            })
            try { return await snapshots.capture(tree, task, targets, execute, expected) } finally { release() }
          })
        }
      }
      let write = execute
      let create=false
      let created: {task:Task,file:string}|undefined
      let edit: {task:Task,file:string}|undefined
      const release = await locked(id, async () => {
        const tree = await load(id)
        const shell = job.nativeLite && name === 'bash'
        const denial = !shell && service.writeDenial(session, cwd, args,name)
        if (denial) throw new Error(denial)
        if (!tree) throw new Error('Resource coordinator unavailable')
        const task = find(tree, job.taskId)
        if (task.sessionId !== session.id || assignment(session)?.taskId !== task.id)
          throw new Error('Worker assignment mismatch')
        if (targets.length && cwd === tree.cwd)
          write = create => snapshots.capture(tree, task, targets, () => execute(create), expected)
        const stale = await changedInput(tree, task, false, 'write')
        if (stale) throw new Error(stale)
        if (abortRequested(tree)) throw new Error('Coordinator stopped')
        const peers=()=>[...trees.values()].filter(t=>t!==tree&&t.cwd===tree.cwd).flatMap(t=>t.data.tasks)
        if (job.nativeLite) {
          if (task.routing !== 'native' || task.mode !== 'lite' || !RUNNING.has(task.status) ||
              task.pauseRequested || task.checkpoint || cwd !== job.cwd || !job.context || !name ||
              !optimizer.pool.allowsNativeLite(name, task, job.context.policy.readOnly))
            throw Error('Inactive or restricted Lite assignment')
          if (!task.granted) await withCwdLock(tree.cwd, async () => {
            if (!await grant(tree, task, peers())) throw Error('Workspace busy. No operation started. Re-read files before retrying.')
            try { await save(tree) } catch (error) { delete task.granted; throw error }
          })
          return pinWrite(tree, task, schedule)
        }
        const fresh=job.goalId&&freshTarget(task,cwd,args,name)
        const target = relative(job.cwd, resolve(cwd, args.file_path ?? args.path ?? '')).normalize('NFC')
        if(fresh){
          create=true
          created={task,file:target}
          if(!task.createOnly?.includes(target)){
            if(writing(task))throw Error('[PSTACK_CREATE_CONFLICT] Wait for the active write')
            await withCwdLock(tree.cwd,async()=>{
              if(!freshTarget(task,cwd,args,name))throw Error('[PSTACK_CREATE_CONFLICT] Read latest and register before modifying')
              await registerPlan(tree,task,{plan:task.plan??'Create only',writeScopes:[target]},scopes,peers(),target)
              task.createOnly=[...task.createOnly??[],target]
            })
            await updateWorker(tree,task)
            await save(tree)
            if(!task.granted){wake(id);throw Error('[PSTACK_CREATE_CONFLICT] Parked. Wait for release and reread.')}
          }
          if(!task.granted||!freshTarget(task,cwd,args,name))throw Error('[PSTACK_CREATE_CONFLICT] Read latest and register before modifying')
        }
        // Explicit grants bypass freshTarget. A first-round sibling can
        // outlive another worker's project check, so its creates need the
        // same atomic host receipt as a continuation's.
        if(!fresh&&job.goalId&&task.parallelId&&!task.memberId&&task.granted&&task.writeScopes.includes(target)){
          if(name==='write'&&task.baseline&&!existsSync(join(cwd,target))&&!task.baseline.files.some(([p])=>p===target)){
            create=true
            created={task,file:target}
          }else if((name==='edit'||name==='write')&&(task.continuesTaskId||task.createdFiles?.some(c=>c.file===target))){
            edit={task,file:target}
          }
        }
        if(job.goalId){
          const finalDenial=service.writeDenial(session,cwd,args,name)
          if(finalDenial)throw Error(finalDenial)
        }
        if (job.goalId || job.preemptiveFiles?.some(file => target === file || target.startsWith(file + '/'))) {
          return pinWrite(tree, task, schedule)
        }
        return undefined
      })
      try {
        const before=edit&&await createdVersion(cwd,edit.task,edit.file)
        const result=await write(create)
        if(!isRecord(result)||result.isError!==false||Array.isArray(result.content)&&result.content.some(p=>isRecord(p)&&p.isError))return result
        if(created){
          const {task,file}=created
          const version=await createdVersion(cwd,task,file)
          if(!version||typeof args.content!=='string'||!readFileSync(join(cwd,file)).equals(Buffer.from(args.content)))throw Error('[PSTACK_CREATE_CONFLICT] Cannot verify created destination')
          task.createdFiles=[...(task.createdFiles??[]).filter(r=>r.file!==file),{file,version}]
        }else if(edit&&before){
          const {task,file}=edit
          const after=await createdVersion(cwd,task,file)
          if(!after||after===before)return result
          // Only extend a continuous native write chain. Never infer
          // authorship from an external change inside a granted path.
          const created=task.createdFiles?.find(r=>r.file===file)
          const previous=task.editedFiles?.find(r=>r.file===file)
          if(created){
            if(created.version===before)created.version=after
          }else if(previous){
            if(previous.after===before)previous.after=after
          }else if(task.baseline?.files.some(([p,v])=>p===file&&v===before)){
            ;(task.editedFiles??=[]).push({file,before,after})
          }
        }
        return result
      } finally { release?.() }
    },
    // DSH can discard the guard error code when serializing tool/result.
    // Capture only our own pre-dispatch refusal, never a tool's error text.
    recordScopeRefusal({agent,name,arguments:args,callId}:TaskExecution) {
      const session=agent.session,job=assignment(session)
      const path=args?.file_path??args?.path
      if(!job?.goalId||!callId||!writers.has(name)||typeof path!=='string'||!safePath(job.cwd,path))return
      const tree=trees.get(job.coordinatorSessionId)
      const task=tree?.data.tasks.find(t=>t.id===job.taskId&&t.sessionId===session.id)
      if(!tree||!task||!RUNNING.has(task.status))return
      const events=taskEvents(session,task)
      const index=events.findLastIndex(e=>e.type==='tool/call'&&e.data.callId===callId)
      const call=events[index]
      if(!call||call.data.name!==name||call.surfaceOp?.op==='replace')return
      const seq=call.seq??index
      if(task.scopeRefusals?.some(r=>r.seq===seq&&r.callId===callId))return
      const receipt={task:task.id,session:session.id,callId,seq,name,path}
      // Registry guards are synchronous. Queue the save before any later
      // report. A crash before persistence leaves the write unconfirmed.
      void locked(tree.session.id,async()=>{
        const current=tree.data.tasks.find(t=>t.id===receipt.task&&t.sessionId===receipt.session)
        if(!current||!RUNNING.has(current.status)||current.scopeRefusals?.some(r=>r.seq===seq&&r.callId===callId))return
        ;(current.scopeRefusals??=[]).push(receipt)
        await save(tree)
      }).catch(()=>{})
    },
    writeDenial(session: Session, cwd: string, args: WriteArgs,name?:string) {
      const job = assignment(session)
      if (!job) {
        const manager = directories.get(cwd)
        if (!manager) return
        const paths = toolScopes(cwd, args, name)
        // Only the asynchronous execution hook can wait. Guard checks
        // must neither reserve a place nor reject a waitable Lite edit.
        if (priorityEdit(session, paths, name)) return
        const owner = manager.blocker({ writeScopes: paths })
        return owner ? busyMessage(owner) : undefined
      }
      const path = args?.file_path ?? args?.path
      if (typeof path !== 'string') return '共享工作区请使用带文件路径的 write 或 edit。'
      const target = relative(job.cwd, resolve(cwd, path)).normalize('NFC')
      const tree = trees.get(job.coordinatorSessionId)
      const task = tree?.data.tasks.find(item => item.id === job.taskId && item.sessionId === session.id)
      if (tree && (abortRequested(tree) || !task || !RUNNING.has(task.status))) return '当前任务未运行，禁止写入。'
      if (tree && task && !currentMember(tree.data, task)) return 'Stale member'
      if(job.goalId&&(!safePath(cwd,path)||args.cwd!==undefined||
        [args.path,args.file_path].some(p=>p!==undefined&&p!==path)))return '[PSTACK_WRITE_DENIED] Ambiguous or unsafe target'
      const native = job.nativeLite && task?.routing === 'native' && task.role === 'worker' && task.mode === 'lite'
      if (job.nativeLite && (!native || !name || !writers.has(name) || !job.context ||
          !optimizer.pool.allowsNativeLite(name, task, job.context.policy.readOnly))) return 'No active file grant'
      const fresh=job.goalId&&!native&&task&&freshTarget(task,cwd,args,name)
      if(job.goalId&&task?.createOnly?.some(file=>target===file||target.startsWith(file+'/'))&&!fresh)return '[PSTACK_CREATE_CONFLICT] Read latest and explicitly register before modifying'
      if(job.goalId&&task&&(task.paused||task.report||task.approvalId||task.replan))return 'Inactive worker'
      if (job.goalId && (job.context?.policy.readOnly || cwd !== job.cwd || !task || (!native&&!fresh&&(!task.granted||!task.writeScopes.length)) || task.checkpoint || task.park || task.role === 'acceptance')) return 'No active file grant'
      if (target === job.auditLog) return
      const examples=tree?.data.goals?.find(g=>g.id===task?.goalId)?.business?.items.filter(c=>c.self&&!c.carried&&c.author===task?.id)
      if(task&&examples?.length){
        const test=examples.some(c=>c.file===target)
        if(test&&task.selfTests)return 'Locked example. Request revision instead of editing acceptance evidence.'
        if(!test&&!task.selfTests&&tree?.data.goals?.find(g=>g.id===task.goalId)?.deliveryPolicy?.version===1)return 'Before implementation run pstack_check suite=custom script="node --version" with all assigned examples'
        if(!test&&!task.selfTests)return 'Before implementation write all named node:test examples with node:assert, then call pstack_check suite=prepare without script to lock the failing baseline: '+examples.map(c=>c.file).join(', ')
      }
      if(tree&&task&&tree.data.goals?.some(g=>g.business?.items.some(c=>c.file===target&&c.author!==task.id&&g.status!=='cancelled'&&g.business?.status!=='invalidated')))return 'Protected business test'
      if (!target || target === '..' || target.startsWith('../') || isAbsolute(target) ||
        /^(?:\.git|\.pstack)(?:\/|$)/.test(target) ||
        (!fresh && job.writeScopes.length && !job.writeScopes.some(scope => target === scope || target.startsWith(scope + '/')))) {
        return scopeBoundary
      }
      // A preemptive file is an exclusive file:<path> resource. Enforce its
      // lease here so a worker can never edit it (or anything beneath it when
      // the listed path has since become a directory) without holding that pool.
      // Every listed file that matches the target (exact or a descendant) must
      // be leased, so a nested pair such as `missing` and `missing/sub.txt`
      // both require their own lease before a write beneath them is allowed.
      // The resource scheduler rejects changing a pool set while a lease is held,
      // so the denial always names the full required set and, when any lease is
      // already held, tells the worker to release it before acquiring all pools.
      const preemptive = (job.preemptiveFiles ?? []).filter(file => target === file || target.startsWith(file + '/'))
      if (preemptive.length) {
        const held = (pool: string) => tree && task && resources.exclusive(tree, task) && task.resourceLease?.resources.some(item => item.name === pool)
        const allPools = preemptive.map(filePool)
        const missing = allPools.filter(pool => !held(pool))
        if (missing.length) {
          const releaseFirst = task?.resourceLease ? '已持有其它租约，请先调用 pstack_resource release 释放当前租约，再' : ''
          return `共享文件 ${preemptive.join('、')} 是抢占式独占资源：${releaseFirst}一次性申请全部所需池 ${allPools.join('、')}（action=acquire，pools=${JSON.stringify(allPools)}），写入后立即 release。`
        }
      }
      return undefined
    },
    isWorker(id: string) {
      const session = sessions()?.get?.(id)
      return !!cachedAssignment(id) || (!!session && excluded(session))
    },
    get enabled() { return isEnabledNow() },
    unavailableReason,
    participants(id: string) {
      return (trees.get(id)?.data.tasks ?? []).filter(unpausedWork).map(task => ({
        id: task.sessionId ?? task.id, label: `${task.id} ${resourceLabel(task) || taskLabels[task.status] || '状态未知'}`,
      }))
    },
    proofs(id: string, taskId: string) {
      return allTasks(trees.get(id)).filter(t => t.status === 'completed' && t.coordinatorTaskId === taskId && !t.worktreePath)
        .flatMap(t => (t.writingEvidence ?? []).filter(row => typeof row?.path === 'string' && typeof row.route === 'string' &&
          (!t.writeScopes.length || t.writeScopes.some(scope => row.path === scope || row.path.startsWith(scope + '/'))))
          .map(row => ({ ...row, sessionId: t.sessionId })))
    },
    async closeoutIssues(session: Session, taskId: string) {
      const id = session.id
      if (!SAFE_ID.test(id)) return []
      const job = assignment(session)
      if (job?.resourcePools) {
        const tree = await load(job.coordinatorSessionId)
        if (!tree) throw new Error('Resource coordinator unavailable')
        const task = find(tree, job.taskId)
        if (task.sessionId !== id) throw new Error('Resource assignment mismatch')
        const problem = resourceIssue(task)
        return problem ? [{ kind: 'workspace', id: task.id, message: problem }] : []
      }
      if (!trees.has(id) && !locks.has(id) && !existsSync(join(cwdOf(session) ?? process.cwd(), '.pstack', 'workspace-tasks', `${id}.json`))) return []
      const tree = await load(id)
      if (!tree) throw new Error('Coordinator session unavailable')
      await observeAvailable(tree, id)
      const issues = allTasks(tree).filter(task => unfinished(task) ||
        (task.status === 'failed' && !recovered(tree, task) && (task.coordinatorTaskId === taskId || task.failureTaskId === taskId))).map(task => ({
        kind: 'workspace', id: task.id, ...(recovery(task) ? { recovery: recovery(task) } : {}), message: `多会话任务 ${task.id} ${task.status}。 ${task.error ?? task.title}`,
      }))
      if (locks.has(id)) issues.push({ kind: 'workspace', id: 'workspace-busy', message: '多会话任务状态正在更新，请稍后重新收尾。' })
      return issues
    },
    async isEnabled(id: string) { return !service.isWorker(id) && (await load(id))?.data.enabled === true },
    async taskSwitchLock(id: string) {
      try { await coordinatorOf(id) } catch {
        return { locked: true, reason: UNKNOWN_SWITCH_REASON,
          ...(trees.has(id) ? { code: 'PSTACK_COORDINATOR_UNAVAILABLE' } : {}) }
      }
      const tree = await load(id)
      await observeAvailable(tree, id)
      return switchLock(tree, id)
    },
    async setEnabled(id: string, value: boolean) {
      if (typeof value !== 'boolean') throw new Error('enabled must be boolean')
      const cached = trees.get(id)
      if (cached) {
        if (cached.data.enabled === value) {
          const session = await coordinatorOf(id)
          if (excluded(session) || cached.cwd !== cwdOf(session)) throw new Error('Task mode is available only in coordinator sessions')
          return value
        }
      }
      if (!cached && locks.has(id)) throw Object.assign(new Error(SWITCH_LOCK_REASON), { code: 'PSTACK_TASK_MODE_LOCKED' })
      let immediate
      try { immediate = { locked: hasWork(cached, id), reason: SWITCH_LOCK_REASON } }
      catch { immediate = { locked: true, reason: '执行状态暂不可确认，暂不能切换多会话任务模式' } }
      if (cached && immediate.locked) throw Object.assign(new Error(immediate.reason), { code: 'PSTACK_TASK_MODE_LOCKED' })
      // Start arrival-state sampling and reserve the queue without yielding between them.
      const initial = immediate.locked ? Promise.resolve(immediate) : executionLock(id, cached)
      const operation = locked(id, async () => {
        const arrival = await initial
        const tree = await load(id)
        if (!tree) return null
        const session = await coordinatorOf(id)
        if (excluded(session) || tree.cwd !== cwdOf(session)) throw new Error('Task mode is available only in coordinator sessions')
        if (tree.data.enabled === value) return value
        if (arrival.locked) throw Object.assign(new Error(arrival.reason), { code: 'PSTACK_TASK_MODE_LOCKED' })
        const lock = await switchLock(tree, id)
        if (lock.locked) throw Object.assign(new Error(lock.reason), { code: 'PSTACK_TASK_MODE_LOCKED' })
        let temporary: string | null = await prepare({ ...tree, data: { ...tree.data, enabled: value } })
        try {
          const final = await switchLock(tree, id)
          if (final.locked) throw Object.assign(new Error(final.reason), { code: 'PSTACK_TASK_MODE_LOCKED' })
          try {
            if (hasWork(tree, id)) throw Object.assign(new Error(SWITCH_LOCK_REASON), { code: 'PSTACK_TASK_MODE_LOCKED' })
          } catch (error) {
            throw Object.assign(new Error(isRecord(error) && error.code === 'PSTACK_TASK_MODE_LOCKED' ? message(error) : '执行状态暂不可确认，暂不能切换多会话任务模式'), { code: 'PSTACK_TASK_MODE_LOCKED' })
          }
          // Publish disk and cache without yielding after the final execution check.
          renameSync(temporary, tree.path)
          temporary = null
          tree.data.enabled = value
          return value
        } finally {
          if (temporary) unlinkSync(temporary)
        }
      })
      const admission = initial.then(async arrival => {
        if (!arrival.locked) return operation
        if (!cached) {
          const tree = await load(id)
          if (!tree) return null
          const session = await coordinatorOf(id)
          if (excluded(session) || tree.cwd !== cwdOf(session)) throw new Error('Task mode is available only in coordinator sessions')
          if (tree.data.enabled === value) return value
        }
        throw Object.assign(new Error(arrival.reason), { code: 'PSTACK_TASK_MODE_LOCKED' })
      })
      return Promise.race([operation, admission])
    },
    visible,
    async create(agent: Agent, args: CreateInput | null, retryId?: string, callId?: string) {
      return locked(agent?.session?.id, async () => {
        const tree = await guard(agent)
        const prior = retryId ? find(tree, retryId) : null
        if (prior) {
          if (prior.status !== 'failed' || prior.retriedBy) throw new Error('Retry only a failed attempt without a successor')
          if (!recovery(prior)?.remaining) throw new Error('Retry limit reached. Report the unresolved blocker and evidence.')
          args = prior
        }
        if (typeof args?.title !== 'string' || !args.title.trim() || typeof args.prompt !== 'string' || !args.prompt.trim()) throw new Error('title and prompt are required')
        checkCapacity(tree.data)
        const writeScopes = scopes(args.writeScopes)
        const preemptive = preemptiveFiles(args.preemptiveFiles, writeScopes, tree.cwd)
        // Retries inherit the already-merged pools; fresh creates merge implicit
        // file:<path> pools with any explicit resourcePools.
        const taskPools = prior ? resourcePools(args.resourcePools) : mergedResourcePools(preemptive, args.resourcePools)
        let batchId = tree.data.activeBatchId, nextBatchId = tree.data.nextBatchId
        if (!batchId) { batchId = 'batch-' + nextBatchId; nextBatchId += 1 }
        const task: Task = { id: 'task-' + tree.data.nextId, title: args.title, prompt: args.prompt,
          shared: true, callId, coordinatorTaskId: runtime.taskId?.(agent.session) ?? null,
          resourcePools: taskPools, writeScopes, preemptiveFiles: preemptive, batchId, ...(prior ? { retryOf: prior.id, retryCount: (prior.retryCount ?? 0) + 1,
            previousFailure: { error: prior.error?.slice(0, 600), diagnostics: prior.diagnostics } } : {}), status: 'queued', createdAt: Date.now() }
        const tasks = tree.data.tasks.map(item => item === prior ? { ...item, retriedBy: task.id } : item)
        const data = { ...tree.data, nextId: tree.data.nextId + 1, activeBatchId: batchId, nextBatchId, tasks: [...tasks, task] }
        await schedule(tree, data)
        if (prior && tree.history.has(prior.id)) prior.retriedBy = task.id
        if (task.status === 'queued') wake(tree.session.id)
        return summary(task, true)
      })
    },
    retry(agent: Agent, id: string, callId: string) { return service.create(agent, null, id, callId) },
    async output(agent: Agent, args: TaskInput) {
      if (!args.taskId) throw new Error('Missing taskId')
      const task = find(await guard(agent), args.taskId)
      const offset = Math.max(0, Math.trunc(args.offset ?? 0)), limit = Math.min(4096, Math.max(1, Math.trunc(args.limit ?? 1500)))
      const child = task.sessionId ? await resolveSession(task.sessionId) ?? undefined : undefined
      const rejected = task.reportError || task.pendingReport
      const draft = rejected && rejectedText(task, taskEvents(child, task))
      const partial = !rejected && (!task.report || task.report.verdict === 'BLOCKED') && task.goalId && (task.error || task.stopReason) &&
        partialOutput(task, child, task.evidenceIndex ?? (child ? evidenceIndex(child, task) : []))
      const text = rejected ? (task.error || task.reportError || 'Pending validation') +
        (draft ? '\nUNVERIFIED draft: ' + draft : '') :
        partial || task.report?.evidence || task.error || task.result || publicOutput(child, task)
      const status = rejected || partial ? 'UNVERIFIED' : task.verdict === 'ANSWERED' && task.status === 'completed' ? 'ANSWERED' : undefined
      return { taskId: task.id, ...(status ? { verified: false, status } : {}), text: text.slice(offset, offset + limit), nextOffset: text.length > offset + limit ? offset + limit : null }
    },
    async audit(agent: Agent, args: TaskInput) {
      return locked(agent.session.id, async () => {
        const tree = await guard(agent)
        await refresh(tree)
        const anchor = args.taskId ? find(tree, args.taskId) : undefined
        const group = allTasks(tree).filter(t => t.coordinatorTaskId === (anchor ? anchor.coordinatorTaskId : runtime.taskId?.(agent.session) ?? null))
        const records = (anchor ? [anchor] : group).flatMap(t => (t.resourceHistory ?? []).map(r => ({ taskId: t.id, ...r })))
        const offset = args.offset ?? 0
        return clone({ metrics: resourceMetrics(group), requests: records.slice(offset, offset + 32),
          nextOffset: records.length > offset + 32 ? offset + 32 : null })
      })
    },
    async list(agent: Agent) { return locked(agent?.session?.id, async () => { const tree = await guard(agent); await refresh(tree); return snapshot(tree) }) },
    async get(agent: Agent, id: string) { return locked(agent?.session?.id, async () => { const tree = await guard(agent); find(tree, id); await refresh(tree); return summary(find(tree, id), true) }) },
    async batch(agent: Agent, args: TaskInput) {
      return locked(agent?.session?.id, async () => {
        const tree = await guard(agent, { quiet: true })
        return manageBatch(tree, { ...args, action: args.action ?? '' }, { observeAll, save, persist })
      })
    },
    async wait(agent: Agent, args: TaskInput = {}) {
      const id = agent?.session?.id
      const seconds = Number.isFinite(args.timeoutSeconds) ? Math.max(0, Math.min(120, args.timeoutSeconds ?? 30)) : 30
      let timer: NodeJS.Timeout | undefined
      // A parent may wait for the very worker that needs this lock to
      // acquire/release a resource. Only serialize snapshots, never that wait.
      const operation = (async () => {
        const target = await locked(id, async () => {
          const tree = await guard(agent)
          if (args.taskId) find(tree, args.taskId)
          await refresh(tree)
          const task = args.taskId ? find(tree, args.taskId) : tree.data.tasks.find(task => LIVE.has(task.status))
          if (seconds > 0 && task?.sessionId && RUNNING.has(task.status)) return { sessionId: task.sessionId }
          return { result: snapshot(tree, args.taskId ? task : undefined) }
        })
        if (!target.sessionId) return target.result
        try {
          await bounded(signal => controller().wait({ sessionId: target.sessionId, timeoutMs: seconds * 1000, maxMessages: 10 }, signal), seconds * 1000 + 1000)
        } catch { /* Only a fresh, confirmed state can retire the holder. */ }
        return locked(id, async () => {
          const tree = await guard(agent)
          await refresh(tree,args.taskId?new Set([args.taskId]):undefined)
          return snapshot(tree, args.taskId ? find(tree, args.taskId) : undefined)
        })
      })()
      // Bound the entire call, including queue admission and slow session startup.
      // The serialized operation may finish persisting its result after this snapshot.
      return Promise.race([operation, new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          try {
            if (!visible(agent)) throw new Error('Task mode is disabled or unavailable')
            const tree = trees.get(id)
            if (!tree) throw new Error('Task observation timed out before workspace resolution')
            resolve(snapshot(tree, args.taskId ? find(tree, args.taskId) : undefined))
          } catch (error) { reject(error) }
        }, seconds * 1000 + 1000)
      })]).finally(() => clearTimeout(timer))
    },
    async cancel(agent: Agent, id: string) {
      return locked(agent?.session?.id, async () => {
        const tree = await guard(agent), task = find(tree, id)
        if (unfinished(task)) {
          await cancelTask(tree, task)
          await schedule(tree)
          wakePeers(tree.cwd, tree)
        }
        return summary(task, true)
      })
    },
  }
  if (typeof tools()?.register === 'function') {
    const string = { type: 'string', minLength: 1 }
    const businessSchema=settings.teamBusiness?{business:{type:'array',maxItems:16,items:{type:'object',additionalProperties:false,
      required:['id','owner','criterion'],properties:{id:string,owner:string,criterion:string,file:string,manual:{type:'boolean'}}}}}:{}
    const register = (suffix: string, description: string, properties: object, required: string[], execute: (agent: Agent, args: TaskInput, callId: string) => Promise<unknown>, options: LoadOptions = {}) => registerPublicTool(tools(), {
      name: `pstack_task_${suffix}`, description,
      parameters: { type: 'object', properties, required, additionalProperties: false },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(suffix === 'create' ? createNotice(value) : value) }] },
      async execute(args, exec) {
        await guard(exec.agent, suffix === 'status' && teamOn(settings.persistentTeam) ? { ...options, quiet: true } : options)
        exec.signal?.throwIfAborted()
        if (!full.phaseAllows(exec.agent.session, suffix)) throw new Error('Task operation unavailable during this phase')
        const value = await execute(exec.agent, args, exec.callId)
        if (suffix === 'parallel' || suffix === 'create' || (suffix === 'control' && (args.action === 'amend' || ('finish' in args && args.finish === true)))) exec.concludeTurn?.()
        return value },
    }, agent => isAgent(agent) && visible(agent, true, full.preview(agent.session)) && full.phaseAllows(agent.session, suffix))
    register('parallel', 'For related delivery use followUpOf and continuesTaskId for renamed jobs. Omit unchanged successful prerequisites. Recheck failed artifacts with a fresh readOnly job. One batch in submission order. Use id and the exact user clause for each job. Host supplies original context. Do not invent directories or extra requirements. Omit title and criteria unless needed. Host handles clocks, queues and evidence. Never delegate host bookkeeping.', {
      ...businessSchema,
      followUpOf:{...string,description:'Previous related parallel goal ID or last. Host preserves delivery dependencies.'},
      tasks: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: false,
        properties: { id: string, title: string, prompt: string, criteria: { type: 'array', minItems: 1, items: string },
          outputFile: { ...string, description: 'Primary relative file this job must produce or modify, including documents.' },
          priority: { type: 'integer', minimum: -10, maximum: 10 },
          upstream: { type: 'array', items: string, description: 'Earlier team task IDs with declared outputs. Requires verified revisions.' },
          reassignable: { type: 'boolean', description: 'Allow another idle team member to claim before start. Never for required identities or held checkpoints.' },
          memberId: { ...string, description: 'Persistent team owner across goals. Defaults to the local job id.' },
          requiredMode: { enum: ['lite','standard'], description: 'Only when Standard is required. User approval before launch. Rejection blocks this job.' },
          continuesTaskId:{...string,description:'Previous task ID for a renamed follow-up. Does not reuse a session. Use readOnly to recheck existing files.'},
          reuseDelivery:{type:'boolean',description:'With followUpOf and reuseTaskId only. Reference a completed prerequisite without dispatch. Use false to require a real worker.'},
          reuseTaskId: { ...string, description: 'Reuse the preceding same-name worker for new work. With followUpOf, a dependency row saying only “Reuse delivery” without output or controls references its verified files without launching a worker. For paused work use resume instead.' },
          holdSlot: { type: 'boolean', description: 'Keep a concurrency slot at a requested checkpoint, including read-only work. No artificial dependencies.' },
          holdFile: { ...string, description: 'Instead of outputFile ONLY for an explicitly unfinished writer. Save this first file and retain it until control.' },
          stopOnExit: { type: 'integer', minimum: 1, maximum: 255, description: 'Only when user requires a real failing job. End on this nonzero check exit.' },
          dependencies: { type: 'array', items: string, description: 'Earlier local IDs that must complete successfully.' },
          afterCheckpoint: { ...string, description: 'Queue a competing writer after this earlier holder saves. Include outputFile. Do not add the holder to dependencies.' },
          readOnly: { type: 'boolean', description: 'No file output at all.' } },
        required: ['id', 'prompt'] } },
    }, ['tasks'], (agent, args, id) => full.dispatch(agent, undefined, id, args.followUpOf, { tasks: args.tasks, business:args.business }))
    register('create', 'Forward the user message unchanged. Reuse the worker for related requests. Call once and end at the receipt.', {
      followUpOf: { ...string, description: 'Same background: "last" for the preceding request, or an earlier Goal ID (G-1 etc.). Omit for independent work.' },
      managed: { type: 'boolean', description: 'Omit for ordinary work, including editing and tests. Set true only for an explicitly requested structured workflow or independent acceptance.' },
    }, [], (agent, args, id) => full.dispatch(agent, undefined, id, args.followUpOf, undefined, args.managed))
    register('control', 'Use taskId for individual controls. Paused jobs need resume. Blocked jobs start automatically, never revise to wake them. Only for changed requirements use revise with goalId, taskIds and replacement prompt, or amend to replan. Decide approvalId with answer.', {
      priority: { type: 'integer', minimum: -10, maximum: 10 },
      ...businessSchema,
      freshWorker: { type: 'boolean', description: 'Only for retry when a new independent worker is required. Never reuse the failed session.' },
      afterTaskId: { ...string, description: 'For ordered resume only. Wait for this already resumed same-goal task to complete successfully.' },
      finish: { type: 'boolean', description: 'End the turn after the final control when no new dispatch is needed. Host notifies on completion.' },
      taskId: string, goalId: string, taskIds: { type: 'array', items: string }, approvalId: string, answer: string,
      prompt: string, criteria: { type: 'array', items: string },
      action: { type: 'string', enum: ['priority','retry','cancel','cancel-goal','pause','hold-slot','resume','release','revise','amend','decide'] },
    }, ['action'], async (agent, args, callId) => {
      const goalId = args.goalId ?? (await guard(agent)).data.tasks.find(t => t.id === args.taskId)?.goalId
      if (goalId) return full.control(agent.session.id, { ...args, action: args.action ?? '', goalId })
      if (!args.taskId) throw new Error('Missing taskId')
      if (args.action === 'retry') return service.retry(agent, args.taskId, callId)
      if (args.action === 'cancel') return service.cancel(agent, args.taskId)
      throw new Error('Expected retry or cancel')
    })
    register('output', 'Read a page of public assistant text for one task.', { taskId: string, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 4096 } }, ['taskId'], service.output)
    register('status', 'List current tasks or inspect any ID. resourceAudit pages lease history and metrics.', {
      resourceAudit: { type: 'boolean' }, offset: { type: 'integer', minimum: 0 },
      taskId: string, timeoutSeconds: { type: 'number', minimum: 0, maximum: 120, default: 0 },
    }, [], async (agent, args) => {
      if (teamOn(settings.persistentTeam)) {
        full.inspectOnce(agent.session, args.resourceAudit ? 'audit/' + (args.offset ?? 0) : 'task/' + (args.taskId ?? ''))
      }
      if (args.resourceAudit) return service.audit(agent, args)
      // A team status request reads the committed snapshot. Only lifecycle
      // events and scheduler wakeups advance work, never a model's status loop.
      if (teamOn(settings.persistentTeam)) return locked(agent.session.id, async () => {
        const tree = await guard(agent, { quiet: true })
        return args.taskId ? summary(find(tree, args.taskId), true) : { tasks: snapshot(tree) }
      })
      if (!args.timeoutSeconds || full.status(agent.session.id)) return args.taskId ? service.get(agent, args.taskId) : { tasks: await service.list(agent) }
      const result = await service.wait(agent, args)
      return args.taskId ? result : { tasks: result }
    })
    register('batch', 'Status defaults to active batch. History lists archives. Close after settlement to free 32 slots.', {
      action: { type: 'string', enum: ['status', 'close', 'history'] }, batchId: string, offset: { type: 'integer', minimum: 0 },
    }, ['action'], (agent, args) => service.batch(agent, args), { quiet: true })
    registerPublicTool(tools(), {
      name: 'pstack_resource',
      description: 'Acquire only the named pools needed together (default all), one unit per pool. Use only returned IDs after acquired. Busy grants nothing. Stop operations and release with leaseId immediately after this step.',
      parameters: { type: 'object', additionalProperties: false, required: ['action'], properties: {
        action: { type: 'string', enum: ['acquire', 'release'] }, pools: { type: 'array', minItems: 1, items: string }, leaseId: string,
        timeoutSeconds: { type: 'number', minimum: 0, maximum: 120, default: 90 },
      } },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }] },
      execute: resource,
    }, agent => {
      if (!isAgent(agent)) return false
      const job = resourceJob(agent)
      if (!job?.goalId && !(runtime.canList?.(agent.session) ?? runtime.isActive(agent.session))) return false
      if (!job || job.nativeLite || job.routing || job.clarifying) return false
      const tree = trees.get(job.coordinatorSessionId)
      return !tree || tree.data.tasks.some(task => task.id === job.taskId && task.sessionId === job.sessionId && LIVE.has(task.status))
    })
  }
  if (runtime?.enabled) {
    const native = standardWorkers(ctx, runtime, optimizer, shutdown.signal, settings)
    ctx.on?.('tools/change', optimizer.pool.scheduleScan)
    ctx.on?.('session/disposed', session => {
      const current=sessions()?.get?.(session.id)
      if(current&&current!==session)return
      if(!runtime.units)units.native(session,'disposed')
      const unit=units.get(session.id)
      if(unit&&terminal(unit.status))units.forget(session.id)
      else if(unit?.parentId){
        const owner=trees.get(unit.parentId)?.data.tasks.find(t=>t.id===unit.taskId&&t.sessionId===session.id)
        if(owner)disposedUnits.add(owner)
      }
      native.dispose(session)
      full.resetPhase(session)
      optimizer.dispose(session)
      optimizer.pool.release(session)
    })
    const attach = (agent: Agent) => {
      if (agent.session.header?.origin === 'subagent') return native.attach(agent)
      restrictWorker(agent)
      const job = assignment(agent.session)
      if (job?.goalId) preparePrompt(agent, job)
    }
    ctx.on?.('agent/created', ({ agent }) => attach(agent))
    for (const agent of ctx.get('agents')?.list?.() ?? []) {
      if (agent.session?.header && (agent.session.header.origin === 'subagent' || assignment(agent.session)?.goalId)) attach(agent)
    }
    // A worker restored during hot reload may already have an agent.
    const installWorkerFilter = () => ctx.on?.('agent/pre-step', async (payload, next) => {
      const worker = native.get(payload.agent.session)
      const job = worker ? undefined : assignment(payload.agent.session)
      if ((worker || job) && settings.disabledProviders?.length) {
        const provider = (payload.modelSelection ?? payload.agent.model?.current?.())?.provider
        if (provider && settings.disabledProviders.includes(provider)) throw new Error(`pStack 子会话渠道 ${provider} 已禁用。`)
      }
      if (worker) {
        const decision=await native.step(payload,next)
        if(decision.kind==='enter'&&budget){
          const session=payload.agent.session
          await budget.acquire('models',session.id)
          if(native.get(session)!==worker){budget.end(session.id);return {kind:'reject'}}
        }
        return decision
      }
      if (job?.goalId) await load(job.coordinatorSessionId)
      restrictWorker(payload.agent)
      if (!job?.goalId) {
        const root = payload.agent.session
        const goals = trees.get(root.id)?.data.goals
        if (!job && payload.step === 1 && goals?.length && visible(payload.agent))
          pruneCoordinator(ctx, root, goals)
        const decision = await next()
        if (decision.kind !== 'enter' || !visible(payload.agent, true, full.preview(payload.agent.session))) return decision
        const messages = decision.messages.filter(m => m.source?.kind !== 'skill-catalog').map(m => {
          const source = m.source
          if (source?.kind !== 'skill-invocation' || source.form !== 'instructions' ||
              !source.name || !['pstack', ...(settings.aliases ?? [])].includes(source.name)) return m
          // Preserve the invocation identity for mode activation and replay.
          return { ...m, content: [{ type: 'text', text: settings.teamDeliveryMode==='owner'?'Full coordinator. Preserve the original request. Assign independently deliverable outcomes and observable criteria only. Never implement, poll or prescribe internal steps.':'Full pstack coordinator. Follow the current phase instructions. Forward every new request unchanged. Never classify or solve it yourself.' }] }
        })
        return { ...decision, messages }
      }
      const tree = trees.get(job.coordinatorSessionId)
      const task = tree?.data.tasks.find(t => t.id === job.taskId && t.sessionId === payload.agent.session.id)
      const selected = payload.modelSelection ?? payload.agent.model?.current?.()
      if (task && selected?.provider && selected.model) task.model = selected.provider + '/' + selected.model
      let correction: string | undefined
      const policy=tree?.data.goals?.find(g=>g.id===task?.goalId&&g.revision===task?.revision)?.business?.delivery
      const limits=effectiveLimits(settings.stageLimits,policy?.limits)
      if (tree && task && (settings.stageLimits||policy) && RUNNING.has(task.status)) {
        const usage = stageUsage(taskEvents(payload.agent.session, task))
        task.stageUsage = usage
        correction = job.nativeLite ? undefined : usage.recovery
        const reason = task.finalAttempt?.reason ?? stopReason(usage, task, limits)
        // One bounded delivery step on repeated tool failures only. Hard ceilings,
        // cancellations, approval holds and explicit stop requests always win.
        if (reason && !task.stopReason && !task.finalAttempt && !task.report && !task.park && !task.paused &&
            !job.nativeLite && task.mode === 'lite' && task.role === 'worker' && task.taskType === 'research' &&
            !stopReason({ ...usage, failures: {} }, task, limits)) {
          const index = evidenceIndex(payload.agent.session, task)
          if (index.length || task.checks?.some(c => c.passed)) {
            await locked(job.coordinatorSessionId, async () => {
              if (!RUNNING.has(task.status) || task.stopReason || task.park || task.paused || task.report ||
                  assignment(payload.agent.session)?.taskId !== task.id) return
              task.evidenceIndex = index
              task.finalAttempt = { reason, at: Date.now() }
              await save(tree)
            })
            if (!task.finalAttempt) return { kind: 'reject' }
            const decision = await optimizer.preStep(payload, async () => full.filterSkills(payload.agent, await next()), task)
            if (decision.kind === 'enter') await budget?.acquire('models',payload.agent.session.id)
            if (decision.kind !== 'enter') return decision
            return { ...decision, messages: [...decision.messages, { id: randomUUID(), role: 'user',
              source: { kind: 'pstack-audit', form: 'notice', summary: '仅提交已有证据' },
              content: [{ type: 'text', text: 'Final step. Only pstack_work report BLOCKED with completed evidence and gaps, or PARTIAL with valid stages. No other calls.' }] }] }
          }
        }
        if (reason) {
          await locked(job.coordinatorSessionId, async () => {
            if (!RUNNING.has(task.status) || assignment(payload.agent.session)?.taskId !== task.id) return
            if (!task.report) task.evidenceIndex = evidenceIndex(payload.agent.session, task)
            task.stageUsage = usage
            task.stopReason = reason
            task.verdict = 'BLOCKED'
            await save(tree)
          })
          return { kind: 'reject' }
        }
      }
      const decision = await optimizer.preStep(payload, async () => full.filterSkills(payload.agent, await next()), task)
      if (decision.kind === 'enter' && task && budget) {
        const session = payload.agent.session
        await budget.acquire('models',session.id)
        if (!RUNNING.has(task.status) || task.paused || assignment(session)?.taskId !== task.id) {
          budget.end(session.id)
          return {kind:'reject'}
        }
      }
      if (decision.kind === 'enter' && task?.parallelId) {
        const goal = tree?.data.goals?.find(g => g.id === task.goalId && g.revision === task.revision)
        const unread = goal && unreadNotice(goal, task)
        if (unread) decision.messages = [...decision.messages, { id: randomUUID(), role: 'user',
          source: { kind: 'pstack-audit', form: 'notice', summary: '协作消息' },
          content: [{ type: 'text', text: unread }] }]
      }
      if (decision.kind === 'enter' && correction) {
        decision.messages = [...decision.messages, { id: randomUUID(), role: 'user',
          source: { kind: 'pstack-audit', form: 'notice', summary: '工具调用修正' },
          content: [{ type: 'text', text: correction }] }]
      }
      const limit = limits.acceptanceRounds
      if (decision.kind === 'enter' && task?.role === 'acceptance' && limit) {
        const remaining = limit - (task.priorRounds ?? 0) - (task.stageUsage?.rounds ?? 0)
        if (remaining <= 4 || remaining === 8) return { ...decision, messages: [...decision.messages, {
          id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice', summary: '验收剩余轮次' },
          content: [{ type: 'text', text: 'Acceptance replies left including this one: ' + remaining +
            (remaining === 8 ? '. Focus on missing evidence only. Reserve three replies for report, verify and closeout.' :
              '. Finish report, verify and closeout now. If proof is missing report BLOCKED with gaps. No extra rounds.') }],
        }] }
      }
      return decision
    }, { prepend: true })
    // Run outside other prepended context contributors even if loaded later.
    const early = installWorkerFilter()
    ctx.on?.('ready', () => {
      syncArchives()
      if (typeof early === 'function') {
        early()
        installWorkerFilter()
      }
      optimizer.pool.scheduleScan()
    })
  }
  const trackActivity = activityRecorder()
  if (runtime?.enabled) ctx.on?.('session/event', (session, event) => {
    if (event.type === 'step/end' || event.type === 'turn/end' || event.type === 'assistant/message')
      budget?.end(session.id,event.type === 'assistant/message')
    optimizer.pool.event(session, event)
    full.observeIntake(session, event)
    if (event.type === 'turn/end') optimizer.release(session)
    if(!runtime.units&&(event.type==='turn/end'||event.type==='turn/start')&&event.surfaceOp?.op!=='replace'&&session.isOwnSeq?.(event.seq)!==false)
      units.native(session,event.type==='turn/end'?'end':'start')
    if (event.type === 'turn/end' && event.data?.reason?.kind === 'aborted') {
      // Never block the synchronous turn/end dispatch; the cascade is async.
      // Fall through so a worker's own abort still wakes its coordinator.
      if (!trees.get(session.id)?.data.goals?.length) void cancelTreeOnAbort(session)
    }
    let job
    try {
      job = cachedAssignment(session.id) ?? (event.type === 'turn/end' ? assignment(session) : null)
    } catch (error) {
      // A malformed worker record must never break event dispatch.
      ctx.logger?.warn?.(`workspace task worker record invalid: ${message(error)}`)
      return
    }
    if (!job) return
    const active = trees.get(job.coordinatorSessionId)?.data.tasks.find(t => t.id === job.taskId && t.sessionId === session.id)
    if (active?.parallelId) trackActivity(active, event, job.cwd)
    if (event.type === 'turn/end') {
      syncArchives(job.coordinatorSessionId)
    }
    if (event.type === 'assistant/message') {
      const task = trees.get(job.coordinatorSessionId)?.data.tasks.find(t => t.id === job.taskId && t.sessionId === session.id)
      const progress = event.data.message?.content?.filter(p => p.type === 'text').map(p => p.text).join('')
      if (task && !task.reportError && progress && !capabilityNeeds(progress)) task.progress = progress.slice(-500)
    }
  })
  runtime?.attachWorkspaceTasks?.(service)
  for (const session of sessions()?.list?.() ?? []) {
    if (!SAFE_ID.test(session.id) || session.header?.parentSession) continue
    const cwd = cwdOf(session)
    if (cwd && existsSync(join(cwd, '.pstack', 'workspace-tasks', session.id + '.json'))) {
      restoring.set(session.id, cwd)
      void load(session.id, { quiet: true }).catch(error => warn(message(error)))
    }
  }
  ctx.effect?.(() => () => shutdown.abort(new Error('pstack task service unloaded')))
  return service
}
