import { readFileSync, realpathSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile, readFile, rename, readdir, stat, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Call, Recording } from './ledger-events.mjs'
import type { Run, Metric } from '../shared/ledger.mjs'
import { sumTokens, id } from './ledger-events.mjs'
import { readCliUsage } from '../shared/models.mjs'
import { isRecord } from '../shared/contracts.mjs'
export const defaultRoot = () =>
  process.env.PSTACK_RUNS_ROOT || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'pstack', 'runs')

export function runDirectory(cwd: string, root = defaultRoot()) {
  let workspace = resolve(cwd)
  try {
    workspace = realpathSync.native(workspace)
  } catch {
    /* unavailable workspace */
  }
  return join(root, createHash('sha256').update(workspace).digest('hex'))
}

export async function atomicRun<T extends { taskId: string }>(dir: string, run: T) {
  if (!/^[\w-]+$/.test(run.taskId)) throw Error('Invalid run id')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, run.taskId + '.json')
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(run) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temp, file)
  } finally {
    await unlink(temp).catch(() => {})
  }
  return file
}

export async function prune(dir: string, keep: number, latest: string) {
  const files = (await readdir(dir)).filter((name) => name !== latest + '.json' && /^[\w-]+\.json$/.test(name))
  if (files.length < keep) return
  const entries = await Promise.all(
    files.map(async (name) => {
      const file = join(dir, name)
      return { file, time: (await stat(file)).mtimeMs }
    }),
  )
  for (const { file } of entries.sort((a, b) => b.time - a.time).slice(keep - 1)) await unlink(file)
}

async function* ledgerFiles(root: string, onError: () => void) {
  const workspaces = await readdir(root, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  for (const workspace of workspaces) {
    if (!workspace.isDirectory() || !/^[a-f0-9]{64}$/.test(workspace.name)) continue
    const dir = join(root, workspace.name)
    const files = await readdir(dir, { withFileTypes: true }).catch(() => {
      onError()
      return []
    })
    for (const file of files) {
      if (!file.isFile() || !/^[\w-]+\.json$/.test(file.name)) continue
      yield { path: join(dir, file.name), taskId: file.name.slice(0, -5), workspace: workspace.name }
    }
  }
}

export async function clearStoredRuns(root: string) {
  let removed = 0,
    failed = 0
  for await (const { path, taskId } of ledgerFiles(root, () => failed++)) {
    try {
      const record: unknown = JSON.parse(await readFile(path, 'utf8'))
      if (!isRecord(record) || record.version !== 1 || record.taskId !== taskId || !Array.isArray(record.sessions))
        continue
      await unlink(path)
      removed++
    } catch (error) {
      if (!isRecord(error) || error.code !== 'ENOENT') failed++
    }
  }
  return { removed, failed }
}

interface StoredCall {
  tokens?: Call['tokens']
  identity?: unknown
  model?: unknown
  provider?: unknown
}
type StoredMetrics = Partial<Record<keyof Metric, unknown>>
interface StoredRun {
  started: number | string
  rootSession: unknown
  complete: boolean
  issues: unknown[]
  sessions: {
    id?: unknown
    parentSession?: unknown
    role?: unknown
    preset?: unknown
    status?: unknown
    taskId?: unknown
    calls: StoredCall[]
    tools: { name?: unknown; outcome?: unknown }[]
    skills: { name?: unknown }[]
    retries: unknown[]
    cliReviews?: unknown[]
    verification: unknown[]
    closeout: unknown[]
  }[]
  workers?: { sessionId?: unknown, taskId?: unknown, metrics?: StoredMetrics | null }[] | null
}
function validCall(call: unknown) {
  if (!isRecord(call)) return false
  const tokens = call.tokens
  return (
    tokens == null ||
    (isRecord(tokens) &&
      ['input', 'output', 'cacheRead', 'cacheWrite', 'total'].every((key) => {
        const n = tokens[key]
        return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
      }))
  )
}
function validRun(value: unknown, taskId: string): value is StoredRun {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    value.taskId !== taskId ||
    typeof value.complete !== 'boolean' ||
    !Array.isArray(value.sessions) ||
    !value.sessions.length ||
    !Array.isArray(value.issues) ||
    !(typeof value.started === 'number' || typeof value.started === 'string') ||
    !Number.isFinite(new Date(value.started).getTime())
  )
    return false
  if (value.workers != null && (!Array.isArray(value.workers) || !value.workers.every((worker: unknown) =>
    isRecord(worker) && (worker.metrics == null || isRecord(worker.metrics))))) return false
  return value.sessions.every(
    (row: unknown) =>
      isRecord(row) &&
      Array.isArray(row.calls) &&
      row.calls.every(validCall) &&
      Array.isArray(row.tools) &&
      row.tools.every(isRecord) &&
      (row.cliReviews === undefined || Array.isArray(row.cliReviews)) &&
      Array.isArray(row.skills) &&
      row.skills.every(isRecord) &&
      ['retries', 'verification', 'closeout'].every((key) => Array.isArray(row[key])),
  )
}
// Resume only a ledger from the exact workspace and coordinator. The event
// hooks are synchronous, so restore before the first event of a resumed turn.
export function storedRecording(dir: string, taskId: string, rootSession: string): Recording | undefined {
  if (!/^[\w-]+$/.test(taskId)) return
  try {
    const value: unknown = JSON.parse(readFileSync(join(dir, taskId + '.json'), 'utf8'))
    if (!validRun(value, taskId) || !isRecord(value) || value.rootSession !== rootSession ||
        !value.sessions.some(row => row.role === 'root' && row.id === rootSession && row.taskId === taskId) ||
        !Array.isArray(value.catalog) || !Array.isArray(value.workers) ||
        !value.catalog.every(v => typeof v === 'string') || !value.issues.every(v => typeof v === 'string')) return
    // snapshot() derives transient completeness flags from the current rows.
    const transient = new Set(['missing-child','missing-usage','unconfirmed-route','missing-result','unfinished-session','unfinished-worker'])
    return { dir, taskId, rootSession, started: new Date(value.started).getTime(),
      sessions: value.sessions as Recording['sessions'], workers: value.workers as Recording['workers'],
      catalog: new Set(value.catalog), issues: new Set(value.issues.filter(v => typeof v === 'string' && !transient.has(v))) }
  } catch { return }
}

function metrics(raw: StoredMetrics): Metric {
  const valid = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0)
  return {
    checks: valid(raw.checks),
    passed: valid(raw.passed),
    checkMs: valid(raw.checkMs),
    retries: valid(raw.retries),
    blocked: valid(raw.blocked),
  }
}
// The CLI has no live workspace registry. Read the same DSH profile's
// persisted archive list, leaving older hosts without the file usable.
export async function storedArchiveIds(): Promise<ReadonlySet<string>> {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  try {
    const data: unknown = JSON.parse(await readFile(join(home, 'storages', 'workspace.json'), 'utf8'))
    const ids = isRecord(data) && isRecord(data.global) ? data.global.archivedSessionIds : undefined
    return new Set(Array.isArray(ids) ? ids.filter((v): v is string => typeof v === 'string') : [])
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return new Set()
    throw error
  }
}

// Parent links, not workspace folder membership, determine which nested
// agents disappear when a single worker is archived.
export function visibleLedgerSessions<T extends { id?: unknown, parentSession?: unknown }>(
  rows: T[], archived: ReadonlySet<string>,
) {
  if (!archived.size) return rows
  const hidden = new Set<string>()
  for (const row of rows) if (typeof row.id === 'string' && archived.has(row.id)) hidden.add(row.id)
  if (!hidden.size) return rows
  let previous
  do {
    previous = hidden.size
    for (const row of rows) {
      if (typeof row.id === 'string' && typeof row.parentSession === 'string' && hidden.has(row.parentSession))
        hidden.add(row.id)
    }
  } while (hidden.size !== previous)
  return rows.filter(row => typeof row.id !== 'string' || !hidden.has(row.id))
}

// Global browser view. Only walk managed workspace directories, never a
// client-supplied path. Apply child deduplication after all stores are read.
export async function readRunLedger(root = defaultRoot(), archived?: ReadonlySet<string>) {
  const excluded = archived ?? await storedArchiveIds()
  const runs: Run[] = []
  const children = new Set<string>()
  let unreadable = 0
  for await (const { path, taskId, workspace } of ledgerFiles(root, () => unreadable++)) {
    try {
      const run: unknown = JSON.parse(await readFile(path, 'utf8'))
      if (!validRun(run, taskId)) throw Error('Invalid run')
      // Even a hidden coordinator owns its historical standalone worker
      // records. Never promote those workers to top-level conversations.
      for (const row of run.sessions) {
        if (row.role !== 'root' && row.id !== run.rootSession && id(row.id) !== 'unknown') children.add(id(row.id))
      }
      if (excluded.has(id(run.rootSession))) continue
      const rows = visibleLedgerSessions(run.sessions, excluded)
      if (!rows.length) continue
      const hiddenTasks = new Set(run.sessions.filter(row => row.role === 'worker' && excluded.has(id(row.id)))
        .map(row => row.taskId).filter((v): v is string => typeof v === 'string'))
      const workers = (run.workers ?? []).filter(worker =>
        !excluded.has(id(worker.sessionId)) && !hiddenTasks.has(id(worker.taskId)))
      const models = new Map<string, StoredCall[]>()
      const sessions = rows.map((row) => {
        for (const call of row.calls) {
          const key = id(call.provider) + '/' + id(call.model) + (call.identity === 'hint' ? ' (推测)' : '')
          if (!models.has(key)) models.set(key, [])
          models.get(key)?.push(call)
        }
        return {
          id: id(row.id),
          role: id(row.role),
          preset: id(row.preset),
          status: id(row.status),
          task: id(row.taskId),
          calls: row.calls.length,
          retries: row.retries.length,
          tools: row.tools.map((tool) => ({ name: id(tool.name), outcome: id(tool.outcome) })),
          skills: [...new Set(row.skills.map((skill) => id(skill.name)))],
          ...(row.cliReviews ? { cliReviews: row.cliReviews.flatMap(entry => {
            const usage = readCliUsage(entry)
            return usage ? [{ ...usage, reused: isRecord(entry) && entry.reused === true }] : []
          }) } : {}),
          verification: row.verification.map(id),
          closeout: row.closeout.map(id),
          tokens: sumTokens(row.calls)?.total ?? null,
        }
      })
      const tokens = sumTokens(rows.flatMap((row) => row.calls))
      if (tokens && Object.values(tokens).some((n) => !Number.isSafeInteger(n) || n < 0)) throw Error('Invalid usage')
      runs.push({
        key: workspace + '/' + taskId,
        taskId,
        started: run.started,
        rootSession: id(run.rootSession),
        complete: run.complete,
        issues: run.issues.map(id),
        tokens,
        sessions,
        efficiency: workers.flatMap((worker) => (worker.metrics ? [metrics(worker.metrics)] : [])),
        models: [...models]
          .map(([name, calls]) => ({ name, calls: calls.length, tokens: sumTokens(calls)?.total ?? null }))
          .sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0)),
      })
    } catch {
      unreadable++
    }
  }
  return {
    runs: runs
      .filter((run) => !children.has(run.rootSession))
      .sort((a, b) => Number(b.started) - Number(a.started) || a.key.localeCompare(b.key)),
    unreadable,
  }
}
