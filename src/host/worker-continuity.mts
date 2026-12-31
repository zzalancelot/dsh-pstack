import { workerPolicy } from './workspace-policy.mjs'
import type { Goal, Task, Tree } from './workspace-domain.mjs'
import { goalDelivered, SAFE_ID, unfinished } from './workspace-state.mjs'

// Rejected delivery is terminal too. The worker can answer a follow-up
// about its findings, but the failed task never supplies verified evidence.
function followUpSource(tree: Tree, goal: Goal | undefined): goal is Goal {
  if (!goal?.notifyParent || goal.approvals.some(a => a.status === 'pending')) return false
  if (goalDelivered(goal.status)) return true
  return goal.status === 'failed' && tree.data.tasks.some(t => t.id === goal.primaryTaskId &&
    t.goalId === goal.id && t.role === 'worker' && t.status === 'failed' && !!t.reportError && !t.stopReason)
}

// A missing hint should not break an explicit reference to the last reply.
// Do not infer a link from shared nouns, quoted text or a new-topic request.
export function refersToLast(text: string) {
  const start = text.trimStart()
  if (/新话题|另一个问题|换个话题|不要沿用|忽略上|\b(?:new topic|unrelated|ignore previous)\b/i.test(start)) return false
  return /^(?:请|麻烦)?(?:你)?(?:把|按|沿用|接着|继续|根据|基于|结合|针对|就|在)?(?:你(?:刚才|上轮|上次)?(?:提到|给出|写|说|列出|选|采用|给|用)的|(?:你)?(?:上[一两]?轮|刚才|上一条|前一条)(?:的|中|提到|说|给|写|列|选|结果|回答|结论))|^(?:based on|using|continue from|revise) (?:your |the )?(?:last|previous) (?:reply|answer|response)\b/i.test(start)
}

// A coordinator can name a goal, never a worker session. Resolve its latest
// related turn here. The scheduler still checks availability at launch.
export function selectFollowUp(tree: Tree, hint: string) {
  const goals = tree.data.goals ?? []
  // Some providers JSON-encode the identifier twice. Accept only the
  // existing goal reference syntax, never arbitrary session identifiers.
  hint = hint.trim().replace(/^"(last|G-\d+)"$/, '$1')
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
  kind: 'follow-up' | 'stage' | 'member' | 'persistent'
  sessionId: string
  previous: Task
}

// A new goal may fall back to a fresh worker. Never reuse one contributor
// from a parallel workflow as the owner of the entire conversation.
function followUp(tree: Tree, task: Task, goal?: Goal): Continuation | undefined {
  if (!goal?.followUpOf || goal.primaryTaskId !== task.id || goal.revision !== 1 ||
      (task.routing !== 'pending' && task.routing !== 'native') || task.role !== 'worker') return
  const prior = tree.data.goals?.find(g => g.id === goal.followUpOf)
  if (!prior?.sessionId || prior.parallel || prior.analysis || !followUpSource(tree, prior)) return
  const sessionId = prior.sessionId
  if (sessionId === tree.session.id || !SAFE_ID.test(sessionId) || tree.archivedSessions.has(sessionId)) return
  const primary = tree.data.tasks.find(t => t.id === prior.primaryTaskId && t.goalId === prior.id)
  if (primary?.role !== 'worker' || primary.sessionId !== sessionId) return
  const previous = tree.data.tasks.findLast(t => t.sessionId === sessionId)
  if (!previous || previous.goalId !== prior.id) return
  if (goalDelivered(prior.status)) {
    if (primary.status !== 'completed' || previous.status !== 'completed') return
  } else if (previous !== primary) return
  return { kind: 'follow-up', sessionId, previous }
}

// A stage has a mandatory same-goal identity. An acceptance or repair may
// now own the session originally identified by the author task.
function activeOwner(tree: Tree, sessionId: string) {
  // Enqueue order can differ from execution order after a priority change.
  const owners = tree.data.tasks.filter(t => t.sessionId === sessionId && t.eventEnd == null)
  return owners.length === 1 ? owners[0] : undefined
}

function compatibleSpace(previous:Task,next:Task){
  return previous.space?.id===next.space?.id && previous.space?.cwd===next.space?.cwd &&
    previous.space?.root===next.space?.root
}

// A member may change session and workspace. Transfer only a validated technique,
// never a former prompt, tool result, approval, file name or session identifier.
export function memberExperience(tree:Tree,task:Task,goal:Goal){
  const member=tree.data.team?.members.find(m=>m.id===task.memberId)
  const prior=tree.data.tasks.find(t=>t.id===member?.lastVerified)
  if(!prior||prior.memberId!==task.memberId||prior.status!=='completed'||prior.retriedBy||
    prior.report?.verdict!=='PASS'||prior.mode!==task.mode||prior.role!==task.role)return
  const source=tree.data.goals?.find(g=>g.id===prior.goalId)
  if(!source||!goal.teamId||source.teamId!==goal.teamId||source.revision!==prior.revision||
    source.status!=='verified'||source.productVerdict!=='PASS')return
  const local=source.decisions?.findLast(d=>d.kind==='localOrder'&&d.source==='worker'&&d.sourceId===prior.id&&
    d.scope===prior.id&&d.revision===source.revision&&!d.invalidatedAt)
  const technique=local&&['tests-first','implementation-first'].includes(local.answer)?local.answer:undefined
  return {technique,passedChecks:prior.checks?.filter(c=>c.passed).length??0}
}

export function planContinuation(tree: Tree, task: Task): Continuation | undefined {
  const goal = tree.data.goals?.find(g => g.id === task.goalId)
  if (task.memberId && !task.reuseTaskId) {
    const member = tree.data.team?.members.find(m => m.id === task.memberId)
    const sessionId = member?.sessionId
    if (task.freshSession || !sessionId || sessionId === tree.session.id || !SAFE_ID.test(sessionId) || tree.archivedSessions.has(sessionId)) return
    const previous = activeOwner(tree, sessionId)
    if (previous?.memberId !== task.memberId || !previous || !compatibleSpace(previous,task) || previous.generation !== member.generation ||
        previous.status !== 'completed' || previous.report?.verdict !== 'PASS' || previous.mode !== task.mode ||
        previous.role !== task.role || previous.parentReadOnly !== task.parentReadOnly ||
        previous.permissionMode !== task.permissionMode || previous.shellApproved !== undefined ||
        !tree.data.goals?.some(g => g.id === previous.goalId && g.status !== 'cancelled' && g.revision === previous.revision)) return
    const prior = tree.data.goals?.find(g => g.id === previous.goalId)
    if (!goal || !prior || JSON.stringify(workerPolicy(prior, previous)) !== JSON.stringify(workerPolicy(goal, task))) return
    return { kind: 'persistent', previous, sessionId }
  }
  // Named reuse is mandatory. Never silently substitute a new session,
  // nor transfer a live worker, old grants, or a reviewer to a new author.
  if (task.reuseTaskId) {
    const prior = tree.data.goals?.find(g => g.id === goal?.followUpOf)
    const previous = tree.data.tasks.find(t => t.id === task.reuseTaskId)
    const sessionId = previous?.sessionId
    if (!prior?.parallel || prior.status === 'cancelled' || !goal?.parallel || !task.parallelId ||
        previous?.goalId !== prior.id || !compatibleSpace(previous,task) || previous.revision !== prior.revision || previous.retriedBy ||
        previous.memberId !== task.memberId || previous.parallelId !== task.parallelId || previous.role !== 'worker' || previous.status !== 'completed' ||
        previous.report?.verdict !== 'PASS' || !sessionId || !SAFE_ID.test(sessionId) || sessionId === tree.session.id ||
        tree.archivedSessions.has(sessionId) || activeOwner(tree, sessionId) !== previous)
      throw new Error('Unavailable or mismatched worker identity')
    if(goal.teamId && (previous.mode!==task.mode||previous.shellApproved!==undefined||
      previous.permissionMode!==task.permissionMode||previous.parentReadOnly!==task.parentReadOnly||
      JSON.stringify(workerPolicy(prior,previous))!==JSON.stringify(workerPolicy(goal,task))))
      throw new Error('Incompatible worker authority')
    return { kind: 'member', sessionId, previous }
  }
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
