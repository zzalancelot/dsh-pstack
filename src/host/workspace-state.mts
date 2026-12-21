import type { Agent, Goal, Session, Tree, SessionState, Task, TaskStatus } from './workspace-domain.mjs'

export { SESSION_ID as SAFE_ID } from '../shared/contracts.mjs'
export const RUNNING = new Set<TaskStatus>(['running', 'waiting'])
export const LIVE = new Set<TaskStatus>(['starting', ...RUNNING, 'cancelling'])
export const TERMINAL = new Set<TaskStatus>(['completed', 'failed', 'cancelled'])
const taskStatuses: ReadonlySet<string> = new Set<TaskStatus>(['queued', 'parked', ...LIVE, ...TERMINAL])
export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && taskStatuses.has(value)
}
export const unfinished = (task: Pick<Task, 'status' | 'paused'>) => !TERMINAL.has(task.status)
// Paused tasks retain their plan, but have no work for StopAll to interrupt.
export const unpausedWork = (task: Pick<Task, 'status' | 'paused'>) => unfinished(task) && !task.paused
export const occupied = (state: SessionState | undefined) => state?.running === true || (state?.queue?.length ?? 0) > 0 || (state?.pendingInput?.length ?? 0) > 0


// Rejected delivery is terminal too. The worker can answer a follow-up
// about its findings, but the failed task never supplies verified evidence.
export function followUpSource(tree: Tree, goal: Goal | undefined): goal is Goal {
  if (!goal?.notifyParent || goal.approvals.some(a => a.status === 'pending')) return false
  if (goal.status === 'verified') return true
  return goal.status === 'failed' && tree.data.tasks.some(t => t.id === goal.primaryTaskId &&
    t.goalId === goal.id && t.role === 'worker' && t.status === 'failed' && !!t.reportError && !t.stopReason)
}

// A completed turn only says that the model stopped normally. Require the
// latest turn's own closeout receipt and its final public delivery report.
export function taskEvents(child: Session | undefined, task: Pick<Task, 'eventStart' | 'eventEnd'>) {
  const events = child?.snapshotEvents?.() ?? []
  if (task.eventStart == null && task.eventEnd == null) return events
  return events.filter((event, index) => {
    const seq = event.seq ?? index
    return seq >= (task.eventStart ?? 0) && seq < (task.eventEnd ?? Infinity)
  })
}

export function isAgent(agent: Agent): boolean {
  return !!agent?.session && typeof agent.session.id === 'string'
}
