import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isRecord, isSessionId } from '../shared/contracts.mjs'
import type { Task, Tree } from './workspace-domain.mjs'

export function validLease(value: unknown): value is { leaseId: string, resources: { name: string, id: string }[] } {
  return isRecord(value) && typeof value.leaseId === 'string' && !!value.leaseId &&
    Array.isArray(value.resources) && value.resources.length > 0 &&
    value.resources.every((unit: unknown) => isRecord(unit) && typeof unit.name === 'string' &&
      typeof unit.id === 'string' && !!unit.id)
}

// sessions.list may be lazy. Only read unregistered stores on the first pool
// request per directory. A later load replaces that snapshot synchronously.
// Never start a worker or grant authority from an unregistered store.
export function leaseIndex() {
  const directories = new Map<string, Map<string, Set<string>>>()
  const scans = new Map<string, Promise<void>>()
  function directory(cwd: string) {
    let entries = directories.get(cwd)
    if (!entries) directories.set(cwd, entries = new Map())
    return entries
  }
  async function scan(cwd: string) {
    const path = join(cwd, '.pstack', 'workspace-tasks')
    const entries = directory(cwd)
    const unseen = new Map<string, Set<string>>()
    for (const file of await readdir(path, { withFileTypes: true })) {
      if (!file.name.endsWith('.json')) continue
      const id = file.name.slice(0, -5)
      if (!isSessionId(id) || entries.has(id)) continue
      if (!file.isFile()) throw new Error('Unexpected workspace task store')
      const data: unknown = JSON.parse(await readFile(join(path, file.name), 'utf8'))
      if (!isRecord(data) || data.version !== 1 || data.coordinatorSessionId !== id || !Array.isArray(data.tasks)) {
        throw new Error('Invalid workspace task store')
      }
      const units = new Set<string>()
      for (const task of data.tasks as unknown[]) {
        if (!isRecord(task)) throw new Error('Invalid persisted task')
        const lease = task.resourceLease
        if (lease == null) continue
        if (!validLease(lease)) throw new Error('Invalid resource lease')
        for (const unit of lease.resources) units.add(unit.id)
      }
      if (units.size) unseen.set(id, units)
    }
    for (const [id, units] of unseen) if (!entries.has(id)) entries.set(id, units)
  }
  function recover(cwd: string) {
    const pending = scans.get(cwd)
    if (pending) return pending
    const operation = scan(cwd).catch(error => { scans.delete(cwd); throw error })
    scans.set(cwd, operation)
    return operation
  }
  function publish(tree: Tree, tasks: Task[]) {
    const peers = directory(tree.cwd)
    const before = peers.get(tree.session.id)
    const after = new Set(tasks.flatMap(task => task.resourceLease?.resources.map(item => item.id) ?? []))
    peers.set(tree.session.id, after)
    return before && [...before].some(id => !after.has(id))
  }
  function exclusive(tree: Tree, task: Task) {
    const lease = task.resourceLease
    if (!lease) return false
    for (const [owner, units] of directory(tree.cwd)) {
      if (owner !== tree.session.id && lease.resources.some(item => units.has(item.id))) return false
    }
    return true
  }
  return { recover, publish, exclusive, directory }
}
