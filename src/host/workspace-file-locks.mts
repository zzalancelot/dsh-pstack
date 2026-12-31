import { setTimeout as delay } from 'node:timers/promises'
import type { Task, Tree, Lock } from './workspace-domain.mjs'
import { LIVE, unfinished } from './workspace-state.mjs'

type Scope = Pick<Task, 'goalId' | 'writeScopes' | 'readFiles' | 'routing'>
// Unscoped writers take the whole directory. Use path boundaries, so a and ab can run together.
export function overlaps(a: string[] = [], b: string[] = []) {
  const paths = (list: string[]) => list.map(path => path.normalize('NFC').toLowerCase() + '/')
  return !a.length || !b.length || paths(a).some(x => paths(b).some(y => x.startsWith(y) || y.startsWith(x)))
}
// Symmetric write/read conflict shared by the scheduler and blockedBy. A Full
// (goal) task is read-only until granted, and only its own write scopes count.
// A legacy task without write scopes owns the whole directory, so its effective
// scopes are the empty list (which `overlaps` treats as everything) rather than
// "no scopes", keeping the check symmetric in either argument order.
export function scopedConflict(a: Scope, b: Scope) {
  // Only native shell grants reach this path. Direct editors use a
  // short-lived exact path request, even when invoked by a native worker.
  if (a.routing === 'native' || b.routing === 'native') return true
  const writes = (task: Scope) => !task.goalId || !!task.writeScopes?.length
  const scopes = (task: Scope) => task.goalId ? (task.writeScopes ?? []) : (task.writeScopes?.length ? task.writeScopes : [])
  return !!(
    (writes(a) && writes(b) && overlaps(scopes(a), scopes(b))) ||
    (a.readFiles?.length && writes(b) && overlaps(a.readFiles, scopes(b))) ||
    (writes(a) && b.readFiles?.length && overlaps(scopes(a), b.readFiles))
  )
}
// A Full worker parked purely on scope contention (with all explicit
// dependencies already satisfied) raises a writer barrier so younger
// overlapping tasks cannot repeatedly cut ahead and starve it.
export function hasScopeBarrier(task: Task) {
  return Boolean(
    task?.goalId && task.role !== 'acceptance' && unfinished(task) &&
    !task.granted && !task.paused && !task.approvalId && !task.replan && task.plan &&
    ((task.status === 'parked' && task.phase === 'resources') || task.park === 'resources') &&
    Number.isFinite(task.waitingSince) &&
    (task.writeScopes?.length > 0 || !!task.readFiles?.length),
  )
}
// Two tasks may overlap only when every overlapping scope pair is the exact
// same preemptive file on both tasks. Directories, prefixes, unscoped tasks and
// shared exact files not marked preemptive by both stay serialized.
function conflicts(a: Task, b: Task) {
  if (a.space && b.space && a.space.id !== b.space.id) return false
  if (a.goalId) return !!a.granted && scopedConflict(a, b)
  // Legacy tasks keep the preemptive-file rules.
  if (!overlaps(a.writeScopes, b.writeScopes)) return false
  const aFiles = new Set(a.preemptiveFiles ?? [])
  const bFiles = new Set(b.preemptiveFiles ?? [])
  const aScopes = a.writeScopes ?? []
  const bScopes = b.writeScopes ?? []
  if (!aScopes.length || !bScopes.length) return true
  for (const sa of aScopes) for (const sb of bScopes) {
    if (!overlaps([sa], [sb])) continue
    if (sa !== sb || !aFiles.has(sa) || !bFiles.has(sb)) return true
  }
  return false
}

let nextWaitOrder = 1
export function clearScopeWait(task: Task) {
  delete task.waitingSince
  delete task.waitOrder
}
export function precedes(a: Position, b: Position) {
  const ta = a.waitingSince ?? Infinity, tb = b.waitingSince ?? Infinity
  if (ta !== tb) return ta < tb
  const oa = a.waitOrder ?? Infinity, ob = b.waitOrder ?? Infinity
  if (oa !== ob) return oa < ob
  return String(a.sessionId ?? a.id).localeCompare(String(b.sessionId ?? b.id)) < 0
}

type Position = Pick<Task, 'waitingSince' | 'waitOrder' | 'sessionId' | 'id'>
export function markScopeWait(task: Task) {
  task.waitingSince = Date.now()
  task.waitOrder = nextWaitOrder++
}

export interface FileRequest extends Position {
  writeScopes: string[]
  kind: 'lite' | 'worker' | 'foreground' | 'lease'
  waiting: boolean
  waitingSince: number
  owner?: Task | undefined
}

// Scope grants and writer barriers live on durable tasks. Tool requests and
// old file-pool requests live only until their caller leaves. Compare both
// with the same clock/order without copying durable state into a second queue.
export class FileLockManager {
  private readonly requests = new Set<FileRequest>()
  private readonly leases = new Map<string, Map<string, string>>()
  constructor(
    private readonly tasks: () => Task[],
    private readonly wake: () => void,
  ) {}

  // Only publish after the store commit. Deleting resourceLease on a live
  // task is provisional until the save succeeds, including on cancellation.
  publishLeases(sessionId: string, owners: Map<string, string>) {
    const prior = this.leases.get(sessionId)
    if (owners.size) this.leases.set(sessionId, owners)
    else this.leases.delete(sessionId)
    if (prior && [...prior.keys()].some(path => !owners.has(path))) this.wake()
  }

  enqueue(kind: FileRequest['kind'], writeScopes: string[], sessionId: string, owner?: Task) {
    const request: FileRequest = { kind, writeScopes, sessionId, id: owner?.id ?? 'foreground',
      owner, waiting: true, waitingSince: Date.now(), waitOrder: nextWaitOrder++ }
    this.requests.add(request)
    return request
  }

  release(request: FileRequest) {
    if (this.requests.delete(request)) this.wake()
  }

  liteWait(sessionId: string) {
    for (const request of this.requests) {
      if (request.kind === 'lite' && request.waiting && request.sessionId === sessionId)
        return { file: request.writeScopes[0]!, seconds: Math.max(0, Math.floor((Date.now() - request.waitingSince) / 1000)) }
    }
    return undefined
  }

  // Never stop a holder from finishing. Priority orders only ungranted
  // requests. An acceptance reservation protects a completed delivery.
  private ticketBlocks(scope: Scope, applicant?: Task | FileRequest, held = false) {
    for (const owners of this.leases.values()) {
      for (const [path, owner] of owners) {
        if (scopedConflict(scope, { writeScopes: [path] })) return owner
      }
    }
    for (const other of this.requests) {
      if (other === applicant || !scopedConflict(scope, other)) continue
      if (other.waiting) {
        if (held) continue
        const lite = applicant && 'kind' in applicant && applicant.kind === 'lite'
        if (other.kind !== 'lite' && (lite || (applicant && 'role' in applicant && applicant.role === 'acceptance'))) continue
        if ((other.kind === 'lite') === !!lite && applicant && !precedes(other, applicant)) continue
      }
      return other.id
    }
    return undefined
  }

  // A legacy task may be running without owning its deferred files. Use
  // only committed leases here, including during a release that might roll back.
  private activeScope(task: Task): Scope | undefined {
    if (!unfinished(task) || !(task.goalId ? task.granted : LIVE.has(task.status))) return
    if (task.goalId || !task.preemptiveFiles?.length || !task.writeScopes.length) return task
    const writeScopes = task.writeScopes.filter(path => !task.preemptiveFiles?.includes(path))
    return writeScopes.length ? { writeScopes } : undefined
  }

  private blockers(scope: Scope, peers: Task[], applicant?: Task | FileRequest, held = false) {
    const prior = this.ticketBlocks(scope, applicant, held)
    const blocked = prior ? [prior] : []
    const request = applicant && 'kind' in applicant ? applicant : undefined
    const task = applicant && !('kind' in applicant) ? applicant : request?.owner
    // A legacy task may already own a non-deferred path under a directory
    // another task wants. Making it wait behind that directory would deadlock.
    const retained = request?.kind === 'lease' && task ? this.activeScope(task) : undefined
    for (const peer of peers) {
      if (peer === task || !unfinished(peer)) continue
      if (task?.space && peer.space && task.space.id !== peer.space.id) continue
      const active = this.activeScope(peer)
      const barrier = !held && request?.kind !== 'lite' && task?.role !== 'acceptance' &&
        hasScopeBarrier(peer) && (!applicant || precedes(peer, applicant)) &&
        !(retained && scopedConflict(retained, peer))
      if ((active && scopedConflict(scope, active)) || (barrier && scopedConflict(scope, peer))) blocked.push(peer.id)
    }
    return blocked
  }

  blocker(scope: Scope, request?: FileRequest) {
    return this.blockers(scope, this.tasks(), request)[0]
  }

  async run<T>(request: FileRequest, cwd: string, lock: Lock, signal: AbortSignal,
      validate: () => void, execute: () => Promise<T>): Promise<T> {
    try {
      while (request.waiting) {
        signal.throwIfAborted()
        await lock(cwd, async () => {
          signal.throwIfAborted()
          validate()
          const blocker = this.blocker(request, request)
          if (!blocker) request.waiting = false
          else if (request.kind === 'foreground') throw Error(busyMessage(blocker))
        })
        // No coordinator or directory mutex is held while waiting or writing.
        if (request.waiting) await delay(100, undefined, { signal })
      }
      signal.throwIfAborted()
      return await execute()
    } finally { this.release(request) }
  }

  // Full requests are checked atomically as one bundle. Only check new
  // paths for an extension, leaving already-owned paths undisturbed.
  scopeBlockers(task: Task, peers: Task[], addition?: string) {
    const scope = addition ? { goalId: task.goalId!, writeScopes: [addition] } : task
    return this.blockers(scope, peers, task, !!task.granted && !addition)
  }

  canStart(task: Task, peers: Task[], barriers: Task[]) {
    if (task.goalId) return !task.granted || !this.blockers(task, peers, task, true).length
    // Old tasks with only deferred paths may start preparing even when
    // another worker holds the lease. The actual write requires acquisition.
    const paths = task.writeScopes?.filter(path => !task.preemptiveFiles?.includes(path))
    if ((!task.writeScopes?.length || paths?.length) && this.ticketBlocks({ writeScopes: paths ?? [] }, task)) return false
    if (peers.some(peer => conflicts(peer, task))) return false
    return !barriers.some(waiter => scopedConflict(waiter, task))
  }
}

export function busyMessage(owner: string) {
  return '[PSTACK_WORKSPACE_BUSY] ' + (owner === 'foreground' ? '前台正在写入该文件。' :
    '后台任务 ' + owner + ' 正在使用该工作区范围，请等它释放后再写入。')
}

// Standalone scheduler/replay fixtures have no host tools or resource index.
export function fileLocks(tree: Tree) {
  return tree.fileLocks ??= new FileLockManager(() => tree.data.tasks, () => {})
}
