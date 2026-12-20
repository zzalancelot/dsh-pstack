import { errorMessage } from '../shared/contracts.mjs'
import type { ConversationUsage } from '../shared/usage.mjs'
import {
  applyUsageEvent,
  createUsageAccumulator,
  totalsOfBuckets,
  addBuckets,
  zeroBuckets,
  UNKNOWN_ROUTE,
} from './usage-fold.mjs'
import type { UsageAccumulator, ByRoute, UsageEvent } from './usage-fold.mjs'

export {
  bucketsFromUsage,
  usageOfEvent,
  createUsageAccumulator,
  applyUsageEvent,
  foldSessionUsage,
  totalsOfBuckets,
} from './usage-fold.mjs'

function routeInfo(key: string) {
  if (key === UNKNOWN_ROUTE.key) return { provider: 'unknown', model: '', route: key }
  const slash = key.indexOf('/')
  return { provider: key.slice(0, slash), model: key.slice(slash + 1), route: key }
}

function routeList(byRoute: ByRoute) {
  const rows = []
  for (const [key, buckets] of byRoute) {
    const totals = totalsOfBuckets(buckets)
    if (totals.totalTokens <= 0) continue
    rows.push({ ...routeInfo(key), ...totals })
  }
  rows.sort((left, right) => right.totalTokens - left.totalTokens || left.route.localeCompare(right.route))
  return rows
}

function sumRoutes(byRoute: ByRoute) {
  const total = zeroBuckets()
  for (const buckets of byRoute.values()) addBuckets(total, buckets, 1)
  return total
}

function summarizeAccumulator(accumulator: UsageAccumulator) {
  const totals = totalsOfBuckets(sumRoutes(accumulator.byRoute))
  return { ...totals, routes: routeList(accumulator.byRoute) }
}

interface Session {
  header: { id: string; parentSession?: string; origin?: string; delegationDepth?: number; createdAt?: number }
}
interface SessionRow {
  session: Session
  isRoot: boolean
  accumulator: UsageAccumulator
}
interface Descendant {
  session?: Session
  descendants?: Descendant[]
}
interface Trace {
  target?: Session
  complete?: boolean
  unresolvedParentId?: string
  descendants?: Descendant[]
}
interface Issue {
  kind: string
  message: string
  sessionId?: string
}
interface Observation {
  inheritedEventCount?: number
  data: {
    inheritedEventCount?: number
    seq: number
    readEvents(start: number, end: number): Promise<UsageEvent[]> | UsageEvent[]
  }
  dispose?(): void
  [Symbol.dispose]?(): void
}
interface TitleSnapshot {
  title?: string | { title: string }
  value?: { title?: { title?: string } }
}
export interface ReadOptions {
  sessionQuery: {
    listSessions?(): Promise<readonly unknown[]>
    traceSession(id: string, signal?: AbortSignal): Promise<Trace>
    readTitleSnapshot?(id: string, signal?: AbortSignal): Promise<TitleSnapshot>
    observeSession(
      id: string,
      options: { projectionMode: 'none'; signal: AbortSignal | undefined },
    ): Promise<Observation>
  }
  sessionId: string
  signal?: AbortSignal | undefined
  cache: Map<string, { inherited: number; nextSeq: number; accumulator: UsageAccumulator }>
}
const conversationLocks = new Map<string, Promise<ConversationUsage>>()

function resolveSessionTurn(
  session: Session,
  rootId: string,
  rawById: Map<string, SessionRow>,
  rootAccumulator: UsageAccumulator | null,
) {
  let current: Session | null = session
  const seen = new Set<string>()
  while (current) {
    const id: string = current.header.id
    if (id === rootId || seen.has(id)) return null
    seen.add(id)
    const parentId: string | undefined = current.header.parentSession
    if (parentId === rootId) return rootAccumulator?.catalogTurn?.get(id) ?? null
    if (typeof parentId !== 'string' || parentId === '') return null
    current = rawById.get(parentId)?.session ?? null
  }
  return null
}

function collectNodes(trace: Trace, rootId: string) {
  const nodes: Session[] = []
  const issues: Issue[] = []
  const target = trace?.target ?? null
  if (target?.header) nodes.push(target)
  if (trace?.complete === false) {
    issues.push({
      kind: 'incomplete-lineage',
      message: trace.unresolvedParentId
        ? `unresolved parent session ${trace.unresolvedParentId}`
        : 'session lineage is incomplete',
    })
  }
  const visit = (list: Descendant[] | undefined) => {
    for (const node of list ?? []) {
      const session = node?.session
      if (!session?.header) continue
      // parentSession is shared with side/rewind sessions. Only subagent
      // children belong to this conversation tree.
      if (session.header.origin !== 'subagent') continue
      nodes.push(session)
      visit(node.descendants)
    }
  }
  visit(trace?.descendants)
  if (nodes.length === 0) issues.push({ kind: 'session-not-found', message: `session ${rootId} was not found` })
  return { nodes, issues }
}

function disposeObservation(observation?: Observation) {
  if (!observation) return
  if (typeof observation[Symbol.dispose] === 'function') observation[Symbol.dispose]?.()
  else if (typeof observation.dispose === 'function') observation.dispose()
}

function readTitleFromSnapshot(snapshot: TitleSnapshot | undefined) {
  if (typeof snapshot?.title === 'string') return snapshot.title
  if (typeof snapshot?.title?.title === 'string') return snapshot.title.title
  if (typeof snapshot?.value?.title?.title === 'string') return snapshot.value.title.title
  return ''
}

async function readTree({ sessionQuery, sessionId, signal, cache }: ReadOptions): Promise<ConversationUsage> {
  const trace = await sessionQuery.traceSession(sessionId, signal)
  const rootId = trace?.target?.header?.id ?? sessionId
  const { nodes, issues } = collectNodes(trace, rootId)
  if (nodes.length === 0) {
    throw Object.assign(new Error(`session ${sessionId} was not found`), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' })
  }

  let title = ''
  if (typeof sessionQuery.readTitleSnapshot === 'function') {
    try {
      title = readTitleFromSnapshot(await sessionQuery.readTitleSnapshot(rootId, signal))
    } catch {
      title = ''
    }
  }

  const catalogs = new Map<string, string>()
  const rawSessions: SessionRow[] = []
  for (const session of nodes) {
    const id = session.header.id
    const isRoot = id === rootId
    let observation: Observation | undefined
    try {
      observation = await sessionQuery.observeSession(id, { projectionMode: 'none', signal })
      const data = observation?.data
      if (!data || typeof data.readEvents !== 'function') throw new Error('session data is unavailable')
      const inherited =
        typeof observation.inheritedEventCount === 'number' && Number.isInteger(observation.inheritedEventCount)
          ? observation.inheritedEventCount
          : typeof data.inheritedEventCount === 'number' && Number.isInteger(data.inheritedEventCount)
            ? data.inheritedEventCount
            : 0
      const seq = Number.isInteger(data.seq) ? data.seq : 0
      let entry = cache.get(id)
      if (!entry || entry.inherited !== inherited || entry.nextSeq > seq) {
        entry = { inherited, nextSeq: 0, accumulator: createUsageAccumulator({ inherited }) }
        cache.set(id, entry)
      }
      if (seq > entry.nextSeq) {
        const start = entry.nextSeq
        const events = await data.readEvents(start, seq)
        let progressed = start
        for (const event of events ?? []) {
          applyUsageEvent(entry.accumulator, event)
          const eventSeq = Number(event?.seq)
          if (Number.isFinite(eventSeq) && eventSeq + 1 > progressed) progressed = eventSeq + 1
          else if (!Number.isFinite(eventSeq)) progressed += 1
        }
        if (progressed < seq) progressed = seq
        entry.nextSeq = Math.max(start, Math.min(seq, progressed))
      }
      for (const [childId, label] of entry.accumulator.catalog) catalogs.set(childId, label)
      rawSessions.push({ session, accumulator: entry.accumulator, isRoot })
    } catch (error) {
      if (isRoot) throw error
      issues.push({
        kind: 'session-read-failed',
        sessionId: id,
        message: errorMessage(error),
      })
    } finally {
      disposeObservation(observation)
    }
  }

  const globalRoutes: ByRoute = new Map()
  const sessions = []
  const rawById = new Map(rawSessions.map((entry) => [entry.session.header.id, entry]))
  const rootAccumulator = rawSessions.find((entry) => entry.isRoot)?.accumulator ?? null
  const turnState = new Map<number, { byRoute: ByRoute; sessionIds: string[] }>()
  const ensureTurn = (turn: number) => {
    let entry = turnState.get(turn)
    if (entry === undefined) {
      entry = { byRoute: new Map(), sessionIds: [] }
      turnState.set(turn, entry)
    }
    return entry
  }
  if (rootAccumulator) {
    for (const [turn, byRoute] of rootAccumulator.byTurn) {
      const entry = ensureTurn(turn)
      for (const [key, buckets] of byRoute) {
        let combined = entry.byRoute.get(key)
        if (combined === undefined) {
          combined = zeroBuckets()
          entry.byRoute.set(key, combined)
        }
        addBuckets(combined, buckets, 1)
      }
    }
  }
  const totalBuckets = zeroBuckets()
  for (const { session, accumulator, isRoot } of rawSessions) {
    const summary = summarizeAccumulator(accumulator)
    for (const [key, buckets] of accumulator.byRoute) {
      let combined = globalRoutes.get(key)
      if (combined === undefined) {
        combined = zeroBuckets()
        globalRoutes.set(key, combined)
      }
      addBuckets(combined, buckets, 1)
    }
    addBuckets(totalBuckets, sumRoutes(accumulator.byRoute), 1)
    const header = session.header
    const label = accumulator.label || catalogs.get(header.id) || (isRoot ? title || '当前对话' : header.id.slice(0, 8))
    const turn = isRoot ? null : resolveSessionTurn(session, rootId, rawById, rootAccumulator)
    if (!isRoot && turn !== null) {
      const turnEntry = ensureTurn(turn)
      for (const [key, buckets] of accumulator.byRoute) {
        let combined = turnEntry.byRoute.get(key)
        if (combined === undefined) {
          combined = zeroBuckets()
          turnEntry.byRoute.set(key, combined)
        }
        addBuckets(combined, buckets, 1)
      }
      if (summary.totalTokens > 0) turnEntry.sessionIds.push(header.id)
    }
    sessions.push({
      id: header.id,
      parentSession: header.parentSession ?? null,
      origin: header.origin ?? null,
      delegationDepth: header.delegationDepth ?? 0,
      createdAt: header.createdAt ?? null,
      isRoot,
      turn,
      label,
      ...summary,
    })
  }

  const turns = []
  for (const [turn, entry] of turnState) {
    const totals = totalsOfBuckets(sumRoutes(entry.byRoute))
    if (totals.totalTokens <= 0) continue
    turns.push({ turn, ...totals, routes: routeList(entry.byRoute), sessionIds: entry.sessionIds })
  }
  turns.sort((left, right) => Number(left.turn) - Number(right.turn))

  const totals = totalsOfBuckets(totalBuckets)
  return {
    ok: true,
    sessionId: rootId,
    generatedAt: Date.now(),
    totals,
    routes: routeList(globalRoutes),
    sessions,
    turns,
    sessionCount: sessions.length,
    subagentCount: sessions.filter((entry) => !entry.isRoot).length,
    complete: trace?.complete !== false && issues.length === 0,
    issues,
  }
}

/**
 * Collect token usage for a conversation tree. Per-root calls are serialized
 * so two concurrent polls cannot apply the same new events twice to the cache.
 */
export async function collectConversationUsage({
  sessionQuery,
  sessionId,
  signal,
  cache = new Map(),
}: Partial<ReadOptions> = {}) {
  if (
    sessionQuery === undefined ||
    sessionQuery === null ||
    typeof sessionQuery.traceSession !== 'function' ||
    typeof sessionQuery.observeSession !== 'function'
  ) {
    throw new Error('session query service unavailable')
  }
  if (typeof sessionId !== 'string' || sessionId === '') throw new Error('session id required')
  const previous = conversationLocks.get(sessionId) ?? Promise.resolve()
  const run = previous.catch(() => {}).then(() => readTree({ sessionQuery, sessionId, signal, cache }))
  conversationLocks.set(sessionId, run)
  try {
    return await run
  } finally {
    if (conversationLocks.get(sessionId) === run) conversationLocks.delete(sessionId)
  }
}
