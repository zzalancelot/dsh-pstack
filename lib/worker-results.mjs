import { createHash, randomUUID } from 'node:crypto'
import { readdir, realpath, lstat } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { projectFingerprint } from './project-checks.mjs'

const size = 4096
const pages = new WeakMap()

// Only retain text already returned by the host for this assignment.
export function pageText(task, text) {
  if (text.length <= size) return text
  const id = indexText(task, text)
  return slice(pages.get(task).get(id), id, 0, text.length, task.native)
}
function indexText(task, text) {
  let cache = pages.get(task)
  if (!cache) pages.set(task, cache = new Map())
  const id = randomUUID()
  cache.set(id, text.slice(0, 512 * 1024))
  if (cache.size > 8) cache.delete(cache.keys().next().value)
  return id
}
function slice(text, id, offset, length = text.length, taskNative = false) {
  const next = offset + size
  const hint = next < text.length ? (taskNative ? 'pstack_worker ' : 'pstack_work ') + JSON.stringify({ action: 'page', pageId: id, offset: next }) : 'end'
  return text.slice(offset, next) + '\n[' + hint + (length > text.length ? '; capped, narrow query' : '') + ']'
}
export function readPage(task, id, offset, session) {
  let text = pages.get(task)?.get(id)
  // Only a visible pstack reduction in the same assignment may reference a
  // logged result. Re-derive the source so later host redactions still apply.
  if (typeof id === 'string' && /^read-\d+$/.test(id) && session?.id === task.sessionId) {
    const seq = Number(id.slice(5))
    if (Number.isSafeInteger(seq) && seq >= (task.eventStart ?? 0) && session.isOwnSeq?.(seq)) {
      const marker = session.surface.nodes.map(i => session.eventAt(i)).find(e =>
        e.type === 'tool/result' && e.surfaceOp?.op === 'replace' && e.surfaceOp.startSeq === seq &&
        e.surfaceOp.endSeq === seq && e.sourceEventSeqs?.[0] === seq &&
        session.deriveEventMessage(e)?.content?.[0]?.text?.endsWith(JSON.stringify({ action: 'page', pageId: id, offset: 0 }) + ']'))
      const original = session.eventAt(seq)
      if (marker && original?.type === 'tool/result' && marker.data.message.toolCallId === original.data.message.toolCallId)
        text = session.deriveEventMessage(original)?.content?.[0]?.text
    }
  }
  if (!text || !Number.isSafeInteger(offset) || offset < 0 || offset >= text.length)
    throw new Error('Page unavailable. Narrow the original query.')
  return { text: slice(text, id, offset, text.length, task.native) }
}

// A source fingerprint excludes ignored files. Validate directory membership
// separately so an ignored addition or a swapped directory invalidates counts.
const inventories = new Map()
async function stamp(path) {
  const s = await lstat(path, { bigint: true })
  if (!s.isDirectory()) throw new Error('Directory changed during inventory')
  return [s.dev, s.ino, s.mtimeNs, s.ctimeNs].join(':')
}
async function unchanged(dirs, signal) {
  for (const [path, previous] of dirs) {
    signal?.throwIfAborted()
    try { if (await stamp(path) !== previous) return false } catch { return false }
  }
  return true
}

// Fixed workspace root, no supplied paths, no shell, no symlink traversal.
export async function inventory(cwd, task, signal) {
  const before = await projectFingerprint(cwd, task.auditLog, task.writeScopes)
  const root = await realpath(cwd)
  const cached = inventories.get(root)
  if (cached?.fingerprint === before && task.role !== 'acceptance' && await unchanged(cached.dirs, signal)) {
    return { ...cached.result, at: Date.now(), listing: pageText(task, cached.listing), reused: true }
  }
  const dirs = new Map()
  const top = [], tests = [], files = []
  const ignored = new Set(['node_modules', '.git', '.pstack'])
  const extensions = Object.create(null)
  let count = 0, lib = 0, links = 0
  async function walk(dir) {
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
      if (/(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$/i.test(name)) tests.push(name)
    }
  }
  await walk('')
  const fingerprint = await projectFingerprint(cwd, task.auditLog, task.writeScopes)
  if (before !== fingerprint || !await unchanged(dirs, signal)) throw new Error('Project changed during inventory')
  const stats = { regularFiles: files.length, lib, extensions, tests: tests.length, top: top.length, linksSkipped: links,
    excluded: [...ignored], match: 'test(s)/, __tests__/, *.test.*, *.spec.*, test_*.py (recursive, case insensitive)' }
  const listing = JSON.stringify({ top, tests, files })
  const listingHash = createHash('sha256').update(listing).digest('hex')
  const result = { listingHash, suite: 'inventory', fingerprint, passed: true, terminal: true, exitCode: 0, output: JSON.stringify(stats) }
  if (listing.length <= 512 * 1024) {
    inventories.set(root, { dirs, result, listing, fingerprint })
    if (inventories.size > 8) inventories.delete(inventories.keys().next().value)
  }
  return { ...result, at: Date.now(), listing: pageText(task, listing) }
}
