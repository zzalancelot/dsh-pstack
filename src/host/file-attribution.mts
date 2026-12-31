import { writers } from './write-tools.mjs'
import { isRecord } from '../shared/contracts.mjs'

interface Proof { path: string; beforeHash: string; afterHash: string }
export interface WritingEvidence extends Proof {
  actor: string
  route: string
  tool: string
  callId: string | undefined
  runId: string | null
}
interface Start {
  actor: string
  callId?: string | undefined
  name: string
  args?: unknown
  actorCwd?: string | undefined
  runId?: string | undefined
}
interface Mutation {
  id: string | symbol
  callId: string | undefined
  actor: string
  runId: string | undefined
  name: string
  known: boolean
  paths: string[]
  route: string | undefined
  conflict: boolean
  done: boolean
  before: Map<string, string | null>
  emitted?: boolean
  success?: boolean
  proofs?: Proof[]
}

import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve, relative, sep, isAbsolute } from 'node:path'
import { execFileSync } from 'node:child_process'

const inside = (root: string, path: string) => { const rel = relative(root, path); return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep) }

/** File-tool evidence is independent of other agents' lifetimes. An opaque
 * shell/patch or a concurrent writer to the same file still prevents proof.
 */
export function createFileAttribution(cwd: string, decisionLog: string, getRoute: (actor: string) => string | undefined, onProof: (proof: WritingEvidence) => void) {
  let root: string | undefined
  try { root = realpathSync(cwd) } catch { /* An unavailable workspace yields no file proof. */ }
  const records = new Map<string | symbol, Mutation>()
  const target = (path: string, actorCwd?: string) => {
    if (!root) return null
    try {
      const absolute = resolve(actorCwd ?? cwd, path)
      let parent = absolute
      while (true) { try { realpathSync(parent); break } catch (error) { if (!isRecord(error) || error.code !== 'ENOENT') return null; parent = dirname(parent) } }
      const canonical = resolve(realpathSync(parent), relative(parent, absolute))
      if (!inside(root, canonical)) return null
      const rel = relative(root, canonical).split(sep).join('/')
      if (rel === decisionLog || rel.split('/').some(part => ['.git', '.pstack', 'node_modules', '.venv', 'venv', '__pycache__'].includes(part))) return null
      return canonical
    } catch { return null }
  }
  const snapshot = (path: string) => {
    if (!root) return null
    try {
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * 1024 * 1024) return null
      if (!inside(root, realpathSync(path))) return null
      return createHash('sha256').update(String(stat.mode) + '\0').update(readFileSync(path)).digest('hex')
    } catch (error) { return isRecord(error) && error.code === 'ENOENT' ? 'missing' : null }
  }
  const eligible = (path: string) => {
    if (!root) return false
    try { execFileSync('git', ['check-ignore', '--no-index', '-q', '--', relative(root, path)], { cwd, stdio: 'ignore', timeout: 3000 }); return false }
    catch (error) { return isRecord(error) && (error.status === 1 || error.status === 128 || error.code === 'ENOENT') }
  }
  const flush = (actor: string) => {
    for (const record of records.values()) {
      if (record.actor !== actor || !record.done || !record.success || record.conflict || record.emitted) continue
      const route = record.route || getRoute(actor)
      if (!route) continue
      for (const proof of record.proofs ?? []) onProof({ ...proof, actor, route, tool: record.name, callId: record.callId, runId: record.runId ?? null })
      record.emitted = true
    }
  }
  return {
    begin({ callId, actor, name, args = {}, actorCwd, runId }: Start) {
      const identified = callId !== undefined
      const id = identified ? `${actor}:${callId}` : Symbol('unidentified-mutator')
      if (records.has(id)) return records.get(id)
      const path = isRecord(args) ? args.file_path ?? args.path : undefined
      const known = identified && writers.has(name) && typeof path === 'string'
      const canonical = known ? target(path, actorCwd) : null
      const paths = canonical ? [canonical] : []
      const record: Mutation = { id, callId, actor, runId, name, known, paths, route: getRoute(actor), conflict: false, done: false,
        before: new Map(paths.map(file => [file, snapshot(file)])) }
      for (const peer of records.values()) {
        if (!peer.done && (!peer.known || !known || peer.paths.some(file => record.paths.includes(file)))) peer.conflict = record.conflict = true
      }
      records.set(id, record)
      if (records.size > 4096) { const oldest = [...records.values()].find(item => item.done); if (oldest) records.delete(oldest.id) }
      return record
    },
    finish(record: Mutation | undefined, success: boolean) {
      if (!record || record.done) return record
      record.done = true; record.success = success
      record.proofs = []
      for (const path of record.paths) {
        const beforeHash = record.before.get(path), afterHash = snapshot(path)
        if (root && beforeHash && afterHash && beforeHash !== afterHash && eligible(path)) record.proofs.push({ path: relative(root, path).split(sep).join('/'), beforeHash, afterHash })
      }
      flush(record.actor)
      return record
    },
    result(actor: string, callId: string | undefined, success: boolean) { return this.finish(records.get(`${actor}:${callId}`), success) },
    flush,
  }
}
