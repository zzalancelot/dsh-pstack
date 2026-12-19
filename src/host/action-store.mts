import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { isRecord, errorMessage } from '../shared/contracts.mjs'
import type { Pill } from './action-contracts.mjs'
import {
  ID_PATTERN, MAX_ACTIONS, MAX_COMMAND_LENGTH, MAX_DESCRIPTION_LENGTH, MAX_ID_LENGTH,
  MAX_LABEL_LENGTH, MAX_PROMPT_LENGTH, MAX_TIMEOUT_MS, MIN_TIMEOUT_MS, PROJECT_ACTION_FILES,
  ProjectActionError, globalActionsPath, inside, normalizeActionEntry, randomId8,
} from './action-schema.mjs'

interface Scope { root: string; global: boolean }
type Fields = Record<string, unknown>
const rawId = (entry: unknown) => isRecord(entry) ? entry.id : undefined

/**
 * Validate a to-be-appended action entry and return a normalized copy carrying
 * only the fields the project action format accepts. Existing entries are
 * preserved verbatim; only the new entry is validated here.
 */
function normalizeAppendEntry(entry: unknown): Pill {
  if (!isRecord(entry)) {
    throw new ProjectActionError('项目动作条目不是对象。', 400, 'ENTRY_INVALID')
  }
  const id = typeof entry.id === 'string' ? entry.id.trim() : ''
  if (!ID_PATTERN.test(id) || id.length > MAX_ID_LENGTH) {
    throw new ProjectActionError(`动作 id 只能包含字母、数字、下划线和连字符，且最多 ${MAX_ID_LENGTH} 个字符。`, 400, 'ENTRY_INVALID')
  }
  const label = typeof entry.label === 'string' ? entry.label.trim() : ''
  if (label === '' || label.length > MAX_LABEL_LENGTH) {
    throw new ProjectActionError(`动作 label 需要是 1–${MAX_LABEL_LENGTH} 个字符。`, 400, 'ENTRY_INVALID')
  }
  const confirm = entry.confirm
  if (typeof confirm !== 'boolean') {
    throw new ProjectActionError('动作 confirm 需要是 true 或 false。', 400, 'ENTRY_INVALID')
  }
  if (entry.kind === 'command') {
    const command = typeof entry.command === 'string' ? entry.command.trim() : ''
    if (command === '' || command.includes('\0') || command.length > MAX_COMMAND_LENGTH) {
      throw new ProjectActionError(`动作 command 需要是非空字符串，最多 ${MAX_COMMAND_LENGTH} 个字符，且不能包含 NUL。`, 400, 'ENTRY_INVALID')
    }
    return { id, label, kind: 'command', command, confirm }
  }
  if (entry.kind === 'prompt') {
    const prompt = typeof entry.prompt === 'string' ? entry.prompt.trim() : ''
    if (prompt === '' || prompt.includes('\0') || prompt.length > MAX_PROMPT_LENGTH) {
      throw new ProjectActionError(`动作 prompt 需要是非空字符串，最多 ${MAX_PROMPT_LENGTH} 个字符，且不能包含 NUL。`, 400, 'ENTRY_INVALID')
    }
    return { id, label, kind: 'prompt', prompt, confirm }
  }
  throw new ProjectActionError('动作 kind 需要是 command 或 prompt。', 400, 'ENTRY_INVALID')
}

/** Parse the raw document while preserving every entry and extra field as-is. */
function parseRawDocument(text: string, file: string) {
  let document: unknown
  try {
    document = JSON.parse(String(text).replace(/^\uFEFF/, ''))
  } catch {
    throw new ProjectActionError(`${file} 不是有效 JSON。`, 400, 'INVALID_JSON')
  }
  const actions: unknown[] | null = Array.isArray(document)
    ? document
    : isRecord(document) && Array.isArray(document.actions)
      ? document.actions
      : null
  if (actions === null) {
    throw new ProjectActionError('格式应为 { "actions": [...] } 或动作数组。', 400, 'INVALID_SHAPE')
  }
  return { document, actions }
}

/** Write `content` to `path` via a same-directory temp file and an atomic rename. */
async function atomicWrite(path: string, content: string) {
  const temporary = join(dirname(path), `.${basename(path)}.${randomId8()}.tmp`)
  try {
    await writeFile(temporary, content, 'utf8')
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/** Per-workspace queues serialize the read/append/write sequence. */
const mutationQueues = new Map<string, Promise<unknown>>()

function serializeMutation<T>(cwd: string, operation: () => Promise<T>) {
  const previous = mutationQueues.get(cwd) ?? Promise.resolve()
  const run = previous.catch(() => {}).then(operation)
  mutationQueues.set(cwd, run)
  run.finally(() => {
    if (mutationQueues.get(cwd) === run) mutationQueues.delete(cwd)
  }).catch(() => {})
  return run
}

/** Read the winning action document, creating an empty root document if none exists. */
async function readActionDocument(cwd: string) {
  let file = null
  let path = null
  let text = null
  for (const candidate of PROJECT_ACTION_FILES) {
    const candidatePath = join(cwd, candidate)
    try {
      text = await readFile(candidatePath, 'utf8')
      file = candidate
      path = candidatePath
      break
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') continue
      throw new ProjectActionError(`${candidate}: ${errorMessage(error)}`, 503, 'ACTION_READ_FAILED')
    }
  }
  if (file === null || path === null) {
    file = PROJECT_ACTION_FILES[0]
    path = join(cwd, file)
  }

  let document
  let actions: unknown[]
  if (text === null) {
    document = { actions: [] }
    actions = document.actions
  } else {
    const parsed = parseRawDocument(text, file)
    document = parsed.document
    actions = parsed.actions
  }
  return { file, path, document, actions }
}

/** Append a normalized entry, refusing duplicates and the action cap. */
async function appendNormalized(cwd: string, normalized: Pill) {
  const { file, path, document, actions } = await readActionDocument(cwd)
  if (actions.length >= MAX_ACTIONS) {
    throw new ProjectActionError(`项目动作已达上限 ${MAX_ACTIONS} 个，无法继续添加。`, 409, 'MAX_ACTIONS_REACHED')
  }
  for (const existing of actions) {
    if (isRecord(existing) && existing.id === normalized.id) {
      throw new ProjectActionError(`动作 id 重复：${normalized.id}。`, 409, 'DUPLICATE_ID')
    }
  }

  actions.push(normalized)
  await atomicWrite(path, `${JSON.stringify(document, null, 2)}\n`)
  return { file, path, id: normalized.id, label: normalized.label }
}

/** Return the id when syntactically valid and within the length cap, else ''. */
function validActionId(value: unknown) {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return (ID_PATTERN.test(trimmed) && trimmed.length <= MAX_ID_LENGTH) ? trimmed : ''
}

/**
 * Choose an id for the entry at `index` that no other entry uses. Prefer the
 * existing id when valid and unique, then the normalized id when unique, then a
 * fresh random id. This keeps an upsert from persisting a duplicate id that the
 * parser would later drop, which could make `run` resolve the wrong command.
 */
function uniqueActionId(actions: unknown[], index: number, existingId: unknown, normalizedId: string) {
  const used = new Set<string>()
  for (let i = 0; i < actions.length; i++) {
    if (i === index) continue
    const id = validActionId(rawId(actions[i]))
    if (id !== '') used.add(id)
  }
  const preferred = validActionId(existingId)
  if (preferred !== '' && !used.has(preferred)) return preferred
  const fallback = validActionId(normalizedId)
  if (fallback !== '' && !used.has(fallback)) return fallback
  let fresh = `pill-${randomId8()}`
  while (used.has(fresh)) fresh = `pill-${randomId8()}`
  return fresh
}

/**
 * Whether the parser would expose this raw entry, independent of id dedup
 * ordering. Duplicate-id repair uses this to find the true id owner so an
 * invalid earlier entry cannot later claim an id the parser already exposed
 * from a later valid entry.
 */
function isParserValidAction(raw: unknown, { global, root }: Scope) {
  if (!isRecord(raw)) return false
  const id = validActionId(raw.id)
  if (id === '') return false
  return normalizeActionEntry(raw, id, { global, root, issues: [] }) !== null
}

/**
 * Repair duplicate ids so the parser exposes every valid entry under a unique
 * id. When a duplicated id has a parser-valid owner, that first valid entry
 * keeps the id and every other occurrence — including invalid earlier entries
 * that would otherwise later claim it when repaired — is rekeyed. When none of
 * the duplicated entries is valid yet, the first syntactic occurrence keeps the
 * id so a later repair can still adopt it in place. Entries with valid unique
 * ids are preserved.
 */
function repairDuplicateIds(actions: unknown[], { global, root }: Scope) {
  const counts = new Map<string, number>()
  for (const action of actions) {
    const id = validActionId(rawId(action))
    if (id !== '') counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const used = new Set(counts.keys())

  // The first parser-valid occurrence owns each duplicated id.
  const owners = new Map<string, number>()
  for (let index = 0; index < actions.length; index++) {
    const id = validActionId(rawId(actions[index]))
    if (id === '' || (counts.get(id) ?? 0) < 2 || owners.has(id)) continue
    if (isParserValidAction(actions[index], { global, root })) owners.set(id, index)
  }
  // Fall back to the first syntactic occurrence when none is valid yet.
  for (let index = 0; index < actions.length; index++) {
    const id = validActionId(rawId(actions[index]))
    if (id === '' || (counts.get(id) ?? 0) < 2) continue
    if (!owners.has(id)) owners.set(id, index)
  }

  for (let index = 0; index < actions.length; index++) {
    const id = validActionId(rawId(actions[index]))
    if (id === '' || (counts.get(id) ?? 0) < 2) continue
    if (owners.get(id) === index) continue
    let fresh = `pill-${randomId8()}`
    while (used.has(fresh)) fresh = `pill-${randomId8()}`
    used.add(fresh)
    const entry = actions[index]
    if (isRecord(entry)) entry.id = fresh
  }
}

/**
 * The set of entry indices the parser would expose from a raw `actions` array,
 * applying the same id validation, duplicate-id dedup, entry normalization, and
 * `MAX_ACTIONS` cap as `parseProjectActions`. Used after a duplicate-id repair
 * so a replacement that would land past the parser cap is never reported as a
 * silent success.
 */
function parserVisibleIndices(actions: unknown[], { global, root }: Scope) {
  const visible = new Set<number>()
  const seen = new Set<string>()
  for (const [index, raw] of actions.entries()) {
    if (visible.size >= MAX_ACTIONS) break
    if (!isRecord(raw)) continue
    const id = validActionId(raw.id)
    if (id === '' || seen.has(id)) continue
    if (normalizeActionEntry(raw, id, { global, root, issues: [] }) === null) continue
    seen.add(id)
    visible.add(index)
  }
  return visible
}

/**
 * Build the parser-valid replacement for an existing entry during an upsert.
 * Preserves valid metadata and unrelated extra fields; repairs invalid optional
 * metadata (description, timeoutMs, workspace cwd, skill) by dropping it so the
 * parser applies its default instead of hiding the replaced entry. Throws a
 * clear error when a valid replacement still cannot be formed, so an upsert can
 * never report a successful replacement that the parser would reject.
 */
export function buildReplacement(existing: Fields, normalized: Pill, preservedId: string, { global, root }: Scope) {
  const merged: Fields = { ...existing, id: preservedId, label: normalized.label, kind: normalized.kind, confirm: normalized.confirm }
  delete merged.command
  delete merged.prompt
  if (normalized.kind === 'command') merged.command = normalized.command
  else merged.prompt = normalized.prompt

  // Always sanitize known optional metadata before validating. The parser
  // tolerates some values (a non-string `skill` normalizes to empty, and global
  // `cwd` is ignored entirely), so dropping them only when validation fails
  // would let an invalid value survive an otherwise successful replacement.
  if (merged.description !== undefined
    && (typeof merged.description !== 'string' || merged.description.length > MAX_DESCRIPTION_LENGTH)) {
    delete merged.description
  }
  if (merged.skill !== undefined && typeof merged.skill !== 'string') {
    delete merged.skill
  }
  if (merged.timeoutMs !== undefined
    && (typeof merged.timeoutMs !== 'number' || !Number.isInteger(merged.timeoutMs) || merged.timeoutMs < MIN_TIMEOUT_MS || merged.timeoutMs > MAX_TIMEOUT_MS)) {
    delete merged.timeoutMs
  }
  // Global pills are portable and never carry a workspace cwd. A prompt entry
  // never consumes `cwd` either, so any cwd inherited from the entry being
  // replaced must be dropped rather than persisted as dead metadata. Only a
  // workspace command may preserve a cwd that the parser accepts.
  if (global) {
    delete merged.cwd
  } else if (merged.kind === 'command') {
    if (merged.cwd !== undefined
      && (typeof merged.cwd !== 'string' || merged.cwd.includes('\0') || !inside(root, resolve(root, merged.cwd)))) {
      delete merged.cwd
    }
  } else {
    delete merged.cwd
  }

  if (normalizeActionEntry(merged, preservedId, { global, root, issues: [] }) === null) {
    throw new ProjectActionError(`动作 ${preservedId} 合并后无法形成有效条目。`, 400, 'REPLACEMENT_INVALID')
  }
  return merged
}

/**
 * After a duplicate-id repair and an in-place replacement, reject before any
 * write when the updated entry would be dropped past the `MAX_ACTIONS` cap
 * (`REPLACEMENT_INVISIBLE`), or when repairing a duplicate turned a previously
 * hidden entry into a valid one and pushed a previously visible entry out of
 * view (`REPLACEMENT_HIDES_VISIBLE`). `beforeVisible`/`afterVisible` are the
 * `parserVisibleIndices` sets before and after the mutation, so an upsert can
 * never silently hide an unrelated pill the parser previously exposed.
 */
function assertVisibleAfterReplacement(beforeVisible: Set<number>, afterVisible: Set<number>, index: number, normalized: Pill, prefix: string) {
  if (!afterVisible.has(index)) {
    throw new ProjectActionError(
      `${prefix} ${normalized.label} 更新后超出 ${MAX_ACTIONS} 个可显示动作的上限，未保存。`,
      409,
      'REPLACEMENT_INVISIBLE',
    )
  }
  for (const visibleIndex of beforeVisible) {
    if (!afterVisible.has(visibleIndex)) {
      throw new ProjectActionError(
        `${prefix} ${normalized.label} 更新后会挤掉之前可见的动作，未保存。`,
        409,
        'REPLACEMENT_HIDES_VISIBLE',
      )
    }
  }
}


function replaceOrInsert(actions: unknown[], normalized: Pill, options: Scope) {
  const prefix = options.global ? '全局动作' : '动作'
  const before = parserVisibleIndices(actions, options)
  repairDuplicateIds(actions, options)
  const index = actions.findIndex(entry =>
    isRecord(entry) && typeof entry.label === 'string' && entry.label.trim() === normalized.label)
  if (index === -1) {
    if (actions.length >= MAX_ACTIONS) {
      const name = options.global ? prefix : '项目动作'
      throw new ProjectActionError(name + '已达上限 ' + MAX_ACTIONS + ' 个，无法继续添加。', 409, 'MAX_ACTIONS_REACHED')
    }
    const id = uniqueActionId(actions, -1, '', normalized.id)
    actions.push(id === normalized.id ? normalized : { ...normalized, id })
    return { id, label: normalized.label, replaced: false }
  }
  const existing = actions[index]
  if (!isRecord(existing)) throw new ProjectActionError('动作条目不是对象。', 400, 'ENTRY_INVALID')
  const id = uniqueActionId(actions, index, existing.id, normalized.id)
  actions[index] = buildReplacement(existing, normalized, id, options)
  assertVisibleAfterReplacement(before, parserVisibleIndices(actions, options), index, normalized, prefix)
  return { id, label: normalized.label, replaced: true }
}

async function upsertNormalized(cwd: string, normalized: Pill) {
  const { file, path, document, actions } = await readActionDocument(cwd)
  const result = replaceOrInsert(actions, normalized, { global: false, root: resolve(cwd) })
  await atomicWrite(path, JSON.stringify(document, null, 2) + '\n')
  return { file, path, ...result }
}

/**
 * Append one project action to the workspace's project action file, preserving
 * every existing entry and any extra document fields. `pstack.actions.json`
 * wins over `.pstack/actions.json`; a missing file creates the root file.
 *
 * @returns the updated file path, display name and normalized entry id.
 */
export function appendProjectAction(cwd: string, entry: unknown) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) {
    return Promise.reject(new ProjectActionError('当前工作区目录不可用。', 409, 'WORKSPACE_UNAVAILABLE'))
  }
  return serializeMutation(cwd, () => appendNormalized(cwd, normalizeAppendEntry(entry)))
}

/**
 * Persist a project action by label: update an existing label in place or add a
 * new one. Existing ids and unrelated fields are preserved on replacement.
 */
export function upsertProjectAction(cwd: string, entry: unknown) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) {
    return Promise.reject(new ProjectActionError('当前工作区目录不可用。', 409, 'WORKSPACE_UNAVAILABLE'))
  }
  return serializeMutation(cwd, () => upsertNormalized(cwd, normalizeAppendEntry(entry)))
}

/** Read the winning global document, creating an empty root if none exists. */
async function readGlobalDocument() {
  const path = globalActionsPath()
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') {
      const document = { actions: [] }
      return { path, document, actions: document.actions, exists: false }
    }
    throw new ProjectActionError(`全局动作文件读取失败：${errorMessage(error)}`, 503, 'ACTION_READ_FAILED')
  }
  const parsed = parseRawDocument(text, path)
  return { path, document: parsed.document, actions: parsed.actions, exists: true }
}

/** A single cross-workspace queue serializes the read/append/write sequence. */
const globalMutationQueue: { current: Promise<unknown> } = { current: Promise.resolve() }

function serializeGlobalMutation<T>(operation: () => Promise<T>) {
  const previous = globalMutationQueue.current
  const run = previous.catch(() => {}).then(operation)
  globalMutationQueue.current = run
  run.finally(() => {
    if (globalMutationQueue.current === run) globalMutationQueue.current = Promise.resolve()
  }).catch(() => {})
  return run
}

/** Write the global document, creating its parent directory first. */
async function writeGlobalDocument(path: string, document: unknown) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await atomicWrite(path, `${JSON.stringify(document, null, 2)}\n`)
}

/** Upsert a global pill by label, preserving ids, unrelated fields and extra document fields. */
async function upsertGlobalNormalized(normalized: Pill) {
  const { path, document, actions } = await readGlobalDocument()
  const result = replaceOrInsert(actions, normalized, { global: true, root: resolve('/') })
  await writeGlobalDocument(path, document)
  return { file: path, ...result }
}

/**
 * Persist a global pill by label in the shared global store, preserving every
 * existing entry and any extra document fields. Unlike workspace actions,
 * global commands are portable and have no workspace `cwd`.
 */
export function upsertGlobalAction(entry: unknown) {
  return serializeGlobalMutation(() => upsertGlobalNormalized(normalizeAppendEntry(entry)))
}
