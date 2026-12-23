import type { Task } from './workspace-domain.mjs'
import { normalize } from 'node:path'

// A queue position is not a promise to produce a checkpoint. Resolve an
// accidental chain of ordinary writers back to their common file holder.
// Explicit completion dependencies and genuine staged holders stay intact.
export function checkpointQueue() {
  const holders = new Map<string, string>()
  const waiters = new Map<string, string>()
  return (id: string, output: string | undefined, hold: boolean, requested: string | undefined) => {
    if (!output) return requested
    const file = normalize(output).normalize('NFC')
    const holder = holders.get(file)
    const gate = holder && requested && waiters.get(requested) === holder ? holder : requested ?? holder
    if (hold) holders.set(file, id)
    else if (gate) waiters.set(id, gate)
    return gate
  }
}

export function waitReason(t: Task) {
  if (t.paused) return 'paused'
  if (t.approvalId) return 'approval'
  if (t.boardWait) return 'message'
  if (t.afterCheckpoint) return 'checkpoint'
  if (t.status === 'queued') return 'queue'
  if (t.status !== 'parked') return
  if (t.blockers?.some(id => t.dependencies?.includes(id))) return 'dependency'
  return t.phase === 'resources' ? 'resource' : 'unknown'
}

// Only diagnose cycles inside the current goal. External blockers may be
// resource owners in another coordinator and must not be treated as missing.
export function waitCycle(tasks: Task[]) {
  const graph = new Map(tasks.map(t => [t.id, t.blockers ?? []]))
  const path: string[] = []
  const visited = new Set<string>()
  function visit(id: string): string[] | undefined {
    const start = path.indexOf(id)
    if (start >= 0) return [...path.slice(start), id]
    if (visited.has(id)) return
    visited.add(id)
    path.push(id)
    for (const next of graph.get(id) ?? []) {
      const cycle = visit(next)
      if (cycle) return cycle
    }
    path.pop()
    return
  }
  for (const task of tasks) {
    const cycle = visit(task.id)
    if (cycle) return cycle
  }
  return
}
