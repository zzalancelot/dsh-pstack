import { discussing } from './requirements.mjs'
import { registerSessionArchives } from './session-archives.mjs'
import { validLease } from './workspace-leases.mjs'
import { isAgent, isTaskStatus } from './workspace-state.mjs'
import type { Agent, Session, SessionEvent, SessionState, Task, Tree, Workspace } from './workspace-domain.mjs'
import type { Assignment, TaskExecution, TaskInput, WorkspaceContext, WorkspaceRuntime, WorkspaceSettings } from './workspace-services.mjs'
import { errorMessage as message, isRecord, isSessionId, isWorkerMode } from '../shared/contracts.mjs'

interface LoadOptions { quiet?: boolean }
interface WriteArgs { file_path?: string, path?: string }
interface CreateInput {title: string, prompt: string, writeScopes?: string[], preemptiveFiles?: string[] | undefined, resourcePools?: Task['resourcePools']}
type Store = {path: string, data: object}
function isAssignment(info: unknown, sessionId: string): info is Assignment {
  return isRecord(info) && info.sessionId === sessionId && isSessionId(info.coordinatorSessionId) &&
    typeof info.cwd === 'string' && typeof info.taskId === 'string' &&
    Array.isArray(info.writeScopes) && info.writeScopes.every(path => typeof path === 'string') &&
    (info.mode === undefined || isWorkerMode(info.mode))
}
function isWorkspace(data: unknown, id: string): data is Workspace {
  return isRecord(data) && data.version === 1 && data.coordinatorSessionId === id && typeof data.enabled === 'boolean' &&
    Array.isArray(data.tasks) && data.tasks.every((task: unknown) => isRecord(task) &&
      typeof task.id === 'string' && isTaskStatus(task.status) &&
      (task.resourceLease == null || validLease(task.resourceLease)) &&
      (task.mode === undefined || isWorkerMode(task.mode))) &&
    typeof data.nextId === 'number' && Number.isSafeInteger(data.nextId) && data.nextId >= 1
}
import { capabilityNeeds } from './capability-pool.mjs'
import { evidenceIndex, partialOutput } from './workspace-evidence.mjs'
import { rejectedText } from './report-coverage.mjs'
import { stageUsage, stopReason } from './stage-limits.mjs'
import { standardWorkers } from './standard-workers.mjs'
import { isolateHistory } from './worker-history.mjs'
import { createWorkerOptimizer } from './worker-optimizer.mjs'
import { requiredSuites } from './workspace-checks.mjs'
import { goalSessionId, workerPolicy, workerProtocol, lookup } from './workspace-goals.mjs'
import { fullService } from './workspace-full.mjs'
import { createTaskLifecycle, taskEvents, LIVE, RUNNING, SAFE_ID, TERMINAL, occupied, unfinished, unpausedWork } from './workspace-lifecycle.mjs'
import { createTaskScheduler } from './workspace-scheduler.mjs'
import { allTasks, checkCapacity, find, manageBatch, recovered, recovery, restoreBatches, snapshot, summary } from './workspace-batches.mjs'
import { projectFingerprint } from './project-checks.mjs'
import { createResourceScheduler, recoverWaiter, resourceMetrics, resourceIssue, resourceLabel, resourcePools, filePool } from './workspace-resources.mjs'
import { registerPublicTool } from './tool-surface.mjs'
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises'
import { existsSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join, dirname, isAbsolute, normalize, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { appendModeInstruction } from './mode-command.mjs'

const SWITCH_LOCK_REASON = '任务执行中，暂不能切换多会话任务模式'
const UNKNOWN_SWITCH_REASON = '执行状态暂不可确认，暂不能切换多会话任务模式'
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
function scopes(values: unknown = []) {
  if (!Array.isArray(values)) throw new Error('writeScopes must be an array')
  return [...new Set(values.map(value => {
    if (typeof value !== 'string' || !value.trim() || isAbsolute(value) || value.includes('\\') || value.includes('\0') ||
      value.split('/').includes('..')) throw new Error('writeScopes must contain relative paths within the workspace')
    const path = normalize(value).replace(/\/$/, '').normalize('NFC')
    if (!path || path === '.' || /^(?:\.git|\.pstack)(?:\/|$)/i.test(path)) throw new Error('Specify a module path within the workspace')
    return path
  }))]
}
// A preemptive file is an exact writeScopes entry that becomes an implicit
// exclusive resource pool, so same-file edits serialize only at the edit step.
// It must name an exact file path, never a directory: an existing directory or
// an explicit trailing slash is rejected, while a missing path stays allowed so
// a file created later in the task can still be guarded by its lease.
function existingDirectory(cwd: string, path: string) {
  if (!cwd) return false
  try { return statSync(resolve(cwd, path)).isDirectory() } catch { return false }
}
function preemptiveFiles(values: unknown = [], writeScopes: string[] = [], cwd: string) {
  if (values === undefined) return undefined
  if (!Array.isArray(values)) throw new Error('preemptiveFiles must be an array')
  const files = [...new Set(values.map(value => {
    if (typeof value !== 'string' || !value.trim() || isAbsolute(value) || value.includes('\\') || value.includes('\0') ||
      value.split('/').includes('..')) throw new Error('preemptiveFiles must contain relative paths within the workspace')
    if (value.endsWith('/')) throw new Error(`preemptiveFiles must name exact file paths without a trailing slash: ${value}`)
    const path = normalize(value).replace(/\/$/, '').normalize('NFC')
    // resourcePools() trims identifiers, so a leading/trailing-space file name
    // would produce a lease whose pool name no longer equals the untrimmed name
    // writeDenial() compares. Check the normalized name, not just the raw input:
    // `report.txt /.` passes a raw trim but normalizes to a trailing-space name.
    if (path !== path.trim()) throw new Error(`preemptiveFiles must not have leading or trailing whitespace: ${value}`)
    if (!path || path === '.' || /^(?:\.git|\.pstack)(?:\/|$)/i.test(path)) throw new Error('Specify a module path within the workspace')
    return path
  }))]
  for (const file of files) {
    if (!writeScopes.includes(file)) throw new Error(`preemptiveFiles must be exact writeScopes entries: ${file}`)
    if (existingDirectory(cwd, file)) throw new Error(`preemptiveFiles must name exact files, not directories: ${file}`)
  }
  return files
}
// Merge each preemptive file into an implicit file:<path> pool with any explicit
// resourcePools. resourcePools() keeps the duplicate-name/candidate validation.
function mergedResourcePools(preemptive: string[] = [], explicit: Task['resourcePools']) {
  const implicit = preemptive.map(filePool).map(name => ({ name, candidates: [name] }))
  const combined = [...implicit, ...(explicit ?? [])]
  return combined.length ? resourcePools(combined) : undefined
}
const taskLabels: Record<string, string> = { queued: '排队中', starting: '启动中', cancelling: '停止中', running: '执行中', waiting: '等待输入' }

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
  function syncHold(tree: Tree) {
    if (tree.data.tasks.some(unfinished)) runtime.retain?.(tree.session, 'workspace-tasks')
    else runtime.release?.(tree.session, 'workspace-tasks')
  }
  const shutdown = new AbortController()
  const syncArchives = registerSessionArchives(ctx, shutdown.signal)
  function coordinatorMode(session: Session): boolean | 'full' {
    if (visible({ session }, true, full.preview(session))) return 'full'
    return !!runtime?.canList?.(session) || !!runtime?.isActive?.(session)
  }
  const optimizer = createWorkerOptimizer(ctx, shutdown.signal, undefined, coordinatorMode)
  // A paused or terminal task releases whatever scope or scheduler slot it held,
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
  const releasedIds = (tasks: Task[]) => new Set(tasks.filter(task => task.paused || TERMINAL.has(task.status)).map(task => task.id))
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
  const workers = new Map<string, Assignment>()
  const restricted = new WeakMap<Agent, {context: Assignment['context'], dispose: () => void}>()
  const taskTools = ['create', 'control', 'output', 'status', 'batch'].map(name => 'pstack_task_' + name)
  function restrictWorker(agent: Agent) {
    if (!agent?.ctx || agent.ctx === ctx) return
    const job = assignment(agent.session)
    const prior = restricted.get(agent)
    if (!job || (prior && prior.context === job.context)) return
    const scoped = agent.ctx.get?.('tools')
    if (typeof scoped?.restrict !== 'function') return
    const policy = job.context?.policy
    const deny = [...taskTools]
    if (job.goalId) {
      deny.push('skill', 'cua_run_code', 'purge_apply', 'purge_status', 'purge_revert', 'plugin_manager',
        'workflow', 'create_goal', 'get_goal', 'update_goal', 'web_search', 'web_fetch',
        'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view', 'job_kill', 'job_list', 'job_output')
      if (job.mode === 'lite') deny.push('subagent', 'subagent_fork', 'spawn_agent', 'list_agents', 'send_message', 'wait_agent', 'list_subagent_models')
    }
    if (policy?.readOnly) deny.push('write', 'edit', 'write_file', 'edit_file', 'apply_patch', 'pstack_implement')
    if (policy?.noDelegation) deny.push('subagent', 'subagent_fork', 'spawn_agent', 'workflow', 'pstack_delegate', 'pstack_subagent', 'pstack_implement')
    const dispose = scoped.restrict({ deny: [...new Set(deny)] })
    prior?.dispose?.()
    restricted.set(agent, { context: job.context, dispose })
  }
  function assignment(session: Session) {
    if (!session || !SAFE_ID.test(session.id)) return null
    const known = workers.get(session.id)
    if (known) return known
    const cwd = cwdOf(session)
    if (!cwd) return null
    const from = session.header?.cwd
    const file = join(from && from !== cwd && existsSync(join(from, '.pstack', 'task-sessions', session.id + '.json')) ? from : cwd,
      '.pstack', 'task-sessions', session.id + '.json')
    if (!existsSync(file)) return null
    const info: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!isAssignment(info, session.id)) throw new Error('Invalid worker session record')
    info.auditLog = `.pstack/task-sessions/${session.id}.tsv`
    workers.set(session.id, info)
    return info
  }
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
    let recoveredQueue = false
    for (const task of data.tasks) {
      if (recoverWaiter(task)) recoveredQueue = true
      if (task.status === 'queued' && task.shared !== true && task.prompt) {
        task.status = 'failed'
        task.error = 'Legacy queued worktree task requires an explicit shared-directory retry'
      }
    }
    const tree: Tree = { data, path, cwd, session, history: new Map(), archivedSessions: new Set() }
    seenReleased.set(tree, persistedReleased)
    const migrated = await restoreBatches(tree, persist)
    if (recoveredQueue || migrated) await save(tree)
    // A quiet load (read-only batch status/close) must observe the tree without
    // waking queued workers; scheduling then happens only on a real operation.
    if (data.enabled && (data.goals?.some(g => !['verified','cancelled'].includes(g.status)) ||
        (!options.quiet && data.tasks.some(t => (t.status === 'queued' && t.shared) || t.resourceLease)))) wake(id)
    resources.publish(tree, data.tasks)
    trees.set(id, tree)
    restoring.delete(id)
    syncHold(tree)
    return tree
  }
  async function prepare(tree: Store) {
    await mkdir(dirname(tree.path), { recursive: true })
    const temporary = `${tree.path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(tree.data, null, 2) + '\n', { mode: 0o600 })
      return temporary
    } catch (error) {
      try { unlinkSync(temporary) } catch { /* The write may not have created a file. */ }
      throw error
    }
  }
  async function persist(tree: Store) {
    const temporary = await prepare(tree)
    try { await rename(temporary, tree.path) }
    catch (error) {
      try { unlinkSync(temporary) } catch { /* Preserve the original persistence error. */ }
      throw error
    }
  }
  async function save(tree: Tree) {
    const canonical = trees.get(tree.session?.id) ?? tree
    const data = tree.data
    for (const goal of data.goals ?? []) goal.sessionId ??= goalSessionId(data, goal)
    const before = seenReleased.get(canonical) ?? releasedIds(data.tasks)
    await persist(tree)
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
    if (!state || typeof state !== 'object' || Array.isArray(state) || typeof state.running !== 'boolean'
      || (state.queue !== null && !Array.isArray(state.queue))
      || (state.pendingInput !== null && !Array.isArray(state.pendingInput))) throw new Error('Session state snapshot is invalid or unavailable')
    return state
  }
  const stateOf = (id: string) => bounded(async signal => {
    const current = controller()
    if (typeof current?.state !== 'function') throw new Error('Coordinator state service unavailable')
    return validateState(await current.state({ sessionId: id }, signal))
  })
  const warn = (text: string) => ctx.logger?.warn?.(text)
  const resources = createResourceScheduler(save, shutdown.signal, locked, trees, withCwdLock, warn)
  const lifecycle = createTaskLifecycle({ controller, sessions, runtime, shutdown, bounded, stateOf, isEnabledNow,
    workspaceRegistry: () => ctx.get('workspaceRegistry'),
    ownsWorker(tree, task, session) {
      const job = assignment(session)
      return cwdOf(session) === tree.cwd && job?.coordinatorSessionId === tree.session.id &&
        job.cwd === tree.cwd && job.taskId === task.id && job.goalId === task.goalId
    },
    prepareWorker, locked, save, resources, trees, load, excluded, warn })
  const { abortRequested, cancelTreeOnAbort, cancelTask, observeAll, writing, pinWrite } = lifecycle
  const { schedule, refresh, wake, wakePeers: schedulerWakePeers } = createTaskScheduler({ concurrency, lifecycle, save, locked, trees, visible,
    signal: shutdown.signal, warn, advance: tree => full.advance(tree), withCwdLock })
  wakePeers = schedulerWakePeers
  // The session owns the environment. Rebinding a task replaces its grants,
  // plan and evidence without copying any of them into the shared context.
  function workerContext(tree: Tree, task: Task) {
    const goal = lookup(tree, task.goalId)
    const policy = workerPolicy(goal, task)
    const protocol = workerProtocol(task, policy, goal.recentExchanges)
    const prior = workers.get(task.sessionId ?? '')
    if (prior?.context?.protocolVersion === 2 && prior.context.protocol === protocol &&
        JSON.stringify(prior.context.policy) === JSON.stringify(policy) &&
        JSON.stringify(prior.context.constraints) === JSON.stringify(goal.constraints) &&
        prior.goalId === task.goalId && prior.coordinatorSessionId === tree.session.id &&
        prior.role === task.role && prior.mode === task.mode && prior.cwd === tree.cwd &&
        prior.context.taskType === task.taskType) return prior.context
    return {
      taskType: task.taskType, protocolVersion: 2,
      policy, protocol, constraints: goal.constraints, capabilities: task.capabilities,
      instructions: ['worker.md', 'SKILL.md'].map(file => fileURLToPath(new URL('../assets/' + file, import.meta.url))),
    }
  }
  async function updateWorker(tree: Tree, task: Task) {
    if (!task.sessionId) throw new Error('Worker session unavailable')
    const previous = workers.get(task.sessionId ?? '')
    const info: Assignment = { routing: task.routing === 'pending', clarifying: discussing(task), sessionId: task.sessionId, coordinatorSessionId: tree.session.id, taskId: task.id,
      reportVersion: task.report?.version, acceptanceLevel: task.acceptanceLevel, sandboxOverride: task.sandboxOverride,
      allowPurge: lookup(tree, task.goalId).allowPurge === true,
      optimization: previous ? previous.optimization : optimizer.profile(),
      goalId: task.goalId, role: task.role, mode: task.mode, context: workerContext(tree, task), cwd: tree.cwd, writeScopes: task.writeScopes,
      resourcePools: task.resourcePools, baseline: task.baseline, auditLog: task.auditLog }
    const path = join(tree.cwd, '.pstack', 'task-sessions', task.sessionId + '.json')
    await persist({ path, data: info })
    workers.set(task.sessionId, info)
  }
  const full = fullService({ ctx, settings, resolveSession, pool: optimizer.pool, runtime, tools, guard, assignment, load, locked, save, schedule, wake, trees,
    visible, scopes, cancelTask, stopTasks: lifecycle.stopTasks, stateOf, controller, signal: shutdown.signal, writing, updateWorker, warn, withCwdLock, wakePeers })

  function preparePrompt(agent: Agent, job: Assignment) {
    optimizer.prepare(agent, job.optimization, job.allowPurge,
      () => full.promptContext(agent.session), job)
  }

  function applyWorkerSandbox(session: Session, readOnly: boolean, marker?: number) {
    const events = session.snapshotEvents()
    const policy = (e: SessionEvent) => e.type === 'sandbox/mode' || e.type === 'permission/preset'
    const last = events.findLastIndex(policy)
    const mode = events[last]?.type === 'sandbox/mode' && events[last]?.data.mode
    if (readOnly && mode !== 'read-only') {
      session.append('sandbox/mode', { mode: 'read-only' })
      const updated = session.snapshotEvents()
      if (mode) return updated.at(-1)?.seq ?? updated.length - 1
      return
    }
    // A subsequent host policy change invalidates our override. Restore only
    // the preceding host mode, never a mode supplied by workspace metadata.
    if (mode !== 'read-only' || marker !== (events[last]?.seq ?? last)) return
    if (readOnly) return marker
    const before = events.slice(0, last).findLast(policy)
    if (before?.type === 'sandbox/mode' && before.data.mode)
      session.append('sandbox/mode', { mode: before.data.mode })
    return undefined
  }

  async function prepareWorker(tree: Tree, task: Task, stopped: () => boolean) {
    if (!task.sessionId) throw new Error('Worker session unavailable')
    if (task.goalId) {
      if ((task.role === 'worker' || task.assessment) && lookup(tree, task.goalId).acceptanceLevel === 'L1')
        task.initialFingerprint ??= await projectFingerprint(tree.cwd, task.auditLog, task.writeScopes)
      if (task.role === 'acceptance') {
        task.mandatorySuites = task.reportsOnly ? [] : await requiredSuites(tree.cwd)
        const files: [string, string][] = []
        task.baseline = { fingerprint: await projectFingerprint(tree.cwd, task.auditLog, undefined, files), files, capturedAt: Date.now() }
      }
      if (stopped()) return
      const { agent } = await controller().resolveAgent(task.sessionId)
      validateSession(agent?.session, task.sessionId)
      if (!agent) throw new Error('Worker session unavailable')
      if (stopped()) return
      if (cwdOf(agent.session) !== tree.cwd) throw new Error('Worker workspace changed')
      if (task.continueFrom) {
        const prior = assignment(agent.session)
        if (prior && (prior.coordinatorSessionId !== tree.session.id || prior.goalId !== task.goalId ||
            ![task.previousStageId ?? task.continueFrom, task.id].includes(prior.taskId)))
          throw new Error('Worker session belongs to another assignment')
      }
      const prior = workers.get(task.sessionId ?? '')
      const previous = prior?.context
      const followUp = task.previousStageId && !task.continueFrom && lookup(tree, task.goalId).followUpOf
      const isolated = !followUp && task.role !== 'analyst' && isolateHistory(ctx, agent.session, task)
      task.permissionMode ??= settings.workerPermissions === 'ask' || settings.workerPermissions === 'strict' ? settings.workerPermissions : 'inherit'
      const latestMode = (session: Session) => {
        const last = session.snapshotEvents?.().findLast(e => e.type === 'sandbox/mode' || e.type === 'permission/preset')
        return last?.type === 'sandbox/mode' ? last.data.mode : undefined
      }
      // Never set a more permissive host mode. A parent restriction is a
      // ceiling, not a grant. Keep the child's own host policy if stricter.
      const ceiling = latestMode(tree.session)
      if (ceiling === 'read-only') task.parentReadOnly = true
      const readOnly = workerPolicy(lookup(tree, task.goalId), task).readOnly
      task.sandboxOverride = applyWorkerSandbox(agent.session, readOnly, prior?.sandboxOverride)
      if (ceiling === 'workspace-write' && latestMode(agent.session) === 'danger-full-access') {
        agent.session.append('sandbox/mode', { mode: 'workspace-write' })
        await sessions()?.flush?.(agent.session)
      }
      await updateWorker(tree, task)
      restrictWorker(agent)
      const job = assignment(agent.session)
      if (!job?.context) throw new Error('Worker context unavailable')
      const context = job.context
      if (task.routing === 'pending') {
        const events = agent.session.snapshotEvents()
        task.intakeStart = (events.at(-1)?.seq ?? events.length - 1) + 1
      }
      if (task.mode === 'standard') {
        appendModeInstruction(agent.session, 'pstack', 'Standard /pstack')
      }
      if (readOnly || prior?.sandboxOverride != null || task.mode === 'standard') await sessions()?.flush?.(agent.session)
      // Do not assume a previously queued prompt was accepted into model history.
      const retained = !isolated && previous === context && agent.session.snapshotEvents().some(e =>
        (!agent.session.surface?.nodes || agent.session.surface.nodes.includes(e.seq)) &&
        e.type === 'user/message' && e.data?.source?.kind === 'user' &&
        e.data.content?.some(part => part.text?.startsWith(context.protocol + '\n')))
      preparePrompt(agent, job)
      return { protocol: context.protocol, retained }
    }
    const info: Assignment = { sessionId: task.sessionId, coordinatorSessionId: tree.session.id, taskId: task.id,
      cwd: tree.cwd, writeScopes: task.writeScopes, preemptiveFiles: task.preemptiveFiles, auditLog: task.auditLog, resourcePools: task.resourcePools }
    const files: [string, string][] = []
    const fingerprint = await projectFingerprint(tree.cwd, task.auditLog, task.writeScopes, files)
    if (stopped()) return
    info.baseline = { capturedAt: Date.now(), fingerprint, files }
    workers.set(task.sessionId, info)
    const directory = join(tree.cwd, '.pstack', 'task-sessions')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, task.sessionId + '.json'), JSON.stringify(info) + '\n', { flag: 'wx', mode: 0o600 })
    if (stopped()) return
    const resolved = await controller().resolveAgent(task.sessionId)
    if (stopped()) return
    const agent = resolved?.agent
    validateSession(agent?.session, task.sessionId)
    if (!agent) throw new Error('Worker session unavailable')
    if (cwdOf(agent.session) !== tree.cwd) throw new Error('Worker directory differs from the coordinator workspace')
    restrictWorker(agent)
    appendModeInstruction(agent.session, 'pstack', `Enter /pstack for shared module ${task.id}. Use independent multi-agent collaboration. Only the coordinator can schedule sessions.`)
    await sessions()?.flush?.(agent.session)
    if (stopped()) return
    if (!runtime.isActive(agent.session)) throw new Error('Child pstack mode activation failed')
    return undefined
  }

  // UI reads and closeout must not dispatch queued work.
  async function observeAvailable(tree: Tree | null, id: string) {
    if (tree && !locks.has(id)) await locked(id, () => observeAll(tree))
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
  function visible(agent: { session: Session }, listing = false, preview = false) {
    try {
      const session = agent?.session
      if (!isEnabledNow() || !session || session.header?.origin === 'subagent' || session.header?.parentSession
        || (!(listing && preview) && !(listing && runtime.canList ? runtime.canList(session) : runtime.isActive(session)))) return false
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
      if (!tree?.data.enabled || tree.cwd !== job.cwd) throw new Error('Resource coordinator unavailable')
      const task = find(tree, job.taskId)
      if (args.action === 'release' && writing(task)) throw new Error('Wait for the active file write to finish before releasing its lease')
      const active = () => !abortRequested(tree) && RUNNING.has(task.status) && task.sessionId === exec.agent.session.id &&
        (!!job.goalId || runtime.isActive(exec.agent.session)) && cwdOf(exec.agent.session) === tree.cwd
      if (args.action === 'acquire' && !visible({ session: tree.session })) throw new Error('Resource coordinator inactive')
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
  const service = {
    assignment, full, optimizeWorkers: optimizer.optimize, scanCapabilities: optimizer.pool.scan,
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
    async withWriteLease<T>(session: Session, cwd: string, args: WriteArgs, execute: () => Promise<T>) {
      const job = assignment(session)
      if (!job?.goalId && !job?.preemptiveFiles?.length) return execute()
      const id = job.coordinatorSessionId
      const release = await locked(id, async () => {
        const tree = await load(id)
        const denial = service.writeDenial(session, cwd, args)
        if (denial) throw new Error(denial)
        if (!tree) throw new Error('Resource coordinator unavailable')
        const task = find(tree, job.taskId)
        if (task.sessionId !== session.id) throw new Error('Worker assignment mismatch')
        const target = relative(job.cwd, resolve(cwd, args.file_path ?? args.path ?? '')).normalize('NFC')
        if (job.goalId || job.preemptiveFiles?.some(file => target === file || target.startsWith(file + '/'))) {
          return pinWrite(tree, task, schedule)
        }
        return undefined
      })
      try { return await execute() } finally { release?.() }
    },
    writeDenial(session: Session, cwd: string, args: WriteArgs) {
      const job = assignment(session)
      if (!job) return
      const path = args?.file_path ?? args?.path
      if (typeof path !== 'string') return '共享工作区请使用带文件路径的 write 或 edit。'
      const target = relative(job.cwd, resolve(cwd, path)).normalize('NFC')
      const tree = trees.get(job.coordinatorSessionId)
      const task = tree?.data.tasks.find(item => item.id === job.taskId && item.sessionId === session.id)
      if (tree && (abortRequested(tree) || !task || !RUNNING.has(task.status))) return '当前任务未运行，禁止写入。'
      if (job.goalId && (job.context?.policy.readOnly || cwd !== job.cwd || !task?.granted || task.park || !task.writeScopes.length || task.role === 'acceptance')) return 'No active file grant'
      if (target === job.auditLog) return
      if (!target || target === '..' || target.startsWith('../') || isAbsolute(target) ||
        /^(?:\.git|\.pstack)(?:\/|$)/.test(target) ||
        (job.writeScopes.length && !job.writeScopes.some(scope => target === scope || target.startsWith(scope + '/')))) {
        return '文件超出当前会话分配的模块范围。'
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
      return workers.has(id) || (!!session && excluded(session))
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
      return { taskId: task.id, ...(rejected || partial ? { verified: false, status: 'UNVERIFIED' } : {}), text: text.slice(offset, offset + limit), nextOffset: text.length > offset + limit ? offset + limit : null }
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
          await refresh(tree)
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
    const register = (suffix: string, description: string, properties: object, required: string[], execute: (agent: Agent, args: TaskInput, callId: string) => Promise<unknown>, options: LoadOptions = {}) => registerPublicTool(tools(), {
      name: `pstack_task_${suffix}`, description,
      parameters: { type: 'object', properties, required, additionalProperties: false },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }] },
      async execute(args, exec) {
        await guard(exec.agent, options)
        exec.signal?.throwIfAborted()
        if (!full.phaseAllows(exec.agent.session, suffix)) throw new Error('Task operation unavailable during this phase')
        const value = await execute(exec.agent, args, exec.callId)
        if (suffix === 'create' || (suffix === 'control' && args.action === 'amend')) exec.concludeTurn?.()
        return value },
    }, agent => isAgent(agent) && visible(agent, true, full.preview(agent.session)) && full.phaseAllows(agent.session, suffix))
    register('create', 'Forward the user message unchanged. Reuse the worker for related requests. Call once and end at the receipt.', {
      followUpOf: { ...string, description: 'Same background: "last" for the preceding request, or an earlier Goal ID (G-1 etc.). Omit for independent work.' },
    }, [], (agent, args, id) => full.dispatch(agent, undefined, id, args.followUpOf))
    register('control', 'Manage a goal by goalId. Use amend with prompt to send new requirements back to the original analyst. Revise affected taskIds with a complete current prompt (replace obsolete instructions) and current criteria, decide a delegated approvalId with answer. Use taskId for individual controls.', {
      taskId: string, goalId: string, taskIds: { type: 'array', items: string }, approvalId: string, answer: string,
      prompt: string, criteria: { type: 'array', items: string },
      action: { type: 'string', enum: ['retry','cancel','cancel-goal','pause','resume','revise','amend','decide'] },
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
      if (args.resourceAudit) return service.audit(agent, args)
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
      if (!job || job.routing || job.clarifying) return false
      const tree = trees.get(job.coordinatorSessionId)
      return !tree || tree.data.tasks.some(task => task.id === job.taskId && task.sessionId === job.sessionId && LIVE.has(task.status))
    })
  }
  if (runtime?.enabled) {
    const native = standardWorkers(ctx, runtime, optimizer, shutdown.signal)
    ctx.on?.('tools/post-execute', async (exec, result, next) => {
      const decision = await next()
      if (exec.signal?.aborted || decision.kind !== 'accept' || 'value' in decision || result.isError ||
          !exec.agent || !['read','glob','grep'].includes(exec.name) || (!native.get(exec.agent.session) && !assignment(exec.agent.session)?.goalId)) return decision
      const content = decision.content ?? result.content
      if (!content?.some(p => p.type === 'text' && (p.text?.length ?? 0) > 4096)) return decision
      return full.readResult(exec, { ...decision, content }, native.get(exec.agent.session)?.task)
    }, { prepend: true })
    ctx.on?.('tools/change', optimizer.pool.scheduleScan)
    ctx.on?.('session/disposed', session => {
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
      if (native.get(payload.agent.session)) return native.step(payload, next)
      const job = assignment(payload.agent.session)
      if (job?.goalId) await load(job.coordinatorSessionId)
      restrictWorker(payload.agent)
      if (!job?.goalId) {
        const decision = await next()
        if (decision.kind !== 'enter' || !visible(payload.agent, true, full.preview(payload.agent.session))) return decision
        const messages = decision.messages.filter(m => m.source?.kind !== 'skill-catalog').map(m => {
          const source = m.source
          if (source?.kind !== 'skill-invocation' || source.form !== 'instructions' ||
              !source.name || !['pstack', ...(settings.aliases ?? [])].includes(source.name)) return m
          // Preserve the invocation identity for mode activation and replay.
          return { ...m, content: [{ type: 'text', text: 'Full pstack coordinator. Follow the current phase instructions. Forward every new request unchanged. Never classify or solve it yourself.' }] }
        })
        return { ...decision, messages }
      }
      const tree = trees.get(job.coordinatorSessionId)
      const task = tree?.data.tasks.find(t => t.id === job.taskId && t.sessionId === payload.agent.session.id)
      let correction: string | undefined
      if (tree && task && settings.stageLimits && RUNNING.has(task.status)) {
        const usage = stageUsage(taskEvents(payload.agent.session, task))
        task.stageUsage = usage
        correction = usage.recovery
        const reason = task.finalAttempt?.reason ?? stopReason(usage, task, settings.stageLimits)
        // One bounded delivery step on repeated tool failures only. Hard ceilings,
        // cancellations, approval holds and explicit stop requests always win.
        if (reason && !task.stopReason && !task.finalAttempt && !task.report && !task.park && !task.paused &&
            task.mode === 'lite' && task.role === 'worker' && task.taskType === 'research' &&
            !stopReason({ ...usage, failures: {} }, task, settings.stageLimits)) {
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
      if (decision.kind === 'enter' && correction) {
        decision.messages = [...decision.messages, { id: randomUUID(), role: 'user',
          source: { kind: 'pstack-audit', form: 'notice', summary: '工具调用修正' },
          content: [{ type: 'text', text: correction }] }]
      }
      const limit = settings.stageLimits?.acceptanceRounds ?? 20
      if (decision.kind === 'enter' && task?.role === 'acceptance' && limit) {
        const remaining = limit - (task.priorRounds ?? 0) - (task.stageUsage?.rounds ?? 0)
        if (remaining <= 4) return { ...decision, messages: [...decision.messages, {
          id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice', summary: '验收剩余轮次' },
          content: [{ type: 'text', text: 'Acceptance replies left including this one: ' + remaining +
            '. Finish report, verify and closeout now. If proof is missing report BLOCKED with gaps. No extra rounds.' }],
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
  if (runtime?.enabled) ctx.on?.('session/event', (session, event) => {
    optimizer.pool.event(session, event)
    full.observeIntake(session, event)
    if (event.type === 'turn/end') optimizer.release(session)
    if (event.type === 'turn/end' && event.data?.reason?.kind === 'aborted') {
      // Never block the synchronous turn/end dispatch; the cascade is async.
      // Fall through so a worker's own abort still wakes its coordinator.
      if (!trees.get(session.id)?.data.goals?.length) void cancelTreeOnAbort(session)
    }
    let job
    try {
      job = workers.get(session.id) ?? (event.type === 'turn/end' ? assignment(session) : null)
    } catch (error) {
      // A malformed worker record must never break event dispatch.
      ctx.logger?.warn?.(`workspace task worker record invalid: ${message(error)}`)
      return
    }
    if (!job) return
    if (event.type === 'turn/end') {
      syncArchives(job.coordinatorSessionId)
      wake(job.coordinatorSessionId)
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
