import type { SessionContext, Session, Message } from './session-services.mjs'
import type { Bindings } from './model-catalog.mjs'
import { errorMessage } from '../shared/contracts.mjs'
import { createEntryAuthorization } from './entry-authorization.mjs'
import { appendModeInstruction, modeIsActive } from './mode-command.mjs'

function sessionKey(id: unknown) {
  return typeof id === 'string' && id.trim() !== ''
    ? `session-${id.trim().replace(/^session-/, '')}` : undefined
}

/** Only an exact session identity can answer which mode that conversation used. */
export function createModeState() {
  const entries = new Map<string, { mode: 'on' | 'off'; at: number }>()
  return {
    record(id: unknown, mode: 'on' | 'off') {
      const key = sessionKey(id)
      if (key === undefined) return
      entries.set(key, { mode, at: Date.now() })
      if (entries.size > 64) {
        for (const [entryKey, value] of entries) {
          if (Date.now() - value.at > 12 * 60 * 60 * 1000) entries.delete(entryKey)
        }
      }
    },
    query(id: unknown) {
      const entry = entries.get(sessionKey(id) ?? '')
      return {
        ok: true,
        mode: entry?.mode ?? '',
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
    state.record(session.id, 'off')
    try {
      appendModeInstruction(session, 'pstack-off', 'The per-task pstack workflow has ended. Handle subsequent requests normally in this agent unless the user explicitly enters /pstack again. Preserve pending work, facts and user constraints. This automatic task-scope exit does not compact history.')
    } catch (error) { ctx.logger?.warn?.(`pstack task exit could not be saved: ${errorMessage(error)}`) }
  }
  const observe = (session: Session, message: Message, live = false) => {
    const source = message?.source
    if (source?.kind !== 'skill-invocation' || source.form !== 'instructions') return
    if (live && (source.name === 'pstack-off' || names.has(source.name))) pending.delete(session)
    if (source.name === 'pstack-off') state.record(session.id, 'off')
    else if (names.has(source.name)) {
      closed.delete(session)
      state.record(session.id, 'on')
      if (live) return authorization.enter(session)
    }
    return undefined
  }
  const restore = (session: Session) => {
    for (const message of session.deriveMessages()) observe(session, message)
    if (settings.collaboration !== 'per-task' || session.header?.origin === 'subagent' || !isActive(session)) return
    const events = (session.snapshotEvents?.() ?? []).filter(event => !session.isOwnSeq || session.isOwnSeq(event.seq))
    const entry = events.findLastIndex(event => event.type === 'user/message' && event.data.source?.kind === 'skill-invocation' && names.has(event.data.source.name))
    const end = events.findLastIndex(event => event.type === 'turn/end')
    if (entry >= 0 && end > entry && end > events.findLastIndex(event => event.type === 'turn/start')) complete(session)
  }
  ctx.on('session/event', (session, event) => {
    if (event.type === 'user/message') return observe(session, event.data, true)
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
    retained.delete(session)
    for (const [id, child] of childOwners) if (id === session.id || child.owner === session) {
      release(child.owner, child.runId); childOwners.delete(id)
    }
  })
  // Linked-plugin reloads can occur after sessions have already been announced.
  for (const session of ctx.get('sessions')?.list?.() ?? []) restore(session)
  return { ...authorization, isActive, canList, retain, release }
}
