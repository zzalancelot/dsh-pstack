import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { isRecord, isSessionId } from '../shared/contracts.mjs'
import type { WorkspaceServices } from './workspace-services.mjs'
import { isTaskStatus, TERMINAL } from './workspace-state.mjs'

// Keep the worker's exact cwd for task markers, even when the native
// workspace stores a canonical path. A different worktree cannot join it.
export async function attachWorkerSession(registry: WorkspaceServices['workspaceRegistry'],
  parentId: string, childId: string, cwd: string) {
  const workspace = registry?.list().find(item => item.sessionIds.includes(parentId))
  if (!registry || !workspace) return
  // 0.3 has only path. Never substitute a stale path for a 0.4 environment.
  const directory = workspace.defaultEnvironmentId === undefined
    ? workspace.path
    : registry.environments?.mainDirectory(workspace.defaultEnvironmentId)
  if (!directory) return
  if (directory !== cwd && directory !== await realpath(cwd)) return
  await workspace.attachSession(childId)
}

async function readRecord(file: string, limit: number) {
  try {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size > limit) return
      const data: unknown = JSON.parse(await handle.readFile('utf8'))
      if (isRecord(data)) return data
    } finally { await handle.close() }
  } catch { /* Missing or malformed records cannot establish ownership. */ }
  return undefined
}

// Use the host catalog, including unloaded sessions. Never accept a path
// from the browser or load a conversation just to resolve its parent.
async function assignments(records: readonly unknown[]) {
  const directories = new Map<string, Set<string>>()
  for (const record of records) {
    if (!isRecord(record) || !isRecord(record.header)) continue
    const { id, cwd, origin } = record.header
    if (!isSessionId(id) || typeof cwd !== 'string' || !isAbsolute(cwd) || origin === 'subagent' || origin === 'side') continue
    let ids = directories.get(cwd)
    if (!ids) directories.set(cwd, ids = new Set())
    ids.add(id)
  }
  const parents = new Map<string, { parentSessionId: string, taskId: string, cwd: string }>()
  for (const [cwd, ids] of directories) {
    if (ids.size < 2) continue
    const root = join(cwd, '.pstack'), dir = join(root, 'task-sessions')
    let names
    try {
      if (!(await lstat(root)).isDirectory() || !(await lstat(dir)).isDirectory()) continue
      names = await readdir(dir, { withFileTypes: true })
    } catch { continue }
    for (const file of names) {
      if (!file.isFile() || !file.name.endsWith('.json')) continue
      const id = file.name.slice(0, -5)
      if (!ids.has(id)) continue
      const data = await readRecord(join(dir, file.name), 1024 * 1024)
      if (!data || data.sessionId !== id || data.cwd !== cwd || typeof data.taskId !== 'string') continue
      const parentSessionId = data.coordinatorSessionId
      if (isSessionId(parentSessionId) && parentSessionId !== id && ids.has(parentSessionId)) {
        parents.set(id, { parentSessionId, taskId: data.taskId, cwd })
      }
    }
  }
  // Workers cannot coordinate other workers. Ignore cycles and stale chains.
  return [...parents].filter(([, job]) => !parents.has(job.parentSessionId))
}

export async function sessionLinks(records: readonly unknown[]) {
  return (await assignments(records)).map(([sessionId, { parentSessionId }]) => ({ sessionId, parentSessionId }))
}

// A sidebar marker alone must never authorize a change to native session state.
// Check the coordinator's current tasks and only the batches its index committed.
async function finishedTasks(cwd: string, parent: string) {
  const dir = join(cwd, '.pstack', 'workspace-tasks')
  const tasks = new Map<string, string>()
  if (!(await lstat(dir).catch(() => null))?.isDirectory()) return tasks
  const limit = 32 * 1024 * 1024
  const index = await readRecord(join(dir, parent + '.json'), limit)
  if (index?.version !== 1 || index.coordinatorSessionId !== parent || !Array.isArray(index.tasks)) return tasks
  // A continuation may already own the session while its marker still names
  // the previous stage. Any unfinished owner vetoes the archive.
  const busy = new Set<string>()
  for (const task of index.tasks) {
    if (isRecord(task) && isSessionId(task.sessionId) && (!isTaskStatus(task.status) || !TERMINAL.has(task.status))) {
      busy.add(task.sessionId)
    }
  }
  function collect(rows: unknown[], batch?: string) {
    for (const task of rows) {
      if (!isRecord(task) || typeof task.id !== 'string' || !isSessionId(task.sessionId) || busy.has(task.sessionId) ||
          (batch && task.batchId !== batch) || !isTaskStatus(task.status) || !TERMINAL.has(task.status)) continue
      tasks.set(task.id, task.sessionId)
    }
  }
  collect(index.tasks)
  if (!Array.isArray(index.archivedBatches) || !index.archivedBatches.length ||
      !(await lstat(join(dir, parent)).catch(() => null))?.isDirectory()) return tasks
  for (const batch of index.archivedBatches) {
    if (typeof batch !== 'string' || !/^batch-\d+$/.test(batch)) continue
    const data = await readRecord(join(dir, parent, batch + '.json'), limit)
    if (data?.version === 1 && data.coordinatorSessionId === parent && data.batchId === batch &&
        Array.isArray(data.tasks)) collect(data.tasks, batch)
  }
  return tasks
}

export async function archiveCandidates(records: readonly unknown[], archived: ReadonlySet<string>) {
  const candidates = []
  const checked = new Map<string, Map<string, string>>()
  for (const [sessionId, { parentSessionId, taskId, cwd }] of await assignments(records)) {
    if (!archived.has(parentSessionId) || archived.has(sessionId)) continue
    let tasks = checked.get(parentSessionId)
    if (!tasks) checked.set(parentSessionId, tasks = await finishedTasks(cwd, parentSessionId))
    if (tasks.get(taskId) === sessionId) candidates.push({ sessionId, parentSessionId })
  }
  return candidates
}
