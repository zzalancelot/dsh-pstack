import { randomUUID } from 'node:crypto'
import { LIVE, unfinished } from './workspace-state.mjs'
import type { Task, Workspace } from './workspace-domain.mjs'

export const teamOn = (mode?: string) => mode === 'lite' || mode === 'standard'

export function configureTeam(data: Workspace, mode?: string) {
  const enabled = teamOn(mode)
  if (!data.team && enabled) data.team = { id: randomUUID(), enabled, nextSeq: 1, members: [] }
  if (data.team) data.team.enabled = enabled
}

export function enroll(data: Workspace, task: Task, id: string) {
  const team = data.team
  if (!team || !id.trim() || id.length > 64 || /[\x00-\x1f]/.test(id)) throw new Error('Invalid team member')
  if (!team.members.some(m => m.id === id)) team.members.push({ id, generation: 0 })
  task.memberId = id
  task.queueSeq = team.nextSeq++
}

export function memberReady(data: Workspace, task: Task) {
  if (!task.memberId) return true
  if (!data.team?.enabled && !task.sessionId) return false
  return !data.tasks.some(other => other !== task && other.memberId === task.memberId && unfinished(other) &&
    (LIVE.has(other.status) || !!other.sessionId || other.granted || other.resourceLease))
}

// The persisted task list is the queue. Publish the binding in the same rename.
export function syncMembers(data: Workspace) {
  if (!data.team) return
  for (const member of data.team.members) {
    const assigned = data.tasks.filter(t => t.memberId === member.id)
    const active = assigned.filter(t => unfinished(t) && (LIVE.has(t.status) || t.sessionId))
    if (active.length > 1) throw new Error('Concurrent member contexts')
    const task = active[0]
    if (!task) delete member.current
    else {
      member.current = task.id
      if (task.sessionId && task.sessionId !== member.sessionId) {
        member.sessionId = task.sessionId
        member.generation++
      }
      task.generation = member.generation
    }
    const last = assigned.findLast(t => t.status === 'completed' && t.report?.verdict === 'PASS' &&
      data.goals?.some(g => g.id === t.goalId && g.revision === t.revision && g.status === 'verified'))
    if (last) member.lastVerified = last.id
    else delete member.lastVerified
  }
}
