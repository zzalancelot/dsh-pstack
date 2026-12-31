import {recoveryDecision,unresolvedEffects} from './worker-recovery.mjs'
import {taskEvents} from './workspace-state.mjs'
import type { Agent, Session, Message } from './workspace-domain.mjs'
import type { Decision, TaskExecution, WorkerRequest, WorkerInput, WorkspaceContext, WorkspaceRuntime } from './workspace-services.mjs'
import type { createWorkerOptimizer } from './worker-optimizer.mjs'
import { isNativeRoute, type ProviderPolicy } from '../shared/models.mjs'

import type { DelegateDispatch as Dispatch } from './delegation.mjs'
interface Job {
  parent: Session
  agent: Agent
  readOnly: boolean
  dispatch: Dispatch | undefined
  task: { id: string, sessionId: string, native: true, role: 'worker', granted: true, prompt: string | undefined, eventStart?: number }
}
import { jsonTool } from './tool-surface.mjs'
import { selectable } from './capability-pool.mjs'
import { randomUUID } from 'node:crypto'
import { pendingDelegate, READONLY_PRESET } from './delegation.mjs'
import { coordinatorOptIn } from './worker-optimizer.mjs'
import { coordinatorSkills } from './worker-skills.mjs'
import { isolateHistory } from './worker-history.mjs'

// Native agents keep their own preset, approval pipeline and completion channel.
// Expose only worker-scoped operations, never the Full task manager.
export function standardWorkers(ctx: WorkspaceContext, runtime: WorkspaceRuntime, optimizer: ReturnType<typeof createWorkerOptimizer>, signal: AbortSignal, policy: ProviderPolicy = {}) {
  const live = new WeakMap<Session, Job>(), assignments = new Map<string, Dispatch>()
  const skills = coordinatorSkills(ctx, () => ctx.get('sessionController'), signal)
  const tools = ctx.get('tools')
  const tool = jsonTool({
    name: 'pstack_worker', description: 'Request a capability or skill.',
    parameters: { type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: { type: 'string', enum: ['capabilities','skills'] }, capability: { type: 'string', maxLength: 160 },
    } },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args: WorkerInput, exec: TaskExecution) {
      const entry = live.get(exec.agent.session)
      if (!entry || entry.agent !== exec.agent || signal.aborted) throw new Error('Inactive native worker')
      if (args.action === 'capabilities' || (args.action === 'skills' && selectable.includes(args.capability ?? ''))) return optimizer.pool.request(exec.agent, args.capability)
      if (args.action !== 'skills') throw new Error('Unknown worker action')
      return skills.request({ session: entry.parent, cwd: entry.parent.header?.cwd }, exec, args.capability,
        () => live.get(exec.agent.session) === entry)
    },
  })
  tools?.include?.({
    get: (name, agent) => name === tool.name && live.has(agent?.session) ? tool : undefined,
    getAll: agent => live.has(agent?.session) ? [tool] : [],
  })
  function attach(agent?: Agent) {
    if (!agent) return
    const session = agent?.session, parentId = session?.header?.parentSession
    if (!parentId || session.header?.origin !== 'subagent' || live.has(session)) return
    const dispatch: Dispatch | undefined = pendingDelegate(parentId) ?? assignments.get(session.id)
    const parent = ctx.get('sessions')?.get?.(parentId)
    if (!parent || !runtime.isActive(parent) || (!dispatch && session.header?.agentPreset !== READONLY_PRESET)) return
    if (dispatch && !Object.is(dispatch.parent, parent)) return
    const readOnly = session.header?.agentPreset === READONLY_PRESET || dispatch?.access !== 'workspace-write'
    const task: Job['task'] = { native: true, id: session.id, sessionId: session.id, role: 'worker', granted: true, prompt: dispatch?.prompt }
    const entry = { agent, parent, task, dispatch, readOnly }
    if (dispatch) {
      assignments.set(session.id, dispatch)
      if (assignments.size > 256) {
        const oldest = assignments.keys().next()
        if (!oldest.done) assignments.delete(oldest.value)
      }
    }
    live.set(session, entry)
    optimizer.prepare(agent, optimizer.profile(), coordinatorOptIn(parent), () => entry,
      { taskId: task.id, mode: 'lite', native: true })
  }
  ctx.on?.('subagent/start', ({ id }) => attach(ctx.get('agents')?.get?.(id)))
  const handled=new WeakMap<Job,Map<string,Promise<unknown>>>()
  // 0.3 emits request-error, 0.4 reports failures in request-finish.
  ctx.on?.('agent/request-error', onRequestError, { prepend: true })
  ctx.on?.('agent/request-finish', (payload, next) => {
    const { reason } = payload
    if (reason.kind !== 'error') return next()
    return onRequestError({ ...payload, failure: reason.failure }, next)
  }, { prepend: true })
  async function onRequestError(payload: WorkerRequest, next: () => Promise<unknown>) {
    const entry = live.get(payload.agent.session)
    const { failure } = payload
    if (!entry || failure?.code !== 'TRANSPORT') return next()
    if(payload.signal.aborted||signal.aborted)return
    const key=JSON.stringify([payload.turn,payload.step,payload.attemptId])
    let seen=handled.get(entry)
    if(!seen)handled.set(entry,seen=new Map())
    if(seen.has(key))return seen.get(key)
    const action=Promise.resolve().then(()=>transport(entry,payload,next))
    seen.set(key,action)
    if(seen.size>64)seen.delete(seen.keys().next().value!)
    return action
  }
  async function transport(entry:Job,payload:WorkerRequest,next:()=>Promise<unknown>){
    const failure=payload.failure!
    const stale=()=>signal.aborted||payload.signal.aborted||live.get(entry.agent.session)!==entry||!runtime.isActive(entry.parent)
    const unsafe=()=>unresolvedEffects(taskEvents(entry.agent.session,entry.task))
    if(stale())return
    if(unsafe())return runtime.transport?.(entry.parent,entry.agent.session.id,entry.dispatch)
    if (/policy|permission|forbidden|unauthorized|access denied|\b(?:401|403)\b|权限|策略拒绝/i.test(failure.message ?? '')) {
      runtime.transport?.(entry.parent, entry.agent.session.id, entry.dispatch)
      return
    }
    // A native decision or retry policy owns this attempt, including exhaustion.
    const native=await next()
    if(stale())return
    const events=taskEvents(entry.agent.session,entry.task)
    const owned=native!=null||payload.retryPolicy!=null||events.some(e=>
      (e.type==='llm/retry'||e.type==='llm/retry-started')&&e.data.turn===payload.turn&&e.data.step===payload.step)
    const action=recoveryDecision({native:owned,unresolved:unsafe()})
    if(action==='native')return native
    if(action==='verify-effects')return runtime.transport?.(entry.parent,entry.agent.session.id,entry.dispatch)
    // The host captures the model at step entry. A different route must be
    // selected for a new turn, never by rewriting the frozen request.
    const { dispatch, agent, parent } = entry
    if (dispatch && !dispatch.switched && agent.model?.select && agent.followup && agent.whenIdle &&
        runtime.taskId?.(parent) === dispatch.taskId && runtime.isActive(parent)) {
      const alternate = await authorizedAlternate(ctx, dispatch, payload.signal, policy)
      if (alternate && !payload.signal.aborted && !signal.aborted && live.get(agent.session) === entry &&
          runtime.taskId?.(parent) === dispatch.taskId && runtime.isActive(parent)) {
        dispatch.switched = true
        const { provider, model, reasoning_effort } = alternate.invocation
        // DSH exits its driver on request errors. Queueing during the error
        // handler would strand the continuation in the old driver's inbox.
        void agent.whenIdle().then(() => {
          const end = agent.session.snapshotEvents().findLast(e => e.type === 'turn/end')
          if (signal.aborted || payload.signal.aborted || live.get(agent.session) !== entry ||
              runtime.taskId?.(parent) !== dispatch.taskId || !runtime.isActive(parent) ||
              unsafe() || end?.data.reason?.kind==='aborted'||end?.data.reason?.error?.code !== 'TRANSPORT' || end.data.turn !== payload.turn) return
          const allowed = ctx.get('subagentModelSelection')?.allowedRoutes()
          if (policy.disabledProviders?.includes(provider) || !Array.isArray(allowed) || !allowed.some((r: unknown) => isNativeRoute(r) && r.provider === provider && r.model === model))
            return runtime.transport?.(parent, agent.session.id, dispatch)
          if (!agent.model?.select || !agent.followup) return runtime.transport?.(parent, agent.session.id, dispatch)
          agent.model.select({ provider, model, ...(reasoning_effort ? { reasoningEffort: reasoning_effort } : {}) })
          runtime.transport?.(parent, agent.session.id, dispatch, alternate.route)
          agent.followup({ id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice', summary: '模型连接中断' },
            content: [{ type: 'text', text: 'Transport failed. Continue the same task from recorded evidence. Do not repeat completed actions.' }] })
        }).catch(() => runtime.transport?.(parent, agent.session.id, dispatch))
        return
      }
    }
    runtime.transport?.(parent, agent.session.id, dispatch)
    // End this request. Do not add the host retry loop on top of failover.
    return undefined
  }
  async function step(payload: {agent: Agent, step: number, turn: number, messages?: Message[]}, next: () => Promise<Decision>) {
    const entry = live.get(payload.agent.session)
    if (!entry) throw new Error('Inactive native worker')
    const { task, agent } = entry
    const session = agent.session
    if (payload.step === 1 && payload.turn > 1) {
      const start = session.snapshotEvents().findLast(e => e.type === 'turn/start')
      // A transport continuation still needs the original assignment.
      const prior = session.snapshotEvents().findLast(e => e.type === 'turn/end')
      if (start && prior?.data.reason?.kind === 'completed' && payload.messages?.some(m => m.source?.kind === 'agent-message')) {
        optimizer.refreshOptIn(session,entry.parent)
        task.eventStart = start.seq
        isolateHistory(ctx, session, { ...task, previousStageId: task.id })
      }
    }
    return optimizer.preStep(payload, async () => skills.filter(agent, await next()), task)
  }
  return { attach, step, get: (session: Session) => live.get(session), dispose: (session: Session) => live.delete(session) }
}

export async function authorizedAlternate(ctx: WorkspaceContext, dispatch: Pick<Dispatch, 'candidates' | 'route'>, signal: AbortSignal, settings: ProviderPolicy = {}) {
  const policy = ctx.get('subagentModelSelection'), llm = ctx.get('llm')
  if (!policy?.allowedRoutes || !llm?.resolveCallConfig) return
  for (const candidate of dispatch.candidates) {
    const { provider, model, reasoning_effort } = candidate.invocation ?? {}
    if (!provider || !model || settings.disabledProviders?.includes(provider) || candidate.status !== 'available' || candidate.route === dispatch.route ||
        candidate.route !== provider + '/' + model) continue
    try {
      const allowed = () => {
        const routes = policy.allowedRoutes()
        return Array.isArray(routes) && routes.some((r: unknown) => isNativeRoute(r) && r.provider === provider && r.model === model)
      }
      if (!allowed()) continue
      await llm.resolveCallConfig({ provider, model, ...(reasoning_effort ? { reasoningEffort: reasoning_effort } : {}) }, signal)
      if (allowed() && !signal.aborted) return { ...candidate, invocation: { ...candidate.invocation, provider, model } }
    } catch { if (signal.aborted) return }
  }
  return undefined
}
