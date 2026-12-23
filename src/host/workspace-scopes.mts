import { lstatSync, statSync } from 'node:fs'
import { isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import type { Task } from './workspace-domain.mjs'
import { filePool, resourcePools } from './workspace-resources.mjs'

function scopePath(value: unknown, field: 'writeScopes' | 'preemptiveFiles') {
  if (typeof value !== 'string' || !value.trim() || isAbsolute(value) || value.includes('\\') || value.includes('\0') ||
    value.split('/').includes('..')) throw new Error(field + ' must contain relative paths within the workspace')
  const exact = field === 'preemptiveFiles'
  if (exact && value.endsWith('/')) throw new Error(`preemptiveFiles must name exact file paths without a trailing slash: ${value}`)
  const path = normalize(value).replace(/\/$/, '').normalize('NFC')
  // Pool identifiers are trimmed. Check after normalization because "file /." becomes "file ".
  if (exact && path !== path.trim()) throw new Error(`preemptiveFiles must not have leading or trailing whitespace: ${value}`)
  if (!path || path === '.' || /^(?:\.git|\.pstack)(?:\/|$)/i.test(path)) throw new Error('Specify a module path within the workspace')
  return path
}

export function scopes(values: unknown = []) {
  if (!Array.isArray(values)) throw new Error('writeScopes must be an array')
  return [...new Set(values.map(value => scopePath(value, 'writeScopes')))]
}

function existingDirectory(cwd: string, path: string) {
  if (!cwd) return false
  try { return statSync(resolve(cwd, path)).isDirectory() } catch { return false }
}

// Exact scope entries become implicit file pools. Missing files can be created later.
export function preemptiveFiles(values: unknown = [], writeScopes: string[] = [], cwd: string) {
  if (!Array.isArray(values)) throw new Error('preemptiveFiles must be an array')
  const files = [...new Set(values.map(value => scopePath(value, 'preemptiveFiles')))]
  for (const file of files) {
    if (!writeScopes.includes(file)) throw new Error(`preemptiveFiles must be exact writeScopes entries: ${file}`)
    if (existingDirectory(cwd, file)) throw new Error(`preemptiveFiles must name exact files, not directories: ${file}`)
  }
  return files
}
// Merge each preemptive file into an implicit file:<path> pool with any explicit
// resourcePools. resourcePools() keeps the duplicate-name/candidate validation.
export function mergedResourcePools(preemptive: string[] = [], explicit: Task['resourcePools']) {
  const implicit = preemptive.map(filePool).map(name => ({ name, candidates: [name] }))
  const combined = [...implicit, ...(explicit ?? [])]
  return combined.length ? resourcePools(combined) : undefined
}

// Recheck the actual filesystem at use time, even for a normalized scope.
export function safePath(cwd: string, path: unknown) {
  if (typeof path !== 'string') return false
  const rel = relative(cwd, resolve(cwd, path))
  if (!rel || rel.startsWith('..' + sep) || rel === '..' || isAbsolute(rel)) return false
  let cursor = cwd
  for (const name of rel.split(sep)) {
    cursor = resolve(cursor, name)
    const stat = lstatSync(cursor, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink > 1)) return false
  }
  return true
}
