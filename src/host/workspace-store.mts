import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isRecord, isWorkerMode } from '../shared/contracts.mjs'
import type { Workspace } from './workspace-domain.mjs'
import { validLease } from './workspace-leases.mjs'
import { isTaskStatus } from './workspace-state.mjs'

type Store = {path: string, data: object}
export function isWorkspace(data: unknown, id: string): data is Workspace {
  return isRecord(data) && data.version === 1 && data.coordinatorSessionId === id && typeof data.enabled === 'boolean' &&
    (data.team === undefined || (isRecord(data.team) && typeof data.team.id === 'string' &&
      typeof data.team.enabled === 'boolean' && Number.isSafeInteger(data.team.nextSeq) &&
      Array.isArray(data.team.members) && data.team.members.every((m: unknown) =>
        isRecord(m) && typeof m.id === 'string' && Number.isSafeInteger(m.generation)))) &&
    Array.isArray(data.tasks) && data.tasks.every((task: unknown) => isRecord(task) &&
      typeof task.id === 'string' && isTaskStatus(task.status) &&
      (task.resourceLease == null || validLease(task.resourceLease)) &&
      (task.mode === undefined || isWorkerMode(task.mode))) &&
    typeof data.nextId === 'number' && Number.isSafeInteger(data.nextId) && data.nextId >= 1
}

// Mode switches need a staged file so they can recheck the session before committing.
export async function prepare(tree: Store) {
  await mkdir(dirname(tree.path), { recursive: true })
  const temporary = `${tree.path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(tree.data, null, 2) + '\n', { mode: 0o600 })
    return temporary
  } catch (error) {
    try { unlinkSync(temporary) } catch { /* The write may not have created a file. */ }
    throw error
  }
}

export async function persist(tree: Store) {
  const temporary = await prepare(tree)
  try { await rename(temporary, tree.path) }
  catch (error) {
    try { unlinkSync(temporary) } catch { /* Preserve the original persistence error. */ }
    throw error
  }
}
