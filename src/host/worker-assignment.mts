import { writers } from './write-tools.mjs'
import { taskCwd } from './team-workspace.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isRecord, isSessionId, isWorkerMode } from '../shared/contracts.mjs'
import { appendModeInstruction, moduleEntry, workerEntry } from './mode-command.mjs'
import { projectFingerprint } from './project-checks.mjs'
import { discussing } from './requirements.mjs'
import { resumedFrom } from './worker-continuity.mjs'
import { isolateHistory } from './worker-history.mjs'
import { workerProtocol } from './workspace-brief.mjs'
import { requiredSuites } from './workspace-checks.mjs'
import type { Agent, Goal, Session, SessionEvent, Task, Tree } from './workspace-domain.mjs'
import { lookup, workerPolicy } from './workspace-policy.mjs'
import type { Assignment, WorkspaceContext, WorkspaceRuntime, WorkspaceSettings } from './workspace-services.mjs'
import { nextEventSeq, SAFE_ID } from './workspace-state.mjs'

interface AssignmentOptions {
  settings: WorkspaceSettings
  runtime: WorkspaceRuntime
  cwdOf(session: Session): string | undefined
  validateSession(session: Session | undefined, id: string): Session
  persist(record: {path: string, data: Assignment}): Promise<void>
  profile(): Assignment['optimization']
  preparePrompt(agent: Agent, job: Assignment): void
}

function isAssignment(info: unknown, sessionId: string): info is Assignment {
  return isRecord(info) && info.sessionId === sessionId && isSessionId(info.coordinatorSessionId) &&
    typeof info.cwd === 'string' && typeof info.taskId === 'string' &&
    Array.isArray(info.writeScopes) && info.writeScopes.every(path => typeof path === 'string') &&
    (info.mode === undefined || isWorkerMode(info.mode))
}

function isPolicyEvent(event: SessionEvent) {
  return event.type === 'sandbox/mode' || event.type === 'permission/preset'
}

function latestMode(session: Session) {
  const last = session.snapshotEvents?.().findLast(isPolicyEvent)
  return last?.type === 'sandbox/mode' ? last.data.mode : last?.data.preset
}

function applyWorkerSandbox(session: Session, readOnly: boolean, marker?: number) {
  const events = session.snapshotEvents()
  const last = events.findLastIndex(isPolicyEvent)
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
  const before = events.slice(0, last).findLast(isPolicyEvent)
  if (before?.type === 'sandbox/mode' && before.data.mode)
    session.append('sandbox/mode', { mode: before.data.mode })
  return undefined
}

function assignmentPath(cwd: string, sessionId: string) {
  return join(cwd, '.pstack', 'task-sessions', sessionId + '.json')
}

// One registry per plugin instance. Session restoration can read the
// assignment synchronously. Publishing a replacement follows persistence.
export function createWorkerAssignments(ctx: WorkspaceContext, options: AssignmentOptions) {
  const { settings, runtime, cwdOf, validateSession, persist, profile, preparePrompt } = options
  function checkProvider(agent: Agent) {
    const provider = agent.model?.current?.()?.provider
    if (provider && settings.disabledProviders?.includes(provider)) {
      throw new Error(`子会话默认渠道 ${provider} 已禁用，请更换 DSH 默认渠道或在 pStack 中重新启用。`)
    }
  }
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
    if (policy?.readOnly) deny.push(...writers, 'apply_patch', 'pstack_implement')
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
    const original = from && from !== cwd && assignmentPath(from, session.id)
    const file = original && existsSync(original) ? original : assignmentPath(cwd, session.id)
    if (!existsSync(file)) return null
    const info: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!isAssignment(info, session.id)) throw new Error('Invalid worker session record')
    info.auditLog = `.pstack/task-sessions/${session.id}.tsv`
    workers.set(session.id, info)
    return info
  }

  function ownsWorker(tree: Tree, task: Task, session: Session) {
    const job = assignment(session)
    return cwdOf(session) === taskCwd(tree,task) && job?.coordinatorSessionId === tree.session.id &&
      job.cwd === taskCwd(tree,task) && job.taskId === task.id && job.goalId === task.goalId
  }

  // The session owns the environment. Rebinding a task replaces its grants,
  // plan and evidence without copying any of them into the shared context.
  function workerContext(tree: Tree, goal: Goal, task: Task, prior?: Assignment) {
    const policy = workerPolicy(goal, task)
    const protocol = workerProtocol(task, policy, goal.recentExchanges)
    if (prior?.context?.protocolVersion === 2 && prior.context.protocol === protocol &&
        JSON.stringify(prior.context.policy) === JSON.stringify(policy) &&
        JSON.stringify(prior.context.constraints) === JSON.stringify(goal.constraints) &&
        prior.goalId === task.goalId && prior.coordinatorSessionId === tree.session.id &&
        prior.role === task.role && prior.mode === task.mode && prior.cwd === taskCwd(tree,task) &&
        prior.context.taskType === task.taskType) return prior.context
    return {
      taskType: task.taskType, protocolVersion: 2,
      policy, protocol, constraints: goal.constraints, capabilities: task.capabilities,
      instructions: task.routing === 'native' ? [] : ['worker.md', 'SKILL.md'].map(file => fileURLToPath(new URL('../assets/' + file, import.meta.url))),
    }
  }

  async function updateWorker(tree: Tree, task: Task) {
    if (!task.sessionId) throw new Error('Worker session unavailable')
    const previous = workers.get(task.sessionId)
    const goal = lookup(tree, task.goalId)
    const info: Assignment = {
      sessionId: task.sessionId, coordinatorSessionId: tree.session.id, cwd: taskCwd(tree,task),
      goalId: task.goalId, taskId: task.id, role: task.role, mode: task.mode,
      directWorker: !!task.delivery && task.role === 'worker',
      nativeLite: task.routing === 'native' && task.mode === 'lite' && task.role === 'worker',
      routing: task.routing === 'pending', clarifying: discussing(task),
      reportVersion: task.report?.version, acceptanceLevel: task.acceptanceLevel,
      sandboxOverride: task.sandboxOverride, allowPurge: goal.allowPurge === true,
      optimization: previous?.taskId===task.id && previous.goalId===task.goalId ? previous.optimization : profile(),
      context: workerContext(tree, goal, task, previous),
      writeScopes: task.writeScopes, resourcePools: task.resourcePools,
      baseline: task.baseline, auditLog: task.auditLog,
    }
    const path = assignmentPath(taskCwd(tree,task), task.sessionId)
    await persist({ path, data: info })
    workers.set(task.sessionId, info)
  }

  async function prepareWorker(tree: Tree, task: Task, stopped: () => boolean) {
    const sessionId = task.sessionId
    if (!sessionId) throw new Error('Worker session unavailable')
    if (!task.goalId) return prepareLegacy(tree, task, sessionId, stopped)
    const goal = lookup(tree, task.goalId)
    if ((task.role === 'worker' || task.assessment) && goal.acceptanceLevel === 'L1')
      task.initialFingerprint ??= await projectFingerprint(taskCwd(tree,task), task.auditLog, task.writeScopes)
    if (task.role === 'acceptance') {
      task.mandatorySuites = task.reportsOnly ? [] : await requiredSuites(taskCwd(tree,task))
      const files: [string, string][] = []
      const fingerprint = await projectFingerprint(taskCwd(tree,task), task.auditLog, undefined, files)
      if (task.deliveryRecovery && task.baseline?.fingerprint !== fingerprint) throw new Error('Source changed during delivery recovery')
      task.baseline = { fingerprint, files, capturedAt: Date.now() }
    }
    if (stopped()) return
    const { agent } = await ctx.get('sessionController').resolveAgent(sessionId)
    validateSession(agent?.session, sessionId)
    if (!agent) throw new Error('Worker session unavailable')
    checkProvider(agent)
    if (stopped()) return
    if (cwdOf(agent.session) !== taskCwd(tree,task)) throw new Error('Worker workspace changed')
    if (task.continueFrom) {
      const prior = assignment(agent.session)
      if (prior && (prior.coordinatorSessionId !== tree.session.id || prior.goalId !== task.goalId ||
          ![task.previousStageId ?? task.continueFrom, task.id].includes(prior.taskId)))
        throw new Error('Worker session belongs to another assignment')
    }
    const prior = workers.get(sessionId)
    const followUp = resumedFrom(tree, goal, task)
    // Keep live chat intact. After execution, replay the bounded public exchange
    // instead of feeding old tool pages, grants and review instructions to intake.
    const replay = followUp && followUp.routing !== 'answered' && goal.recentExchanges?.length
    const isolated = (!followUp || replay) && task.role !== 'analyst' && isolateHistory(ctx, agent.session, task)
    task.permissionMode ??= settings.workerPermissions === 'ask' || settings.workerPermissions === 'strict' ? settings.workerPermissions : 'inherit'
    // Never set a more permissive host mode. A parent restriction is a
    // ceiling, not a grant. Keep the child's own host policy if stricter.
    const ceiling = latestMode(tree.session)
    if (ceiling === 'read-only') task.parentReadOnly = true
    const readOnly = workerPolicy(goal, task).readOnly
    task.sandboxOverride = applyWorkerSandbox(agent.session, readOnly, prior?.sandboxOverride)
    if (ceiling === 'workspace-write' && latestMode(agent.session) === 'danger-full-access') {
      agent.session.append('sandbox/mode', { mode: 'workspace-write' })
      await ctx.get('sessions')?.flush?.(agent.session)
    }
    await updateWorker(tree, task)
    restrictWorker(agent)
    const job = assignment(agent.session)
    if (!job?.context) throw new Error('Worker context unavailable')
    const context = job.context
    if (task.routing === 'pending' || job.nativeLite) task.intakeStart = nextEventSeq(agent.session)
    if (task.mode === 'standard') {
      appendModeInstruction(agent.session, 'pstack', workerEntry)
    }
    if (readOnly || prior?.sandboxOverride != null || task.mode === 'standard') await ctx.get('sessions')?.flush?.(agent.session)
    // Do not assume a previously queued prompt was accepted into model history.
    const retained = !isolated && prior?.context === context && agent.session.snapshotEvents().some(e =>
      (!agent.session.surface?.nodes || agent.session.surface.nodes.includes(e.seq)) &&
      e.type === 'user/message' && e.data?.source?.kind === 'user' &&
      e.data.content?.some(part => part.text?.startsWith(context.protocol + '\n')))
    preparePrompt(agent, job)
    return { protocol: context.protocol, retained }
  }

  async function prepareLegacy(tree: Tree, task: Task, sessionId: string, stopped: () => boolean) {
    const info: Assignment = { sessionId, coordinatorSessionId: tree.session.id, taskId: task.id,
      cwd: tree.cwd, writeScopes: task.writeScopes, preemptiveFiles: task.preemptiveFiles, auditLog: task.auditLog, resourcePools: task.resourcePools }
    const files: [string, string][] = []
    const fingerprint = await projectFingerprint(tree.cwd, task.auditLog, task.writeScopes, files)
    if (stopped()) return
    info.baseline = { capturedAt: Date.now(), fingerprint, files }
    workers.set(sessionId, info)
    const path = assignmentPath(tree.cwd, sessionId)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, JSON.stringify(info) + '\n', { flag: 'wx', mode: 0o600 })
    if (stopped()) return
    const resolved = await ctx.get('sessionController').resolveAgent(sessionId)
    if (stopped()) return
    const agent = resolved?.agent
    validateSession(agent?.session, sessionId)
    if (!agent) throw new Error('Worker session unavailable')
    checkProvider(agent)
    if (cwdOf(agent.session) !== tree.cwd) throw new Error('Worker directory differs from the coordinator workspace')
    restrictWorker(agent)
    appendModeInstruction(agent.session, 'pstack', `${moduleEntry}${task.id}. Use independent multi-agent collaboration. Only the coordinator can schedule sessions.`)
    await ctx.get('sessions')?.flush?.(agent.session)
    if (stopped()) return
    if (!runtime.isActive(agent.session)) throw new Error('Child pstack mode activation failed')
    return undefined
  }

  const cachedAssignment = (id: string) => workers.get(id)
  return { assignment, cachedAssignment, ownsWorker, restrictWorker, updateWorker, prepareWorker }
}
