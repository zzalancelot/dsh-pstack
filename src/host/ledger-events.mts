import type { UsageAccumulator, UsageEvent } from './usage-fold.mjs'
import type { Tokens, Metric } from '../shared/ledger.mjs'
import { isRecord } from '../shared/contracts.mjs'
interface Effort {
  reasoningEffort?: unknown
  reasoning_effort?: unknown
  reasoning?: { effort?: unknown }
  effort?: unknown
}
export interface Source extends Effort {
  name?: string
  kind?: string
  callId?: string
  model?: string
  provider?: string
}
export type LedgerEvent = UsageEvent & {
  seq: number
  surfaceOp?: string | { op: string }
  data?: Effort & {
    source?: Source
    reason?: { kind?: string }
    callId?: string
    name?: string
    arguments?: unknown
    skillId?: string
    isError?: boolean
    header?: { config?: Source }
    message?: { source?: Source; isError?: boolean; content?: { type: string; isError?: boolean }[] }
  }
}
export interface LedgerSession {
  id: string
  header?: { origin?: string; parentSession?: string; agentPreset?: string }
  inheritedEventCount?: number
  isOwnSeq?(seq: number): boolean
  snapshotEvents?(): readonly LedgerEvent[]
}
export interface WorkerTask {
  id: string
  coordinatorTaskId?: string | null | undefined
  batchId?: string | null
  retryOf?: string
  sessionId?: string
  status: string
  checks?: { passed?: boolean; durationMs?: number }[]
  verdict?: string
}
interface Worker {
  taskId: string
  batchId: string
  retryOf: string | undefined
  sessionId?: string
  status?: string
  metrics?: Metric
}
interface Step {
  turn: number | null
  step: number | null
}
export interface Call extends Step {
  provider: string
  model: string
  identity: 'hint' | 'reported'
  tokens: Tokens | null
  effort: string
  kind: 'attempt' | 'message'
}
export interface Tool extends Step {
  name: string
  outcome: 'unknown' | 'failed' | 'ok'
}
export interface Row {
  lastSeq?: number
  id: string
  parentSession: string | null
  role: 'root' | 'worker' | 'subagent'
  taskId: string
  batchId?: string | undefined
  status: string
  preset: string
  calls: Call[]
  tools: Tool[]
  skills: { kind: 'invoke' | 'load'; name: string }[]
  retries: Step[]
  ends: string[]
  cliReviews?: import('../shared/ledger.mjs').CliReview[]
  verification: string[]
  closeout: string[]
  runtimeTaskId?: string
  runId?: string
}
export interface Recording {
  taskId: string
  rootSession: string
  started: number
  dir: string
  sessions: Row[]
  workers: Worker[]
  catalog: Set<string>
  issues: Set<string>
  cleared?: boolean
}
export interface RecordingState {
  run: Recording
  row: Row
  fold: UsageAccumulator
  pending: Map<string, Tool>
  seq: number
  issues: Set<string>
  effort: string
  retry?: boolean
  billed?: Call | undefined
}

import { applyUsageEvent, usageOfEvent, totalsOfBuckets } from './session-usage.mjs'

export const id = (value: unknown) =>
  typeof value === 'string' && /^[\w@.:/-]{1,160}$/.test(value) ? value : 'unknown'
const number = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) ? value : null)
export const effort = (source?: Effort) =>
  id(source?.reasoningEffort ?? source?.reasoning_effort ?? source?.reasoning?.effort ?? source?.effort)

export function sumTokens(calls: readonly { tokens?: Tokens | null }[]) {
  const samples = calls.flatMap((call) => (call.tokens ? [call.tokens] : []))
  if (!samples.length) return null
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  for (const sample of samples)
    for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'total'] as const) total[key] += sample[key]
  return total
}

// Only row is serializable. Call IDs, route hints and fold state stay in memory.
export function observe(state: RecordingState, event: LedgerEvent) {
  const { row, fold, pending } = state
  const { type, data = {}, seq } = event
  if (number(seq) !== null) {
    if (seq <= state.seq) return
    if (state.seq >= 0 && seq > state.seq + 1) state.issues.add('sequence-gap')
    state.seq = seq
    if (row.role === 'worker') row.lastSeq = seq
  } else state.issues.add('missing-sequence')
  const source = data.message?.source ?? data.source
  const turn = number(data.turn),
    step = number(data.step)
  const before = fold.last
  applyUsageEvent(fold, event)
  if (type === 'request/header' || type === 'request/context' || type === 'model/selection') {
    state.effort = effort(data.header?.config ?? data)
  } else if (type === 'assistant/message' || type === 'assistant/attempt') {
    const sample = usageOfEvent(event)
    const tokens = sample && {
      input: sample.uncachedInputTokens,
      output: sample.outputTokens,
      cacheRead: sample.cacheReadTokens,
      cacheWrite: sample.cacheWriteTokens,
      total: totalsOfBuckets(sample).totalTokens,
    }
    const actual = source?.provider && source?.model
    const route = actual ? source : fold.route
    const call: Call = {
      turn,
      step,
      identity: actual ? 'reported' : 'hint',
      provider: id(route?.provider),
      model: id(route?.model),
      effort: effort(source) === 'unknown' ? state.effort : effort(source),
      tokens,
      kind: type === 'assistant/message' ? 'message' : 'attempt',
    }
    // A missing sample must never overwrite the last billed sample. Keep a
    // pointer to that row even if another step has emitted no usage.
    const replace = tokens && before && before.turn === data.turn && before.step === data.step
    const previous = row.calls.at(-1)
    if (replace && state.billed) Object.assign(state.billed, call)
    else if (previous && previous.turn === turn && previous.step === step && !state.retry) {
      if (!previous.tokens) Object.assign(previous, call)
      else if (tokens) row.calls.push(call)
    } else row.calls.push(call)
    if (tokens && !replace) state.billed = row.calls.at(-1)
    state.retry = false
  } else if (type === 'llm/retry-started') {
    row.retries.push({ turn, step })
    state.retry = true
  } else if (type === 'tool/call') {
    const tool: Tool = { name: id(data.name), turn, step, outcome: 'unknown' }
    row.tools.push(tool)
    if (data.callId) pending.set(data.callId, tool)
    if (['skill', 'load_skill', 'skill_load'].includes(data.name ?? '')) {
      let args = data.arguments
      if (typeof args === 'string') {
        try {
          args = JSON.parse(args)
        } catch {
          args = null
        }
      }
      row.skills.push({
        kind: 'load',
        name: id(isRecord(args) ? (args.name ?? args.skillId ?? args.skill) : undefined),
      })
    }
  } else if (type === 'tool/result') {
    // The host republishes pruned results. Advance the sequence cursor
    // without consuming another tool call or reporting an unmatched result.
    if (typeof event.surfaceOp === 'object' && event.surfaceOp?.op === 'replace') return
    const key = source?.callId ?? data.callId
    const tool = key === undefined ? undefined : pending.get(key)
    if (!tool) state.issues.add('unmatched-result')
    else
      tool.outcome =
        data.isError ||
        data.message?.isError ||
        data.message?.content?.some((part) => part.type === 'tool-result' && part.isError)
          ? 'failed'
          : 'ok'
    if (key !== undefined) pending.delete(key)
  } else if (type === 'subagent/catalog' && data.childId) {
    state.run.catalog.add(id(data.childId))
  } else if (type === 'user/message' && source?.kind === 'skill-invocation') {
    row.skills.push({ kind: 'invoke', name: id(source.name) })
  } else if (type === 'skill/load' || type === 'skill/loaded') {
    row.skills.push({ kind: 'load', name: id(data.name ?? data.skillId) })
  } else if (type === 'turn/start') row.status = 'running'
  else if (type === 'turn/end') {
    row.status = id(data.reason?.kind)
    row.ends.push(row.status)
  }
}

export function snapshot(run: Recording) {
  const issues = new Set(run.issues)
  for (const child of run.catalog) {
    if (!run.sessions.some((row) => row.id === child)) issues.add('missing-child')
  }
  for (const row of run.sessions) {
    if (!row.calls.length || row.calls.some((call) => !call.tokens)) issues.add('missing-usage')
    if (row.calls.some((call) => call.identity === 'hint' || call.model === 'unknown' || call.provider === 'unknown'))
      issues.add('unconfirmed-route')
    if (row.tools.some((tool) => tool.outcome === 'unknown')) issues.add('missing-result')
    if (['running', 'unknown'].includes(row.status)) issues.add('unfinished-session')
  }
  if (
    run.workers.some((task) =>
      ['queued', 'starting', 'running', 'waiting', 'parked', 'cancelling'].includes(task.status ?? ''),
    )
  )
    issues.add('unfinished-worker')
  const tokens = sumTokens(run.sessions.flatMap((row) => row.calls))
  return {
    version: 1,
    taskId: run.taskId,
    rootSession: run.rootSession,
    started: run.started,
    updated: Date.now(),
    catalog: [...run.catalog],
    complete: !issues.size,
    issues: [...issues],
    tokens,
    workers: run.workers,
    sessions: run.sessions,
  }
}
