import { randomUUID } from 'node:crypto'
import { LIVE, unfinished } from './workspace-state.mjs'
import type { Goal, Task, TeamDecision, Workspace } from './workspace-domain.mjs'

export function confirmedDecision(goal:Goal,d:TeamDecision) {
  return !!goal.teamId && d.kind==='question' && d.source==='user' && !d.invalidatedAt &&
    d.scope===goal.id && d.revision===goal.revision && goal.approvals.some(a=>
      a.id===d.sourceId && a.kind==='question' && !a.interview && a.revision===d.revision &&
      a.authority==='user' && a.actor==='user' && a.status==='answered' && a.answer===d.answer &&
      a.question===d.question && JSON.stringify(a.choices)===JSON.stringify(d.choices))
}

export function orderTasks(data: Workspace, now = Date.now()) {
  if (!data.team?.enabled) return data.tasks
  const score = (t: Task) => (t.priority ?? 0) + Math.floor((now - (t.createdAt ?? now)) / 300000)
  const jobs = data.tasks.filter(t => t.memberId && t.status === 'queued')
  jobs.sort((a,b) => score(b) - score(a) || (a.queueSeq ?? 0) - (b.queueSeq ?? 0))
  let i = 0
  return data.tasks.map(t => t.memberId && t.status === 'queued' ? jobs[i++]! : t)
}

export function currentMember(data: Workspace, task: Task) {
  if (!task.memberId) return true
  const owner = data.team?.members.find(m => m.id === task.memberId)
  return owner?.current === task.id && owner.generation === task.generation && owner.sessionId === task.sessionId &&
    !task.retriedBy && data.goals?.some(g => g.id === task.goalId && g.revision === task.revision && g.status !== 'cancelled')
}

export function trackWait(data: Workspace, t: Task, at = Date.now()) {
  if (!data.team?.enabled && !t.waits) return
  const approval = data.goals?.find(g=>g.id===t.goalId)?.approvals.find(a=>a.id===t.approvalId && a.status==='pending')
  const reason = !unfinished(t) ? undefined : t.paused ? 'pause' : approval ? approval.kind :
    t.boardWait ? 'message' : t.afterCheckpoint ? 'dependency' :
    t.status==='queued' ? !memberReady(data,t) ? 'member' : 'queue' :
    t.status==='waiting' ? 'resource' : t.status==='parked' ? t.waitCause ??
      (t.blockers?.length && (t.inputs?.length || t.dependencies?.length) ? 'dependency' : 'unknown') : undefined
  const last = t.waits?.at(-1)
  if (last && last.end===undefined) {
    if (last.reason===reason) return
    last.end=Math.max(last.start,at)
  }
  if (reason) (t.waits??=[]).push({reason,start:at})
}

export function recordDeliveries(data: Workspace) {
  if (!data.team) return
  for (const g of data.goals??[]) {
    for(const decision of g.decisions??[]) {
      if(g.revision!==decision.revision||g.status==='cancelled'||g.status==='failed')decision.invalidatedAt??=Date.now()
    }
  }
  for (const t of data.tasks) {
    if (!t.memberId) continue
    const goal = data.goals?.find(g => g.id === t.goalId)
    const state = goal?.revision !== t.revision || t.retriedBy ? 'superseded'
      : goal?.status === 'cancelled' ? 'cancelled'
      : t.status === 'completed' ? goal?.status === 'verified' && goal.productVerdict === 'PASS' ? 'verified'
        : goal?.status === 'failed' ? 'integration-failed' : 'submitted'
      : t.paused || t.approvalId || t.status === 'parked' ? 'waiting' : t.status
    const list = t.deliveries ??= []
    const key = [t.id,t.revision,t.retryCount ?? 0].join('/')
    if (list.at(-1)?.state === state && list.at(-1)?.id.startsWith(key + '/')) continue
    list.push({ id: key + '/' + (list.length + 1), at: Date.now(), state, output: t.outputVersion,
      checks: t.checks?.map(c => c.id) ?? [] })
  }
}

// Only immutable references to earlier tasks are accepted. No conversation text crosses goals.
export function inputState(data: Workspace, t: Task, versions?: {file: string, digest: string, at: number}[]) {
  // Each edge is pinned to a task that already existed when the goal was created.
  // Verify ancestors too, including ones whose own artifact did not change.
  const visited = new Set<string>()
  const pending = [...t.inputs ?? []]
  let waiting = false
  for (const input of pending) {
    if (input.taskId === t.id) return 'stale'
    const source = data.tasks.find(p => p.id === input.taskId)
    const goal = data.goals?.find(g => g.id === source?.goalId)
    if (!goal || !source || source.retriedBy || source.revision !== input.revision || goal.revision !== input.revision ||
        goal.teamId !== data.team?.id || source.outputFile !== input.file || ['cancelled','failed'].includes(source.status) ||
        ['cancelled','failed'].includes(goal.status)) return 'stale'
    if (!visited.has(source.id)) {
      visited.add(source.id)
      pending.push(...source.inputs ?? [])
    }
    if (goal.status !== 'verified') { waiting = true; continue }
    if (goal.productVerdict !== 'PASS' || source.report?.verdict !== 'PASS' || !source.outputVersion ||
        source.outputVersion.file !== input.file || (input.digest && source.outputVersion.digest !== input.digest)) return 'stale'
    input.digest = source.outputVersion.digest
    versions?.push(source.outputVersion)
  }
  return waiting ? 'waiting' : 'ready'
}

export const teamOn = (mode?: string) => mode === 'lite' || mode === 'standard'

export function configureTeam(data: Workspace, mode?: string) {
  const enabled = teamOn(mode)
  if (!data.team && enabled) data.team = { id: randomUUID(), enabled, nextSeq: 1, members: [] }
  if (data.team) data.team.enabled = enabled
}

export function enroll(data: Workspace, task: Task, id: string, defer = false) {
  const team = data.team
  if (!team || !id.trim() || id.length > 64 || /[\x00-\x1f]/.test(id)) throw new Error('Invalid team member')
  if (!defer && !team.members.some(m => m.id === id)) team.members.push({ id, generation: 0 })
  task.memberId = id
  task.queueSeq = team.nextSeq++
}

export function memberReady(data: Workspace, task: Task) {
  if (!task.memberId) return true
  if (!data.team?.enabled && !task.sessionId) return false
  return !data.tasks.some(other => other !== task && other.memberId === task.memberId && unfinished(other) &&
    (LIVE.has(other.status) || (!!other.sessionId && !other.suspension) || other.granted || other.resourceLease))
}

// The scheduler commits the chosen identity and starting state together.
export function chooseOwner(data: Workspace, task: Task, reserved: Task[]) {
  const available = (id: string) => !reserved.some(t => t.memberId === id) &&
    !data.tasks.some(other => other !== task && other.memberId === id && unfinished(other) &&
      (LIVE.has(other.status) || (!!other.sessionId && !other.suspension) || other.granted || other.resourceLease))
  if (!task.memberId || (!data.team?.enabled && !task.sessionId)) return
  const team = data.team
  if (team?.elastic && task.pool && !task.pool.claimedAt && !task.sessionId && !task.granted && !task.plan && !task.resourceLease) {
    const idle = team.members.filter(m => available(m.id))
    const preferred = idle.find(m => m.id === task.pool!.preferred && m.sessionId)
    const related = idle.find(m => task.inputs?.some(i => i.taskId === m.lastVerified))
    const warm = idle.find(m => m.sessionId && !m.sleeping)
    const candidate = preferred ?? related ?? warm ?? idle.find(m => m.sessionId) ?? idle.find(m => m.id === task.memberId) ?? idle[0]
    if (candidate) return candidate.id
    if (available(task.memberId)) return task.memberId
    let i = 1
    while (team.members.some(m => m.id === 'worker-' + i)) i++
    return 'worker-' + i
  }
  if (available(task.memberId)) return task.memberId
  if (!task.pool || task.pool.claimedAt || task.sessionId || task.granted || task.resourceLease || task.plan) return
  return data.team?.members.find(m => available(m.id))?.id
}

export function sleepIdle(data: Workspace, now = Date.now()) {
  const team = data.team
  if (!team?.elastic) return false
  let warm = team.members.filter(m => m.sessionId && !m.sleeping).length
  let changed = false
  for (const m of team.members) {
    if (warm <= team.elastic.min) break
    if (m.current || m.sleeping || !m.idleSince || now - m.idleSince < team.elastic.idleMs) continue
    m.sleeping = true
    warm--
    changed = true
  }
  return changed
}

// The persisted task list is the queue. Publish the binding in the same rename.
export function syncMembers(data: Workspace) {
  if (!data.team) return
  for (const member of data.team.members) {
    const assigned = data.tasks.filter(t => t.memberId === member.id)
    const active = assigned.filter(t => unfinished(t) && (LIVE.has(t.status) || (t.sessionId && !t.suspension)))
    if (active.length > 1) throw new Error('Concurrent member contexts')
    const task = active[0]
    if (!task) {
      delete member.current
      if (data.team.elastic && member.sessionId) member.idleSince ??= Date.now()
    } else {
      delete member.idleSince
      delete member.sleeping
      member.current = task.id
      if (task.sessionId && task.sessionId !== member.sessionId) {
        member.sessionId = task.sessionId
        member.generation++
      }
      if (task.sessionId) task.generation = member.generation
    }
    const last = assigned.filter(t => !t.retriedBy && t.status === 'completed' && t.report?.verdict === 'PASS' &&
      data.goals?.some(g => g.id === t.goalId && g.revision === t.revision && g.status === 'verified' && g.productVerdict === 'PASS'))
      .sort((a,b)=>(a.deliveries?.findLast(d=>d.state==='verified')?.at??a.updatedAt??0)-
        (b.deliveries?.findLast(d=>d.state==='verified')?.at??b.updatedAt??0)).at(-1)
    if (last) member.lastVerified = last.id
    else delete member.lastVerified
  }
}
