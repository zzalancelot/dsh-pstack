import type { SessionEvent, Task } from './workspace-domain.mjs'
import { latestChecks } from './check-identity.mjs'

// Only public output from this turn counts. Tool calls, archived messages
// and earlier assistant text cannot substitute for a missing final answer.
export function interrupted(events: SessionEvent[]) {
  const end = events.findLastIndex(e => e.type === 'turn/end')
  const reason = events[end]?.data.reason?.kind
  if (reason === 'max-tokens') return true
  if (reason !== 'completed') return false
  for (let i = end - 1; i >= 0; i--) {
    const event = events[i]!
    if (event.type === 'turn/end' || event.type === 'user/message' || event.type === 'turn/start') break
    if (event.type !== 'assistant/message' || event.surfaceOp?.op === 'replace') continue
    const parts = event.data.message?.content ?? []
    return parts.some(p => p.type === 'tool-call') || !parts.some(p => p.type === 'text' && p.text?.trim())
  }
  return true
}

// A host audit is inserted after the request. Unknown sources still
// supersede it, so an unrelated message cannot revive an older request.
export function requestBoundary(event: SessionEvent) {
  return event.type === 'user/message' && event.surfaceOp?.op !== 'replace' &&
    event.data?.source?.kind !== 'pstack-audit'
}

export function summaryInterrupted(events: SessionEvent[], rpcId: string) {
  const start = events.findLastIndex(requestBoundary)
  const source = events[start]?.data.source
  return source?.kind === 'user' && source.rpcId === rpcId && interrupted(events.slice(start))
}

// Resume a verified read-only step once. Reuse only latest current receipts.
// This is a prompt hint, never a replacement for the normal PASS checks.
export function recoveryChecks(task: Task, fingerprint: string) {
  if (task.deliveryRecovery || task.report || task.resourceLease || task.resourcePools?.length ||
      task.pendingReport || task.finalAttempt || task.approvalId || task.pauseRequested ||
      task.writeScopes.length || !task.granted || task.baseline?.fingerprint !== fingerprint) return
  const latest = latestChecks(task.checks)
  if (task.boundCriteria?.some(id=>!latest.has('custom:'+id)) || !latest.size || [...latest.values()].some(c => !c.passed || c.fingerprint !== fingerprint)) return
  return { checks: [...latest.values()].map(c => c.id), missing: task.mandatorySuites?.filter(s => !latest.has(s)) ?? [] }
}
