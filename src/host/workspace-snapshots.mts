import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import {
  chmodSync, closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { safePath } from './workspace-scopes.mjs'
import { fileFingerprint } from './project-checks.mjs'
import { isRecord, errorMessage } from '../shared/contracts.mjs'
import type { Lock, Task, Tree, Warn } from './workspace-domain.mjs'
import { fileLocks } from './workspace-file-locks.mjs'

export interface SnapshotOwner { cwd: string, sessionId: string, taskId: string, createdAt: number }
interface Image { blob: string, mode: number }
interface Entry {
  path: string
  before: Image | null
  after: string | null
  writing?: boolean
  broken?: boolean
  restoring?: boolean
}
interface Journal {
  owner: SnapshotOwner
  directory: string
  id: string
  entries: Entry[]
  rollback?: boolean
  issue?: string
}
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const key = (owner: SnapshotOwner) => digest(JSON.stringify([owner.cwd, owner.sessionId, owner.taskId, owner.createdAt]))
const hex = /^[0-9a-f]{64}$/
const temporary = () => '.pstack-' + randomUUID() + '.tmp'

function privateDirectory(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid()) || (stat.mode & 0o077))
    throw Error('快照目录必须是当前用户的私有目录')
  return true
}

function identity(cwd: string) {
  const stat = statSync(cwd, { bigint: true })
  return JSON.stringify([realpathSync(cwd), String(stat.dev), String(stat.ino)])
}

// Match the exact native edit when possible. Fuzzy or unsupported edits
// may still run, but cannot authorize overwriting an unverified result.
export function intendedContent(args: { content?: unknown, old_string?: unknown, new_string?: unknown, replace_all?: unknown }) {
  const { content, old_string: from, new_string: to, replace_all: all } = args
  return (before: Buffer | undefined) => {
    if (typeof content === 'string' && from === undefined) return content
    if (!before || typeof from !== 'string' || !from || typeof to !== 'string') return
    const original = before.toString('utf8')
    if (!before.equals(Buffer.from(original))) return
    const parts = original.split(from)
    if (parts.length === 2 || (all === true && parts.length > 1)) return parts.join(to)
    return
  }
}
type Expected = ReturnType<typeof intendedContent>

function target(cwd: string, path: string) {
  if (!path || isAbsolute(path) || path !== normalize(path) || /[\0\\]/.test(path) ||
      /^(?:\.git|\.pstack)(?:\/|$)/i.test(path) || !safePath(cwd, path))
    throw Error('不安全的快照路径 ' + path)
  return resolve(cwd, path)
}

// Never follow the last component or block opening a FIFO. Check that the
// version read is still the version at the name before issuing a receipt.
function read(path: string) {
  const initial = lstatSync(path, { throwIfNoEntry: false })
  if (!initial) return null
  if (!initial.isFile() || initial.nlink !== 1) throw Error('拒绝非普通文件或硬链接 ' + path)
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.ino !== initial.ino || stat.dev !== initial.dev)
      throw Error('读取前文件已变化 ' + path)
    const bytes = readFileSync(fd)
    const end = lstatSync(path)
    if (end.dev !== stat.dev || end.ino !== stat.ino || end.ctimeMs !== stat.ctimeMs || bytes.length !== stat.size)
      throw Error('读取时文件已变化 ' + path)
    return { bytes, mode: stat.mode, version: fileFingerprint(stat.mode, bytes) }
  } finally { closeSync(fd) }
}

function publish(path: string, bytes: Buffer | string, mode = 0o600, absent = false, check?: () => void) {
  const tmp = join(dirname(path), temporary())
  const fd = openSync(tmp, 'wx', 0o600)
  try {
    try { writeFileSync(fd, bytes, { flush: true }) }
    finally { closeSync(fd) }
    chmodSync(tmp, mode & 0o777)
    check?.()
    if (absent) linkSync(tmp, path)
    else renameSync(tmp, path)
  } finally {
    try { unlinkSync(tmp) } catch { /* already renamed */ }
  }
}

// A task has a private content store. Only its original bytes are retained.
// No source content is written to workspace state, host events or UI payloads.
export class TaskSnapshots {
  private readonly active = new Map<string, Set<string>>()
  constructor(private readonly root = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'pstack', 'snapshots')) {}

  private directory(owner: SnapshotOwner, create = false) {
    const dir = join(this.root, key(owner))
    if (lstatSync(dirname(this.root), { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error('拒绝通过符号链接访问快照目录')
    if (create) mkdirSync(this.root, { recursive: true, mode: 0o700 })
    privateDirectory(this.root)
    if (create) mkdirSync(dir, { recursive: true, mode: 0o700 })
    privateDirectory(dir)
    return dir
  }

  // Scan once per coordinator restore, independent of the number of past
  // tasks. Only directories already detached by discard are reclaimable.
  inventory(warn: Warn) {
    const result = new Set<string>()
    if (!privateDirectory(this.root) || lstatSync(dirname(this.root)).isSymbolicLink()) return result
    for (const name of readdirSync(this.root)) {
      if (hex.test(name)) result.add(name)
      if (!/^[0-9a-f]{64}\.released-[0-9a-f-]{36}$/.test(name)) continue
      const dir = join(this.root, name)
      try {
        if (privateDirectory(dir)) rmSync(dir, { recursive: true, force: true })
      } catch (error) { warn('清理已释放快照失败 ' + errorMessage(error)) }
    }
    return result
  }

  private load(owner: SnapshotOwner): Journal | undefined {
    const file = read(join(this.directory(owner), 'manifest.json'))
    if (!file) return undefined
    const j: Journal = JSON.parse(file.bytes.toString())
    if (!j.owner || key(j.owner) !== key(owner) || typeof j.directory !== 'string' || typeof j.id !== 'string' || !Array.isArray(j.entries) ||
        j.entries.some(e => !e || typeof e.path !== 'string' ||
          (e.after !== null && !hex.test(e.after)) ||
          (e.before !== null && (!hex.test(e.before.blob) || !Number.isInteger(e.before.mode)))) ||
        new Set(j.entries.map(e => e.path)).size !== j.entries.length)
      throw Error('快照清单损坏，已保留原始副本')
    return j
  }

  private save(j: Journal) {
    publish(join(this.directory(j.owner, true), 'manifest.json'), JSON.stringify(j))
  }

  status(owner: SnapshotOwner) {
    const j = this.load(owner)
    if (!j) return undefined
    const pending = this.active.get(key(owner))
    const uncertain = j.entries.find(e => e.broken || (e.writing && !pending?.has(e.path)))
    const issue = j.issue ?? (uncertain ? '写入回执不连续，保留现场 ' + uncertain.path : undefined)
    return { id: j.id, count: j.entries.length, state: issue ? 'conflict' : j.rollback ? 'pending' : 'saved', issue }
  }

  private current(owner: SnapshotOwner, id: string) {
    const journal = this.load(owner)
    if (!journal || !id || journal.id !== id) throw Error('快照已变化，请刷新后再操作')
    return journal
  }

  // Publish the intent before the native tool starts. Concurrent tools on
  // separate files share the journal, so always reload after awaiting I/O.
  async capture<T>(owner: SnapshotOwner, paths: string[], execute: () => Promise<T>, expected?: Expected) {
    if (!paths.length) return execute()
    const task = key(owner)
    const active = this.active.get(task) ?? new Set<string>()
    const directory = identity(owner.cwd)
    const j: Journal = this.load(owner) ?? { owner, directory, id: '', entries: [] }
    if (directory !== j.directory) throw Error('工作目录已变化，已保留快照')
    if (j.rollback) throw Error('任务正在取消并回滚')
    // Invalidate open confirmations when a new operation is admitted. A
    // confirmation during that operation covers its final receipt as well.
    j.id = randomUUID()
    const files = [...new Set(paths)]
    const initial = new Map<string, string | null>()
    const intended = new Map<string, string>()
    const added: string[] = []
    try {
      for (const path of files) {
        if (active.has(path)) throw Error('该文件正在写入，请等当前操作结束 ' + path)
        const image = read(target(owner.cwd, path))
        const version = image?.version ?? null
        initial.set(path, version)
        const text = expected?.(image?.bytes)
        if (text !== undefined) intended.set(path, digest(text))
        let entry = j.entries.find(e => e.path === path)
        if (!entry) {
          const before = image && { blob: digest(image.bytes), mode: image.mode }
          if (before && image) {
            const dest = join(this.directory(owner, true), before.blob)
            const prior = read(dest)
            if (!prior) {
              publish(dest, image.bytes, 0o600, true)
              added.push(dest)
            } else if (!prior.bytes.equals(image.bytes)) throw Error('原始文件快照已损坏')
          }
          entry = { path, before, after: version }
          j.entries.push(entry)
        } else if (entry.writing || entry.after !== version) entry.broken = true
        entry.writing = true
      }
      this.save(j)
    } catch (error) {
      // No tool ran and this manifest never committed. Never remove a blob
      // referenced by the preceding manifest, including a deduplicated one.
      for (const dest of added) unlinkSync(dest)
      if (added.length) {
        try { rmdirSync(this.directory(owner)) } catch { /* existing manifest or other blobs */ }
      }
      throw error
    }
    for (const file of files) active.add(file)
    this.active.set(task, active)
    let success = false
    try {
      const result = await execute()
      success = !isRecord(result) || (!result.isError && !(Array.isArray(result.content) && result.content.some(p => p?.isError)))
      return result
    } finally {
      try {
        const updated = this.load(owner)
        if (!updated) throw Error('写入过程中快照丢失')
        if (updated.directory !== identity(owner.cwd)) throw Error('写入过程中工作目录已变化')
        for (const entry of updated.entries) {
          if (!initial.has(entry.path)) continue
          delete entry.writing
          const after = read(target(owner.cwd, entry.path))
          const version = after?.version ?? null
          if (initial.get(entry.path) !== version &&
              (!success || (expected && (!after || intended.get(entry.path) !== digest(after.bytes))))) entry.broken = true
          entry.after = version
        }
        this.save(updated)
      } finally {
        for (const file of files) active.delete(file)
        if (!active.size) this.active.delete(task)
      }
    }
  }

  requestRollback(owner: SnapshotOwner, id: string, requested = true) {
    const j = this.current(owner, id)
    j.rollback = requested
    this.save(j)
  }

  pending(owner: SnapshotOwner) {
    return !!this.load(owner)?.rollback
  }

  discard(owner: SnapshotOwner, id: string) {
    this.current(owner, id)
    if (this.active.has(key(owner))) throw Error('文件仍在写入')
    const dir = this.directory(owner)
    // Detach the journal atomically before reclaiming any referenced bytes.
    const retired = dir + '.released-' + randomUUID()
    renameSync(dir, retired)
    rmSync(retired, { recursive: true, force: true })
  }

  // Called synchronously under the directory grant mutex after quiescence.
  // Validate the entire batch before touching any path, then recheck at
  // publication. A completed restore can be replayed after process loss.
  rollback(owner: SnapshotOwner, id: string, blocked?: (paths: string[]) => string | undefined) {
    const j = this.current(owner, id)
    if (this.active.has(key(owner))) throw Error('文件仍在写入')
    const check = (entry: Entry) => {
      const path = target(owner.cwd, entry.path)
      const now = read(path)?.version ?? null
      if (entry.writing || entry.broken) throw Error('写入回执不连续 ' + entry.path)
      const original = entry.before
      const bytes = original && read(join(this.directory(owner), original.blob))?.bytes
      if (original && (!bytes || digest(bytes) !== original.blob)) throw Error('原始文件快照损坏 ' + entry.path)
      const before = original && bytes ? fileFingerprint(original.mode, bytes) : null
      if (entry.restoring && now === before) return
      if (now !== entry.after) throw Error('文件已被其他操作修改 ' + entry.path)
      if (now === before) return
      return { path, bytes, mode: original?.mode }
    }
    try {
      if (identity(owner.cwd) !== j.directory) throw Error('工作目录已变化，已保留快照')
      const conflict = blocked?.(j.entries.map(e => e.path))
      if (conflict) throw Error('写入范围仍由其他操作占用 ' + conflict)
      for (const entry of j.entries) check(entry)
      for (const entry of j.entries) {
        const image = check(entry)
        if (!image) continue
        entry.restoring = true
        this.save(j)
        const verify = () => {
          if (identity(owner.cwd) !== j.directory) throw Error('回滚时工作目录已变化')
          if ((read(target(owner.cwd, entry.path))?.version ?? null) !== entry.after)
            throw Error('回滚时文件已变化 ' + entry.path)
        }
        if (image.bytes) publish(image.path, image.bytes, image.mode, entry.after === null, verify)
        else { verify(); unlinkSync(image.path) }
      }
    } catch (error) {
      j.issue = errorMessage(error)
      this.save(j)
      throw error
    }
    this.discard(owner, id)
  }
}

// The coordinator may hand out a different session on resume. Scope storage
// to a task incarnation, never to the replaceable worker or current turn.
export function workspaceSnapshots(root: string | undefined, withCwdLock: Lock, restorePeers: (cwd: string) => Promise<void>, warn: Warn) {
  const store = new TaskSnapshots(root)
  const tracked = new Set<string>()
  const owner = (tree: Tree, t: Task): SnapshotOwner => ({
    cwd: tree.cwd, sessionId: tree.session.id, taskId: t.id, createdAt: t.createdAt ?? 0,
  })
  function status(tree: Tree, t: Task) {
    if (!tracked.size) return undefined
    const ref = owner(tree, t)
    if (!tracked.has(key(ref))) return undefined
    try { return store.status(ref) }
    catch (error) { warn('快照读取失败 ' + t.id + ' ' + errorMessage(error)); return undefined }
  }
  function discard(ref: SnapshotOwner, id: string) {
    store.discard(ref, id)
    tracked.delete(key(ref))
  }
  function committed(tree: Tree, tasks: Task[], restoring = false) {
    let available: Set<string> | undefined
    if (restoring) {
      try { available = store.inventory(warn) }
      catch (error) { warn('快照目录不可用 ' + errorMessage(error)); return }
      if (!available.size) return
    } else if (!tracked.size) return
    for (const t of tasks) {
      const finished = t.status === 'completed' || t.status === 'cancelled'
      if (!t.goalId || (!available && !finished)) continue
      const ref = owner(tree, t)
      const task = key(ref)
      if (!(available ?? tracked).has(task)) continue
      try {
        const snapshot = store.status(ref)
        if (!snapshot) { tracked.delete(task); continue }
        tracked.add(task)
        if (store.pending(ref)) {
          if (t.status === 'cancelled') continue
          if (available) store.requestRollback(ref, snapshot.id, false)
          else continue
        }
        if (finished) discard(ref, snapshot.id)
      } catch (error) { warn('快照回收失败 ' + t.id + ' ' + errorMessage(error)) }
    }
  }
  async function decide(tree: Tree, t: Task, id: string, keep: boolean) {
    const ref = owner(tree, t)
    if (keep) return discard(ref, id)
    await restorePeers(tree.cwd)
    await withCwdLock(tree.cwd, async () => {
      store.rollback(ref, id, writeScopes => fileLocks(tree).blocker({ writeScopes }))
      tracked.delete(key(ref))
    })
  }
  return {
    committed, status, decide,
    capture<T>(tree: Tree, t: Task, paths: string[], execute: () => Promise<T>, expected: Expected) {
      // Private worktrees use their own checkpoint and publication protocol.
      if (!t.goalId || t.space?.backend === 'git' || !paths.length) return execute()
      const ref = owner(tree, t)
      tracked.add(key(ref))
      return store.capture(ref, paths, execute, expected)
    },
    request(tree: Tree, t: Task, id: string) {
      store.requestRollback(owner(tree, t), id)
    },
    async cancelled(tree: Tree, t: Task) {
      if (!tracked.size) return
      const snapshot = status(tree, t)
      if (snapshot && store.pending(owner(tree, t))) {
        if (t.status !== 'cancelled') {
          if (t.error) store.requestRollback(owner(tree, t), snapshot.id, false)
          return
        }
        try { await decide(tree, t, snapshot.id, false) }
        catch (error) { warn('文件回滚未完成 ' + t.id + ' ' + errorMessage(error)) }
      }
    },
  }
}
