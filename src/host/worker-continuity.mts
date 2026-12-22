import type { Goal, Task, Tree } from './workspace-domain.mjs'
import { SAFE_ID, unfinished } from './workspace-state.mjs'

// Rejected delivery is terminal too. The worker can answer a follow-up
// about its findings, but the failed task never supplies verified evidence.
function followUpSource(tree: Tree, goal: Goal | undefined): goal is Goal {
  if (!goal?.notifyParent || goal.approvals.some(a => a.status === 'pending')) return false
  if (goal.status === 'verified') return true
  return goal.status === 'failed' && tree.data.tasks.some(t => t.id === goal.primaryTaskId &&
    t.goalId === goal.id && t.role === 'worker' && t.status === 'failed' && !!t.reportError && !t.stopReason)
}

// A coordinator can name a goal, never a worker session. Resolve its latest
// related turn here. The scheduler still checks availability at launch.
export function selectFollowUp(tree: Tree, hint: string) {
  const goals = tree.data.goals ?? []
  const related = hint === 'last' ? goals.at(-1) : goals.find(g => g.id === hint)
  if (!followUpSource(tree, related)) return
  const head = related.sessionId && goals.findLast(g => g.sessionId === related.sessionId)
  return head && followUpSource(tree, head) ? head : related
}

export function continueWorker(tree: Tree, goal: Goal, previous: Task, next: Task) {
  if (previous.role !== 'worker') return
  if (previous.id === goal.primaryTaskId) goal.primaryTaskId = next.id
  // A later goal can now own the transcript. Revising a historical goal
  // must never take that session away from its current assignment.
  if (previous.sessionId && tree.data.tasks.findLast(t => t.sessionId === previous.sessionId)?.goalId !== goal.id) {
    if (goal.sessionId === previous.sessionId) delete goal.sessionId
    return
  }
  next.continueFrom = previous.sessionId ? previous.id : previous.continueFrom
}

// A follow-up hint alone doesn't mean the session was actually reused.
// Prompt construction and history isolation must agree on the handoff.
export function resumedFrom(tree: Tree, goal: Goal, task: Task) {
  if (!goal.followUpOf || task.continueFrom || !task.previousStageId || !task.sessionId) return
  return tree.data.tasks.find(t => t.id === task.previousStageId &&
    t.goalId === goal.followUpOf && t.sessionId === task.sessionId)
}

interface Continuation {
  kind: 'follow-up' | 'stage'
  sessionId: string
  previous: Task
}

// A new goal may fall back to a fresh worker. Never reuse one contributor
// from a parallel workflow as the owner of the entire conversation.
function followUp(tree: Tree, task: Task, goal?: Goal): Continuation | undefined {
  if (!goal?.followUpOf || goal.primaryTaskId !== task.id || goal.revision !== 1 ||
      task.routing !== 'pending' || task.role !== 'worker') return
  const prior = tree.data.goals?.find(g => g.id === goal.followUpOf)
  if (!prior?.sessionId || prior.analysis || !followUpSource(tree, prior)) return
  const sessionId = prior.sessionId
  if (sessionId === tree.session.id || !SAFE_ID.test(sessionId) || tree.archivedSessions.has(sessionId)) return
  const primary = tree.data.tasks.find(t => t.id === prior.primaryTaskId && t.goalId === prior.id)
  if (primary?.role !== 'worker' || primary.sessionId !== sessionId) return
  const previous = tree.data.tasks.findLast(t => t.sessionId === sessionId)
  if (!previous || previous.goalId !== prior.id) return
  if (prior.status === 'verified') {
    if (primary.status !== 'completed' || previous.status !== 'completed') return
  } else if (previous !== primary) return
  return { kind: 'follow-up', sessionId, previous }
}

// A stage has a mandatory same-goal identity. An acceptance or repair may
// now own the session originally identified by the author task.
export function planContinuation(tree: Tree, task: Task): Continuation | undefined {
  const goal = tree.data.goals?.find(g => g.id === task.goalId)
  if (!task.continueFrom) return followUp(tree, task, goal)
  const anchor = tree.data.tasks.find(t => t.id === task.continueFrom)
  const sessionId = anchor?.sessionId
  const compatible = task.role === 'worker' || task.role === 'analyst'
    ? anchor?.role === task.role
    : (task.role === 'acceptance' || task.role === 'repair') && sessionId === goal?.sessionId
  if (!sessionId || anchor.goalId !== task.goalId || sessionId === tree.session.id || !SAFE_ID.test(sessionId) || !compatible)
    throw new Error('Invalid worker continuation')
  const previous = tree.data.tasks.findLast(t => t.sessionId === sessionId)
  if (!previous || previous.goalId !== task.goalId) throw new Error('Previous worker session unavailable')
  return { kind: 'stage', sessionId, previous }
}

export function sessionReleased(tree: Tree, { sessionId, previous }: Continuation) {
  return previous.eventEnd == null && !tree.data.tasks.some(t =>
    t.sessionId === sessionId && (unfinished(t) || (t !== previous && t.eventEnd == null)))
}
