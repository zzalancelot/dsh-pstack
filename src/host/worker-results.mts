import { inTaskRange } from './workspace-state.mjs'
import type { Session, Task } from './workspace-domain.mjs'
import type { Agent } from './capability-services.mjs'
import type { createCapabilityPool } from './capability-pool.mjs'
import type { WorkerInput } from './workspace-services.mjs'
import { isRecord } from '../shared/contracts.mjs'

type PageTask = Pick<Task, 'sessionId' | 'eventStart' | 'eventEnd'> & {native?: boolean}
interface Inventory {
  dirs: Map<string,string>
  result: { listingHash: string, suite: string, fingerprint: string, passed: boolean, terminal: boolean, exitCode: number, output: string }
  lists: {top: [string,string][], files: string[], tests: string[], namedTests: string[], helpers: string[], fixtures: string[]}
  fingerprint: string
}
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { createHash, randomUUID } from 'node:crypto'
import { readdir, realpath, lstat } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { projectFingerprint } from './project-checks.mjs'

const size = 4096
const pages = new WeakMap<object, Map<string, string>>()
const snapshots = new WeakMap<object, {bytes: number, entries: Map<string, Buffer>}>()
const inventoriesByTask = new WeakMap<Task, Inventory>()
const capacity = 4 * 1024 * 1024

// Only retain text already returned by the host for this assignment.
export function pageText(task: PageTask, text: string) {
  if (text.length <= size) return text
  const {id, stored} = indexText(task, text)
  return slice(stored, id, 0, text.length, task.native)
}
function indexText(task: PageTask, text: string) {
  let cache = pages.get(task)
  if (!cache) pages.set(task, cache = new Map())
  const id = randomUUID()
  const stored = text.slice(0, 512 * 1024)
  cache.set(id, stored)
  if (cache.size > 8) {
    const first = cache.entries().next()
    if (first.done) throw new Error('Empty read cache')
    const [key, original] = first.value
    cache.delete(key)
    let archive = snapshots.get(task)
    if (!archive) snapshots.set(task, archive = { bytes: 0, entries: new Map() })
    const packed = deflateRawSync(original, { level: 1 })
    archive.entries.set(key, packed)
    archive.bytes += packed.length
    while (archive.bytes > capacity || archive.entries.size > 128) {
      const oldest = archive.entries.entries().next()
      if (oldest.done) break
      const [old, data] = oldest.value
      archive.entries.delete(old)
      archive.bytes -= data.length
    }
  }
  return {id, stored}
}
function slice(text: string, id: string, offset: number, length = text.length, taskNative = false) {
  const next = offset + size
  const hint = next < text.length ? (taskNative ? 'pstack_worker ' : 'pstack_work ') + JSON.stringify({ action: 'page', pageId: id, offset: next }) : 'end'
  return text.slice(offset, next) + '\n[' + hint + (length > text.length ? '; capped, narrow query' : '') + ']'
}
export function workerPage(pool: ReturnType<typeof createCapabilityPool>, agent: Agent & {session: Session},
  task: PageTask, args: Pick<WorkerInput, 'pageId' | 'offset'>) {
  const toolPage = typeof args.pageId === 'string' && /^tool-\d+$/.test(args.pageId)
  if (!toolPage && !task.native && !pool.canRead(agent))
    throw new Error('Request filesystem.read first via pstack_work({"action":"capabilities","capability":"filesystem.read"}). Only replay page IDs from this task.')
  let tool = 'read'
  const page = readPage(task, args.pageId, args.offset === undefined ? 0 : args.offset, agent.session, name => {
    tool = name
    return pool.canReplay(agent, name)
  })
  pool.noteUse(agent, tool)
  return page
}

export function readPage(task: PageTask, id: string | undefined, offset: number | undefined, session: Session,
  canReplay?: (name: string) => boolean): {text: string} {
  if (typeof id !== 'string' || typeof offset !== 'number') throw new Error('Page unavailable. Do not retry this page and offset. Narrow the original query or read the missing lines by path.')
  let text = pages.get(task)?.get(id)
  if (!text) {
    const packed = snapshots.get(task)?.entries.get(id)
    if (packed) text = inflateRawSync(packed, { maxOutputLength: 2 * 1024 * 1024 }).toString()
  }
  // Only a visible pstack reduction in the same assignment may reference a
  // logged result. Re-derive the source so later host redactions still apply.
  if (/^(?:read|tool)-\d+$/.test(id) && session?.id === task.sessionId) {
    const seq = Number(id.slice(5))
    if (Number.isSafeInteger(seq) && inTaskRange(task, seq) && session.isOwnSeq?.(seq)) {
      const marker = session.surface?.nodes?.map(i => session.eventAt?.(i)).find(e =>
        e?.type === 'tool/result' && e.surfaceOp?.op === 'replace' && e.surfaceOp.startSeq === seq &&
        e.surfaceOp.endSeq === seq && e.sourceEventSeqs?.[0] === seq &&
        session.deriveEventMessage?.(e)?.content?.[0]?.text?.endsWith(JSON.stringify({ action: 'page', pageId: id, offset: 0 }) + ']'))
      const original = session.eventAt?.(seq)
      const callId = marker?.data.message?.toolCallId
      if (typeof callId === 'string' && callId && original?.type === 'tool/result' && callId === original.data.message?.toolCallId) {
        if (id.startsWith('tool-')) {
          const call = session.snapshotEvents().findLast(e => e.seq < seq && inTaskRange(task, e.seq) &&
            e.type === 'assistant/message' && session.isOwnSeq?.(e.seq) &&
            e.data.message?.content.some(p => p.type === 'tool-call' && p.id === callId))
          const name = call?.data.message?.content.find(p => p.type === 'tool-call' && p.id === callId)?.name
          if (!name || !canReplay?.(name)) throw new Error('Request the original capability and authorization before replay.')
        }
        text = session.deriveEventMessage?.(original)?.content?.[0]?.text
      }
    }
  }
  if (!text || !Number.isSafeInteger(offset) || offset < 0 || offset >= text.length)
    throw new Error('Page unavailable. Do not retry this page and offset. Narrow the original query or read the missing lines by path.')
  // A compacted tool result may itself be the first page of a longer read.
  const link = text.slice(size).match(/^\n\[pstack_(?:work|worker) (\{.+\})\]$/)
  if (link && id.startsWith('read-')) {
    let target: unknown
    try { target = JSON.parse(link[1] ?? '') } catch {}
    if (isRecord(target) && typeof target.pageId === 'string' && target.action === 'page' && target.offset === size && /^[a-f0-9-]{36}$/.test(target.pageId)) {
      if (offset >= size) return readPage(task, target.pageId, offset, session)
      return { text: text.slice(offset) }
    }
  }
  return { text: slice(text, id, offset, text.length, task.native) }
}

// A source fingerprint excludes ignored files. Validate directory membership
// separately so an ignored addition or a swapped directory invalidates counts.
const inventories = new Map<string, Inventory>()
async function stamp(path: string) {
  const s = await lstat(path, { bigint: true })
  if (!s.isDirectory()) throw new Error('Directory changed during inventory')
  return [s.dev, s.ino, s.mtimeNs, s.ctimeNs].join(':')
}
async function unchanged(dirs: Map<string, string>, signal?: AbortSignal) {
  for (const [path, previous] of dirs) {
    signal?.throwIfAborted()
    try { if (await stamp(path) !== previous) return false } catch { return false }
  }
  return true
}

// Fixed workspace root, no supplied paths, no shell, no symlink traversal.
export async function inventory(cwd: string, task: Task, signal?: AbortSignal) {
  const before = await projectFingerprint(cwd, task.auditLog, task.writeScopes)
  const root = await realpath(cwd)
  const cached = inventories.get(root)
  if (cached?.fingerprint === before && task.role !== 'acceptance' && await unchanged(cached.dirs, signal)) {
    inventoriesByTask.set(task, cached)
    return { ...cached.result, at: Date.now(), reused: true }
  }
  const dirs = new Map<string,string>()
  const top: [string,string][] = [], tests: string[] = [], namedTests: string[] = [], fixtures: string[] = [], helpers: string[] = [], files: string[] = []
  const ignored = new Set(['node_modules', '.git', '.pstack'])
  const extensions: Record<string, number> = Object.create(null)
  let count = 0, lib = 0, links = 0
  async function walk(dir: string) {
    signal?.throwIfAborted()
    const path = join(root, dir)
    if (await realpath(path) !== path) throw new Error('Directory changed during inventory')
    dirs.set(path, await stamp(path))
    const entries = await readdir(path, { withFileTypes: true })
    for (const e of entries.sort((a,b) => a.name.localeCompare(b.name))) {
      if (++count > 20000) throw new Error('Inventory exceeds 20000 entries. Narrow scope with glob.')
      if (ignored.has(e.name)) continue
      const name = dir ? dir + '/' + e.name : e.name
      if (!dir) top.push([name, e.isDirectory() ? 'dir' : e.isFile() ? 'file' : e.isSymbolicLink() ? 'link' : 'other'])
      if (e.isDirectory()) await walk(name)
      if (e.isSymbolicLink()) links++
      if (!e.isFile()) continue
      files.push(name)
      if (name.startsWith('lib/')) {
        lib++
        const ext = extname(name) || '(none)'
        extensions[ext] = (extensions[ext] ?? 0) + 1
      }
      if (/\.test\.[^.]+$/i.test(e.name)) namedTests.push(name)
      const source = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|swift|rb|php|cs|cpp|cc|c|sh|scala|exs|dart)$/i.test(name)
      const named = /[._](?:test|spec)\.[^.]+$|^test_/i.test(e.name) || /Test\.[^.]+$/.test(e.name)
      const helper = /(?:^|[-._])(?:test-helper|helpers?|utils?|setup|support)(?:[-._]|$)|^test-/i.test(e.name)
      const inTests = /(^|\/)(?:tests?|__tests__)(?:\/|$)/i.test(dir)
      if (/(^|\/)(?:__fixtures__|fixtures?|corpus|lean-corpus|testdata|__snapshots__)(\/|$)/i.test(dir)) fixtures.push(name)
      else if (source && named) tests.push(name)
      else if (source && (inTests || (helper && /test/i.test(e.name)))) helpers.push(name)
      else if (inTests) fixtures.push(name)
    }
  }
  await walk('')
  const fingerprint = await projectFingerprint(cwd, task.auditLog, task.writeScopes)
  if (before !== fingerprint || !await unchanged(dirs, signal)) throw new Error('Project changed during inventory')
  const stats = { regularFiles: files.length, lib, extensions, tests: tests.length, namedTests: namedTests.length, fixtures: fixtures.length, helpers: helpers.length,
    top: top.length, linksSkipped: links, excluded: [...ignored], match: 'namedTests=*.test.*; tests=test/spec naming conventions excluding fixtures; unnamed test directory sources are helpers (heuristic)' }
  const lists = { top, tests, namedTests, fixtures, helpers, files }
  const listing = JSON.stringify(lists)
  const listingHash = createHash('sha256').update(listing).digest('hex')
  const result = { listingHash, suite: 'inventory', fingerprint, passed: true, terminal: true, exitCode: 0, output: JSON.stringify(stats) }
  const snapshot = { dirs, result, lists, fingerprint }
  inventoriesByTask.set(task, snapshot)
  if (listing.length <= 512 * 1024) {
    inventories.set(root, snapshot)
    if (inventories.size > 8) {
      const oldest = inventories.keys().next()
      if (!oldest.done) inventories.delete(oldest.value)
    }
  }
  return { ...result, at: Date.now() }
}

// Only the latest successful inventory of this assignment can authorize a page.
// On reload reconstruct the exact snapshot or require a fresh check.
export async function inventoryQuery(cwd: string, task: Task, args: WorkerInput, signal: AbortSignal) {
  const check = task.checks?.findLast(c => c.suite === 'inventory')
  if (!check?.passed || !check.listingHash) throw new Error('Run pstack_check suite=inventory first')
  let snapshot = inventoriesByTask.get(task)
  if (!snapshot || snapshot.result.listingHash !== check.listingHash) {
    await inventory(cwd, task, signal)
    snapshot = inventoriesByTask.get(task)
  }
  if (!snapshot || snapshot.result.listingHash !== check.listingHash || snapshot.fingerprint !== check.fingerprint)
    throw new Error('Inventory changed. Run pstack_check suite=inventory again.')
  const { query = 'top', scope = '', offset = 0 } = args
  if (!Number.isSafeInteger(offset) || offset < 0 || typeof scope !== 'string' || (scope && scope.split('/').some(s => !s || s === '.' || s === '..' || s.includes('\\'))))
    throw new Error('Expected a relative directory and nonnegative offset')
  const { lists } = snapshot
  if (query === 'top' && scope) throw new Error('top is project-wide')
  const source = query === 'extensions' ? lists.files :
    query === 'files' || query === 'tests' || query === 'fixtures' || query === 'helpers' || query === 'top' || query === 'namedTests'
      ? lists[query] : undefined
  if (!source) throw new Error('Unknown inventory query')
  const rows = scope ? source.filter(name => typeof name === 'string' && name.startsWith(scope + '/')) : source
  const result = { checkId: check.id, query, count: rows.length }
  if (query === 'extensions') {
    const counts: Record<string, number> = Object.create(null)
    for (const name of rows) if (typeof name === 'string') counts[extname(name) || '(none)'] = (counts[extname(name) || '(none)'] ?? 0) + 1
    return { ...result, extensions: counts }
  }
  if (args.summaryOnly) return result
  const items = []
  let length = 0
  for (const row of rows.slice(offset, offset + 100)) {
    length += JSON.stringify(row).length + 1
    if (length > size && items.length) break
    items.push(row)
  }
  const end = offset + items.length
  return { ...result, items, nextOffset: end < rows.length ? end : null }
}
