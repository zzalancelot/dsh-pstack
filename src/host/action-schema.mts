import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isRecord, isSessionId } from '../shared/contracts.mjs'
import type { StoredAction } from './action-contracts.mjs'

export const PROJECT_ACTION_FILES = ['pstack.actions.json', '.pstack/actions.json'] as const

/** Where global pills live, shared across workspaces. */
export const GLOBAL_ACTION_FILE_NAME = 'actions.json'

/**
 * Resolve the global pill store path. `$PSTACK_GLOBAL_ACTIONS` overrides for
 * tests and integrations; otherwise the store is `$DSH_HOME/pstack/actions.json`
 * with a `~/.dsh` fallback.
 */
export function globalActionsPath() {
  const override = process.env.PSTACK_GLOBAL_ACTIONS
  if (typeof override === 'string' && override.trim() !== '') return resolve(override)
  const dshHome = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? resolve(process.env.DSH_HOME)
    : join(homedir(), '.dsh')
  return join(dshHome, 'pstack', GLOBAL_ACTION_FILE_NAME)
}

export const MAX_ACTIONS = 8
export const MAX_ID_LENGTH = 64
export const MAX_LABEL_LENGTH = 24
export const MAX_COMMAND_LENGTH = 4000
export const MAX_PROMPT_LENGTH = 8000
export const MAX_DESCRIPTION_LENGTH = 200
export const MAX_OUTPUT_LENGTH = 12000
export const DEFAULT_TIMEOUT_MS = 120000
export const MIN_TIMEOUT_MS = 1000
export const MAX_TIMEOUT_MS = 600000
export const DEFAULT_WAIT_MS = 600000
export const MIN_WAIT_MS = 10000
export const MAX_WAIT_MS = 1200000
export const MAX_REMOTE_NAME_BYTES = 220
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
/** A project action request failed in a way the route can report. */
export class ProjectActionError extends Error {
  readonly status: number
  readonly code: string
  constructor(message: string, status = 500, code = 'PROJECT_ACTION_ERROR') {
    super(message)
    this.name = 'ProjectActionError'
    this.status = status
    this.code = code
  }
}

export function inside(root: string, target: string) {
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export function randomId8() {
  return randomBytes(4).toString('hex')
}

/** Validate a `kind: "remote-package"` entry's extra fields, or report and skip. */
function validateRemotePackageFields(raw: Record<string, unknown>, id: string, issues: string[]) {
  const fail = (message: string) => {
    issues.push(message)
    return null
  }

  const bundleCommand = typeof raw.bundleCommand === 'string' ? raw.bundleCommand.trim() : ''
  if (bundleCommand === '' || bundleCommand.includes('\0') || bundleCommand.length > MAX_COMMAND_LENGTH) {
    return fail(`动作 ${id} 的 bundleCommand 需要是非空字符串，且最多 ${MAX_COMMAND_LENGTH} 个字符。`)
  }

  const bundleName = typeof raw.bundleName === 'string' ? raw.bundleName : ''
  if (bundleName === '' || bundleName.includes('\0') || bundleName.length > 256 || !bundleName.includes('{sha8}')) {
    return fail(`动作 ${id} 的 bundleName 需要是包含 {sha8} 占位符的非空模板字符串。`)
  }

  const buildMessage = typeof raw.buildMessage === 'string' ? raw.buildMessage.trim() : ''
  if (buildMessage === '' || buildMessage.includes('\0') || buildMessage.length > MAX_PROMPT_LENGTH) {
    return fail(`动作 ${id} 的 buildMessage 需要是非空字符串，且最多 ${MAX_PROMPT_LENGTH} 个字符。`)
  }

  const deployCommand = typeof raw.deployCommand === 'string' ? raw.deployCommand.trim() : ''
  if (deployCommand === '' || deployCommand.includes('\0') || deployCommand.length > MAX_COMMAND_LENGTH || !deployCommand.includes('{localPath}')) {
    return fail(`动作 ${id} 的 deployCommand 需要是包含 {localPath} 占位符的非空字符串。`)
  }

  const remote = raw.remote
  if (!isRecord(remote)) {
    return fail(`动作 ${id} 的 remote 需要是包含 backend、hostId、workspaceId、sessionId 的对象。`)
  }
  const remoteFields = { backend: '', hostId: '', workspaceId: '', sessionId: '' }
  for (const key of ['backend', 'hostId', 'workspaceId', 'sessionId'] as const) {
    const value = typeof remote[key] === 'string' ? remote[key].trim() : ''
    if (value === '' || value.includes('\0') || value.length > 128) {
      return fail(`动作 ${id} 的 remote.${key} 需要是非空字符串，且不能包含 NUL。`)
    }
    remoteFields[key] = value
  }
  if (!isSessionId(remoteFields.sessionId)) {
    return fail(`动作 ${id} 的 remote.sessionId 格式无效。`)
  }

  const waitMs = raw.waitMs === undefined ? DEFAULT_WAIT_MS : raw.waitMs
  if (typeof waitMs !== 'number' || !Number.isInteger(waitMs) || waitMs < MIN_WAIT_MS || waitMs > MAX_WAIT_MS) {
    return fail(`动作 ${id} 的 waitMs 需要是 ${MIN_WAIT_MS}–${MAX_WAIT_MS} 的整数。`)
  }

  return { bundleCommand, bundleName, buildMessage, deployCommand, remote: remoteFields, waitMs }
}

/**
 * Validate one already-identified action entry and return its normalized shape,
 * or null when the entry is invalid (issues are appended). Shared by the parser
 * and duplicate-id repair so both agree on exactly which entries are exposed.
 */
export function normalizeActionEntry(raw: Record<string, unknown>, id: string,
  { global, root, issues }: { global: boolean; root: string; issues: string[] }): StoredAction | null {
  const label = typeof raw.label === 'string' ? raw.label.trim() : ''
  if (label === '' || label.length > MAX_LABEL_LENGTH) {
    issues.push(`动作 ${id} 的 label 需要是 1–${MAX_LABEL_LENGTH} 个字符。`)
    return null
  }

  const description = raw.description === undefined ? '' : raw.description
  if (typeof description !== 'string' || description.length > MAX_DESCRIPTION_LENGTH) {
    issues.push(`动作 ${id} 的 description 需要是字符串，且最多 ${MAX_DESCRIPTION_LENGTH} 个字符。`)
    return null
  }

  const confirm = raw.confirm === undefined ? true : raw.confirm
  if (typeof confirm !== 'boolean') {
    issues.push(`动作 ${id} 的 confirm 需要是 true 或 false。`)
    return null
  }

  const skill = typeof raw.skill === 'string' ? raw.skill.trim() : ''

  const timeoutMs = raw.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : raw.timeoutMs
  if (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
    issues.push(`动作 ${id} 的 timeoutMs 需要是 ${MIN_TIMEOUT_MS}–${MAX_TIMEOUT_MS} 的整数。`)
    return null
  }

  if (raw.kind === 'remote-package') {
    const fields = validateRemotePackageFields(raw, id, issues)
    if (fields === null) return null
    return { id, label, description: description.trim(), kind: 'remote-package', confirm, timeoutMs, ...fields, ...(skill === '' ? {} : { skill }) }
  }

  const command = typeof raw.command === 'string' ? raw.command.trim() : ''
  const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : ''
  if ((command === '') === (prompt === '')) {
    issues.push(`动作 ${id} 需要且只能设置 command 或 prompt 之一。`)
    return null
  }
  if (command !== '' && (command.length > MAX_COMMAND_LENGTH || command.includes('\0'))) {
    issues.push(`动作 ${id} 的 command 最多 ${MAX_COMMAND_LENGTH} 个字符，且不能包含 NUL。`)
    return null
  }
  if (prompt !== '' && (prompt.length > MAX_PROMPT_LENGTH || prompt.includes('\0'))) {
    issues.push(`动作 ${id} 的 prompt 最多 ${MAX_PROMPT_LENGTH} 个字符，且不能包含 NUL。`)
    return null
  }

  let workdir
  if (command !== '' && !global) {
    const rawCwd = raw.cwd === undefined ? '.' : raw.cwd
    if (typeof rawCwd !== 'string' || rawCwd.includes('\0')) {
      issues.push(`动作 ${id} 的 cwd 需要是相对工作区的路径。`)
      return null
    }
    workdir = resolve(root, rawCwd)
    if (!inside(root, workdir)) {
      issues.push(`动作 ${id} 的 cwd 超出了当前工作区。`)
      return null
    }
  }

  if (command !== '') {
    return { id, label, description: description.trim(), kind: 'command', command, confirm, timeoutMs, ...(workdir === undefined ? {} : { workdir }), ...(skill === '' ? {} : { skill }) }
  }
  return { id, label, description: description.trim(), kind: 'prompt', prompt, confirm, timeoutMs, ...(skill === '' ? {} : { skill }) }
}

/**
 * Validate one JSON document. Invalid entries are reported and skipped so a
 * typo in one action does not hide the other project shortcuts.
 */
export function parseProjectActions(text: string, cwd: string, options: { global?: boolean } = {}) {
  const global = options.global === true
  const root = resolve(global ? '/' : cwd)
  let parsed: unknown
  try {
    parsed = JSON.parse(String(text).replace(/^\uFEFF/, ''))
  } catch {
    return { actions: [], issues: ['pstack.actions.json 不是有效 JSON。'] }
  }

  const list: unknown[] | null = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.actions)
      ? parsed.actions
      : null
  if (list === null) return { actions: [], issues: ['格式应为 { "actions": [...] } 或动作数组。'] }

  const actions = []
  const issues = []
  const seen = new Set<string>()
  for (const [index, raw] of list.entries()) {
    if (actions.length >= MAX_ACTIONS) {
      issues.push(`最多显示 ${MAX_ACTIONS} 个项目动作，其余条目已忽略。`)
      break
    }
    if (!isRecord(raw)) {
      issues.push(`第 ${index + 1} 项不是对象。`)
      continue
    }

    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!ID_PATTERN.test(id) || id.length > MAX_ID_LENGTH) {
      issues.push(`第 ${index + 1} 项的 id 只能包含字母、数字、下划线和连字符。`)
      continue
    }
    if (seen.has(id)) {
      issues.push(`动作 id 重复：${id}。`)
      continue
    }

    const action = normalizeActionEntry(raw, id, { global, root, issues })
    if (action === null) continue
    seen.add(id)
    actions.push(action)
  }
  return { actions, issues }
}
