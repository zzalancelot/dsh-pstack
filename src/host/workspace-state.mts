import type { Agent, Session, SessionState, Task, TaskStatus } from './workspace-domain.mjs'

export { SESSION_ID as SAFE_ID } from '../shared/contracts.mjs'
export const RUNNING = new Set<TaskStatus>(['running', 'waiting'])
export const LIVE = new Set<TaskStatus>(['starting', ...RUNNING, 'cancelling'])
export const TERMINAL = new Set<TaskStatus>(['completed', 'failed', 'cancelled'])
const taskStatuses: ReadonlySet<string> = new Set<TaskStatus>(['queued', 'parked', ...LIVE, ...TERMINAL])
export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && taskStatuses.has(value)
}
export const unfinished = (task: Pick<Task, 'status' | 'paused'>) => !TERMINAL.has(task.status)
// Both can supply conversation history. Only verified goals can supply proof.
export const goalDelivered = (status: string) => status === 'answered' || status === 'verified'
// Paused tasks retain their plan, but have no work for StopAll to interrupt.
export const unpausedWork = (task: Pick<Task, 'status' | 'paused'>) => unfinished(task) && !task.paused
export const occupied = (state: SessionState | undefined) => state?.running === true || (state?.queue?.length ?? 0) > 0 || (state?.pendingInput?.length ?? 0) > 0

// Consecutive tasks on one worker own disjoint [start, end) event ranges.
// Older sessions can lack sequence numbers. Use the same fallback at both ends.
export function nextEventSeq(session: Session) {
  const events = session.snapshotEvents()
  return (events.at(-1)?.seq ?? events.length - 1) + 1
}

export function inTaskRange(task: Pick<Task, 'eventStart' | 'eventEnd'>, seq: number) {
  return seq >= (task.eventStart ?? 0) && seq < (task.eventEnd ?? Infinity)
}

export function taskEvents(child: Session | undefined, task: Pick<Task, 'eventStart' | 'eventEnd'>) {
  const events = child?.snapshotEvents?.() ?? []
  if (task.eventStart == null && task.eventEnd == null) return events
  return events.filter((event, index) => inTaskRange(task, event.seq ?? index))
}

export function isAgent(agent: Agent): boolean {
  return !!agent?.session && typeof agent.session.id === 'string'
}
