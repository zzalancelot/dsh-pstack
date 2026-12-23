import type { Task } from './workspace-domain.mjs'
import { unfinished } from './workspace-state.mjs'
import { waitReason, waitCycle } from './workspace-dependencies.mjs'

// Diagnostic only. Waiting on another coordinator, approval or a long test
// never authorizes resuming a paused job or taking away a lease.
export function progress(tasks: Task[]) {
  const live = tasks.filter(unfinished)
  if (!live.length) return { state: 'settled' }
  if (live.some(t => !t.paused && t.status !== 'parked' && !t.approvalId)) return { state: 'active' }
  const blocked = live.map(t => ({ id: t.id, wait: waitReason(t), blockers: t.blockers ?? [] }))
  if (live.some(t => t.approvalId)) return { state: 'approval', blocked }
  if (live.some(t => t.paused)) return { state: 'paused', blocked }
  const cycle = waitCycle(live)
  if (cycle) return { state: 'cycle', blocked, cycle }
  return { state: live.some(t => !t.blockers?.length) ? 'unexplained' : 'waiting', blocked }
}
