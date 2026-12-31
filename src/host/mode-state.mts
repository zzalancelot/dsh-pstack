import type { SessionContext, Session, Message, Event } from './session-services.mjs'
import type { Bindings } from './model-catalog.mjs'
import { errorMessage, type SessionMode } from '../shared/contracts.mjs'
import { createEntryAuthorization } from './entry-authorization.mjs'
import { appendModeInstruction, automaticInstruction, modeIsActive, taskExit } from './mode-command.mjs'

function sessionKey(id: unknown) {
  return typeof id === 'string' && id.trim() !== ''
    ? `session-${id.trim().replace(/^session-/, '')}` : undefined
}

/** Only an exact session identity can answer which mode that conversation used. */
export function createModeState() {
  const entries = new Map<string, { mode: 'on' | 'off'; at: number; entered: boolean; lite: boolean }>()
  return {
    reset(id: unknown) {
      entries.delete(sessionKey(id) ?? '')
    },
    isLite(id: unknown) {
      return entries.get(sessionKey(id) ?? '')?.lite === true
    },
    record(id: unknown, mode: 'on' | 'off', explicit = true) {
      const key = sessionKey(id)
      if (key === undefined) return
      const entered = (mode === 'on' && explicit) || !!entries.get(key)?.entered
      entries.set(key, { mode, at: Date.now(), entered, lite: mode === 'off' && entered && explicit })
    },
    query(id: unknown, { taskMode = false, always = false, taskWorker = false } = {}) {
      const entry = entries.get(sessionKey(id) ?? '')
      // Keep the activation switch independent of this display state. Lite
      // cannot enable tools, and a saved Full preference cannot override exit.
      const active = entry?.mode === 'on' || (!entry && always)
      const sessionMode: SessionMode = active ? taskMode ? 'full' : 'standard' : entry?.lite && !taskWorker ? 'lite' : 'normal'
      return {
        ok: true,
        mode: entry?.mode ?? '',
        sessionMode,
        at: entry?.at ?? 0,
        known: entry !== undefined,
        fallback: false,
        asked: id,
        onRecord: [...entries.keys()].slice(-3),
      }
    },
  }
}

export const modeState = createModeState()

/** Observe committed skill instructions, never skill discovery or body previews. */
export function registerModeTracking(ctx: SessionContext, settings: Bindings & { aliases?: string[]; collaboration?: string } = {}, state = modeState) {
  const authorization = createEntryAuthorization(ctx, settings)
  if (typeof ctx.on !== 'function') return authorization
  const names = new Set(['pstack', ...(settings.aliases ?? [])])
  const retained = new WeakMap<Session, Map<string, string>>()
  const closed = new WeakSet<Session>(), disposed = new WeakSet<Session>()
  const childOwners = new Map<string, {owner: Session; runId: string}>()
  let stopped = false
  ctx.effect?.(() => () => { stopped = true })
  const retain = (session: Session, id: string, kind = 'workflow') => {
    const holds = retained.get(session) ?? new Map<string, string>()
    holds.set(id, kind)
    retained.set(session, holds)
  }
  const release = (session: Session, id: string) => retained.get(session)?.delete(id)
  const isActive = (session: Session) => !stopped && !disposed.has(session) && !closed.has(session) && modeIsActive(session, settings)
  // ToolStep captures schemas after claiming the inbox but before committing
  // instructions. Preview visibility only. Execution still requires isActive.
  const pending = new WeakMap<Session, boolean>()
  const canList = (session: Session) => !stopped && !disposed.has(session) && (pending.get(session) ?? isActive(session))
  ctx.on('agent/inbox/claimed', ({ agent, message }) => {
    const source = message?.source
    if (source?.kind !== 'skill-invocation' || source.form !== 'instructions') return
    if (source.name === 'pstack-off' || names.has(source.name)) pending.set(agent.session, names.has(source.name))
  })
  const complete = (session: Session, interrupted = false) => {
    const holds = [...(retained.get(session)?.values() ?? [])]
    if (settings.collaboration !== 'per-task' || session.header?.origin === 'subagent' || !isActive(session) || holds.some(kind => !interrupted || kind !== 'child')) return
    closed.add(session)
    state.record(session.id, 'off', false)
    try {
      appendModeInstruction(session, 'pstack-off', taskExit)
    } catch (error) { ctx.logger?.warn?.(`pstack task exit could not be saved: ${errorMessage(error)}`) }
  }
  const observe = (session: Session, message: Message, live = false) => {
    const source = message?.source
    if (source?.kind !== 'skill-invocation' || source.form !== 'instructions') return
    if (live && (source.name === 'pstack-off' || names.has(source.name))) pending.delete(session)
    const manual = session.header?.origin !== 'subagent' && !session.header?.parentSession && !automaticInstruction(message)
    if (source.name === 'pstack-off') state.record(session.id, 'off', manual)
    else if (names.has(source.name)) {
      closed.delete(session)
      state.record(session.id, 'on', manual)
      if (live) return authorization.enter(session)
    }
    return undefined
  }
  const owned = (session: Session, event: Event) =>
    event.surfaceOp?.op !== 'replace' && (!session.isOwnSeq || session.isOwnSeq(event.seq))
  const restore = (session: Session) => {
    // Compaction can leave just the exit on the visible surface. Replay
    // original commands from this session only, never inherited history.
    state.reset(session.id)
    const history = session.snapshotEvents?.() ?? []
    const events = history.filter(event => owned(session, event))
    if (history.length) {
      for (const event of events) if (event.type === 'user/message') observe(session, event.data)
    } else {
      for (const message of session.deriveMessages()) observe(session, message)
    }
    if (settings.collaboration !== 'per-task' || session.header?.origin === 'subagent' || !isActive(session)) return
    const entry = events.findLastIndex(event => event.type === 'user/message' && event.data.source?.kind === 'skill-invocation' && names.has(event.data.source.name))
    const end = events.findLastIndex(event => event.type === 'turn/end')
    if (entry >= 0 && end > entry && end > events.findLastIndex(event => event.type === 'turn/start')) complete(session)
  }
  ctx.on('session/event', (session, event) => {
    if (event.type === 'user/message' && owned(session, event)) return observe(session, event.data, true)
    if (event.type === 'turn/end' && session.header?.origin !== 'subagent') {
      pending.delete(session)
      // Let synchronous panel observers release interrupted rounds first. A new
      // entry committed in the meantime must not be closed by the previous turn.
      const entry = session.deriveMessages().findLast(message => message.source?.kind === 'skill-invocation' && names.has(message.source.name))
      queueMicrotask(() => {
        const latest = session.deriveMessages().findLast(message => message.source?.kind === 'skill-invocation' && names.has(message.source.name))
        if (latest === entry || (entry?.id && latest?.id === entry.id)) complete(session, event.data.reason?.kind !== 'completed')
      })
    }
    return undefined
  })
  ctx.on('session/created', restore)
  ctx.on('subagent/start', info => {
    let owner = ctx.get('sessions')?.get?.(info.parentSessionId)
    const visited = new Set()
    while (owner?.header?.parentSession && !visited.has(owner.id)) {
      visited.add(owner.id); owner = ctx.get('sessions')?.get?.(owner.header.parentSession)
    }
    if (!owner || !isActive(owner)) return
    const prior = childOwners.get(info.id)
    if (prior) release(prior.owner, prior.runId)
    childOwners.set(info.id, { owner, runId: info.runId })
    retain(owner, info.runId, 'child')
  })
  ctx.on('subagent/end', info => {
    const child = childOwners.get(info.id)
    if (!child || child.runId !== info.runId) return
    release(child.owner, child.runId); childOwners.delete(info.id)
  })
  ctx.on('session/disposed', (session: Session) => {
    disposed.add(session)
    // A long-lived session must keep its explicit entry until it closes.
    // Loading it again reconstructs the state from its own event history.
    state.reset(session.id)
    retained.delete(session)
    for (const [id, child] of childOwners) if (id === session.id || child.owner === session) {
      release(child.owner, child.runId); childOwners.delete(id)
    }
  })
  // Linked-plugin reloads can occur after sessions have already been announced.
  for (const session of ctx.get('sessions')?.list?.() ?? []) restore(session)
  return { ...authorization, isActive, canList, retain, release, isLite: (session: Session) => !stopped && !disposed.has(session) && state.isLite(session.id) }
}
