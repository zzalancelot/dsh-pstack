import type { ConversationUsage, Totals } from '../shared/usage.mjs'
import { readCliUsage } from '../shared/models.mjs'
import type { Run } from '../shared/ledger.mjs'
import { isRecord } from '../shared/contracts.mjs'
import { strings, optionalStrings } from './http'

type Data = Record<string, unknown>
const finite = (value: Data, fields: string[]) => fields.every((field) => Number.isFinite(value[field]))
const rows = (value: unknown, check: (row: Data) => boolean) =>
  Array.isArray(value) && value.every((row: unknown) => isRecord(row) && check(row))
const isTotals = (value: unknown): value is Totals =>
  isRecord(value) &&
  finite(value, [
    'uncachedInputTokens',
    'outputTokens',
    'cacheReadTokens',
    'cacheWriteTokens',
    'billedInputTokens',
    'totalTokens',
  ]) &&
  (value.cacheHitPercent === null || Number.isFinite(value.cacheHitPercent))
const route = (row: Data) => typeof row.route === 'string'
const routeUsage = (row: Data) => route(row) && isTotals(row)
export function isUsage(value: unknown): value is ConversationUsage & { pstack: boolean } {
  return (
    isRecord(value) &&
    value.ok === true &&
    typeof value.sessionId === 'string' &&
    typeof value.pstack === 'boolean' &&
    typeof value.complete === 'boolean' &&
    finite(value, ['generatedAt', 'sessionCount', 'subagentCount']) &&
    isTotals(value.totals) &&
    rows(value.routes, routeUsage) &&
    rows(value.issues, (issue) => typeof issue.message === 'string' && typeof issue.kind === 'string') &&
    rows(
      value.sessions,
      (session) =>
        typeof session.id === 'string' &&
        typeof session.label === 'string' &&
        typeof session.isRoot === 'boolean' &&
        rows(session.routes, route) &&
        isTotals(session),
    ) &&
    rows(
      value.turns,
      (turn) =>
        Number.isFinite(turn.turn) && rows(turn.routes, routeUsage) && strings(turn.sessionIds) && isTotals(turn),
    )
  )
}

// Older ledgers may omit session call counts and statuses. Preserve their
// rows while keeping malformed nested lists out of the render path.
function runSession(row: Data) {
  return (
    typeof row.id === 'string' &&
    typeof row.role === 'string' &&
    optionalStrings(row, ['status', 'preset', 'task']) &&
    strings(row.skills) &&
    (row.cliReviews === undefined || rows(row.cliReviews, item => !!readCliUsage(item) && typeof item.reused === 'boolean')) &&
    strings(row.verification) &&
    strings(row.closeout) &&
    rows(row.tools, (tool) => typeof tool.name === 'string' && typeof tool.outcome === 'string') &&
    (row.calls === undefined || Number.isFinite(row.calls)) &&
    Number.isFinite(row.retries) &&
    (row.tokens == null || Number.isFinite(row.tokens))
  )
}
export function isRuns(value: unknown): value is Run[] {
  return rows(
    value,
    (run) =>
      typeof run.key === 'string' &&
      typeof run.taskId === 'string' &&
      typeof run.rootSession === 'string' &&
      typeof run.complete === 'boolean' &&
      (typeof run.started === 'string' || Number.isFinite(run.started)) &&
      strings(run.issues) &&
      rows(run.sessions, runSession) &&
      (run.tokens === null ||
        (isRecord(run.tokens) && finite(run.tokens, ['input', 'output', 'cacheRead', 'cacheWrite', 'total']))) &&
      (run.efficiency === undefined ||
        rows(run.efficiency, (metric) => finite(metric, ['checks', 'passed', 'checkMs', 'retries', 'blocked']))) &&
      rows(
        run.models,
        (model) =>
          typeof model.name === 'string' &&
          Number.isFinite(model.calls) &&
          (model.tokens === null || Number.isFinite(model.tokens)),
      ),
  )
}
