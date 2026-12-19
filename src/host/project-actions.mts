/**
 * Project-local quick actions for the composer.
 *
 * Actions live with the project instead of in the user's global profile:
 * `pstack.actions.json` in the workspace root, or `.pstack/actions.json`.
 * The host reads and validates the file per request; a click runs the
 * configured shell command under the session's working directory and
 * sandbox policy.
 */

import { readFile, readdir } from 'node:fs/promises'
import { join, resolve, isAbsolute } from 'node:path'
import { errorMessage, isRecord, isSessionId } from '../shared/contracts.mjs'
import type { Action, ProjectContext, ProjectSkill } from './action-contracts.mjs'
import { clipOutput, executeShell, outputText, publicAction } from './action-execution.mjs'
import { runRemotePackageAction } from './action-remote.mjs'
import {
  ProjectActionError, ID_PATTERN, MAX_ID_LENGTH, MAX_LABEL_LENGTH,
  globalActionsPath, parseProjectActions, PROJECT_ACTION_FILES,
} from './action-schema.mjs'

export { ProjectActionError, globalActionsPath, parseProjectActions, PROJECT_ACTION_FILES, GLOBAL_ACTION_FILE_NAME } from './action-schema.mjs'
export { appendProjectAction, buildReplacement, upsertGlobalAction, upsertProjectAction } from './action-store.mjs'

const activeWorkspaces = new Set<string>()

/** Project skill roots, in priority order (highest first). */
const PROJECT_SKILL_ROOTS = ['.dsh/skills', '.agents/skills']
const MAX_DISCOVERED_SKILLS = 8
const SKILL_ID_PREFIX = 'skill-'

/** Split a Markdown document into YAML frontmatter fields and the remaining body. */
function splitFrontmatter(text: string): { fields: Record<string,string>; body: string } {
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source)
  if (match?.[1] === undefined) return { fields: {}, body: source }
  const fields: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const entry = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line)
    if (!entry?.[1] || entry[2] === undefined) continue
    let value = entry[2]
    if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2)
      || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) {
      value = value.slice(1, -1)
    }
    fields[entry[1]] = value.trim()
  }
  return { fields, body: source.slice(match[0].length) }
}

/** Read a boolean-ish flag; omitted or unrecognized means "on" (user-invocable). */
function userInvocable(value: string | undefined) {
  if (value === undefined) return true
  const text = String(value).trim().toLowerCase()
  if (['false', 'no', 'off', '0'].includes(text)) return false
  return true
}

/** First level-1 heading after the frontmatter, skipping fenced code blocks. */
function firstH1(text: string) {
  let fenced = false
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue }
    if (fenced) continue
    const match = /^#\s+(.+?)\s*$/.exec(line)
    if (match?.[1]) return match[1].trim()
  }
  return ''
}

/** Turn an arbitrary skill name into a stable `skill-*` action id. */
function skillActionId(name: string) {
  const sanitized = String(name)
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, MAX_ID_LENGTH - SKILL_ID_PREFIX.length)
  return `${SKILL_ID_PREFIX}${sanitized || 'skill'}`
}

/**
 * Discover user-invocable project skills under `.dsh/skills` and
 * `.agents/skills`. Both `<name>/SKILL.md` bundles and flat `<name>.md`
 * entries are accepted; the higher-priority root wins on a name clash.
 */
export async function discoverProjectSkills(cwd: string) {
  const root = resolve(cwd)
  const skills = []
  const seen = new Set<string>()
  for (const skillRoot of PROJECT_SKILL_ROOTS) {
    if (skills.length >= MAX_DISCOVERED_SKILLS) break
    const directory = join(root, skillRoot)
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (skills.length >= MAX_DISCOVERED_SKILLS) break
      const file = entry.isDirectory()
        ? join(directory, entry.name, 'SKILL.md')
        : entry.isFile() && entry.name.endsWith('.md')
          ? join(directory, entry.name)
          : null
      if (file === null) continue
      let text
      try {
        text = await readFile(file, 'utf8')
      } catch {
        continue
      }
      const { fields, body } = splitFrontmatter(text)
      const name = typeof fields.name === 'string' ? fields.name.trim() : ''
      const description = typeof fields.description === 'string' ? fields.description.trim() : ''
      if (name === '' || description === '') continue
      if (!userInvocable(fields['user-invocable'])) continue
      if (seen.has(name)) continue
      const h1 = firstH1(body)
      const label = h1 !== '' && h1.length <= MAX_LABEL_LENGTH ? h1 : name
      seen.add(name)
      skills.push({ name, label, description })
    }
  }
  return skills
}

/**
 * Read the first project action file that exists. `pstack.actions.json` wins
 * over `.pstack/actions.json`; a missing file is an empty, healthy config.
 */
export async function readProjectActions(cwd: string) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) {
    return { file: null, actions: [], issues: ['当前工作区目录不可用。'] }
  }
  for (const file of PROJECT_ACTION_FILES) {
    const path = join(cwd, file)
    let text
    try {
      text = await readFile(path, 'utf8')
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') continue
      return { file, actions: [], issues: [`${file}: ${errorMessage(error)}`] }
    }
    const parsed = parseProjectActions(text, cwd)
    return { file, ...parsed }
  }
  return { file: null, actions: [], issues: [] }
}

export function resolveSession(ctx: ProjectContext, sessionId: unknown) {
  if (!isSessionId(sessionId)) {
    throw new ProjectActionError('无效的会话 id。', 400, 'INVALID_SESSION')
  }
  const sessions = ctx.get('sessions')
  const session = sessions?.get?.(sessionId)
  if (!session) throw new ProjectActionError('找不到当前会话。', 404, 'SESSION_NOT_FOUND')
  const directory = ctx.get('workingDirectory')?.get?.(session) ?? session.header?.cwd
  if (typeof directory !== 'string' || !isAbsolute(directory)) {
    throw new ProjectActionError('当前会话的工作区目录不可用。', 409, 'WORKSPACE_UNAVAILABLE')
  }
  return { session, cwd: directory }
}

/**
 * Read the global pill store. A missing file is an empty, healthy config; an
 * invalid file is reported as issues but never hides valid workspace actions.
 * Global commands are validated without a workspace `cwd`, so they stay
 * portable and are executed in whatever workspace the user clicks from.
 */
export async function readGlobalActions() {
  const path = globalActionsPath()
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return { file: path, actions: [], issues: [] }
    return { file: path, actions: [], issues: [`全局动作文件读取失败：${errorMessage(error)}`] }
  }
  const parsed = parseProjectActions(text, path, { global: true })
  return { file: path, ...parsed }
}

/** Case-insensitive, whitespace-trimmed label key for local-over-global precedence. */
function normalizeLabel(value: string) {
  return String(value ?? '').trim().toLowerCase()
}

/**
 * The set of kind+value signatures an action carries, used to match equivalent
 * actions across scopes. An action with a nonempty `skill` target signs as
 * `skill:<name>` so a workspace action or discovered skill targeting a skill
 * shadows a global pill targeting the same skill regardless of its id, label,
 * command, or kind. It still also signs as `command:<value>`/`prompt:<value>`
 * when present, so command/prompt precedence is preserved when the skill
 * target alone would not match.
 */
function actionSignatures(action: Action) {
  const signatures = new Set()
  const skill = typeof action?.skill === 'string' ? action.skill.trim() : ''
  if (skill !== '') signatures.add(`skill:${skill}`)
  if (action?.kind === 'command') signatures.add(`command:${String(action.command ?? '')}`)
  else if (action?.kind === 'prompt') signatures.add(`prompt:${String(action.prompt ?? '')}`)
  else if (action?.kind === 'skill') signatures.add(`skill:${String(action.skill ?? '')}`)
  if (signatures.size === 0) signatures.add(`${String(action?.kind ?? '')}:`)
  return signatures
}

/**
 * A local action shadows a global one on id, on label, or on any overlapping
 * signature. The id check is exact: ids are case-sensitive identifiers, and a
 * global pill must never reuse an id that any effective local action owns.
 */
function shadowsGlobal(local: Action, global: Action) {
  if (local.id === global.id) return true
  if (normalizeLabel(local.label) === normalizeLabel(global.label)) return true
  const localSignatures = actionSignatures(local)
  const globalSignatures = actionSignatures(global)
  for (const signature of localSignatures) {
    if (globalSignatures.has(signature)) return true
  }
  return false
}

/**
 * Keep global actions that no local workspace action or discovered skill
 * overrides. A discovered skill also shadows by its derived `skill-*` id, even
 * when a configured action targets it instead of listing it standalone.
 */
function mergeGlobalActions(localActions: Action[], globalActions: Action[], discovered: ProjectSkill[] = []) {
  // Every discovered skill shadows globals by its derived id, displayed label,
  // and skill signature — even when a configured action targets it and removes
  // it from `localActions`.
  const discoveredShadows: Action[] = discovered.map((skill) => ({
    id: skillActionId(skill.name),
    label: skill.label,
    kind: 'skill', confirm: false, description: skill.description,
    skill: skill.name,
  }))
  const visible: Action[] = []
  for (const global of globalActions) {
    const shadowed = localActions.some((local) => shadowsGlobal(local, global))
      || discoveredShadows.some((shadow) => shadowsGlobal(shadow, global))
    if (!shadowed) {
      visible.push({ ...global, scope: 'global' })
    }
  }
  // Global shortcuts stay in front of workspace-local ones in the composer.
  return [...visible, ...localActions]
}

/** Resolve the effective actions a session sees: unshadowed global first, then local. */
async function collectEffectiveActions(cwd: string) {
  const [config, global] = await Promise.all([readProjectActions(cwd), readGlobalActions()])
  const targeted = new Set<string>()
  for (const action of config.actions) {
    if (typeof action.skill === 'string' && action.skill !== '') targeted.add(action.skill)
  }
  const discovered = await discoverProjectSkills(cwd)
  const skillActions: Action[] = discovered
    .filter((skill) => !targeted.has(skill.name))
    .map((skill) => ({
      id: skillActionId(skill.name),
      label: skill.label,
      description: skill.description,
      kind: 'skill',
      skill: skill.name,
      confirm: false,
    }))
  const localActions = [
    ...config.actions.map((action) => ({ ...action, scope: 'workspace' as const })),
    ...skillActions.map((action) => ({ ...action, scope: 'workspace' as const })),
  ]
  return {
    file: config.file,
    actions: mergeGlobalActions(localActions, global.actions, discovered),
    issues: [...config.issues, ...global.issues],
    discovered,
  }
}

/** Return the project actions visible to one session. */
export async function listProjectActions(ctx: ProjectContext, sessionId: string) {
  const { cwd } = resolveSession(ctx, sessionId)
  const collected = await collectEffectiveActions(cwd)
  return {
    file: collected.file,
    actions: collected.actions.map(publicAction),
    issues: collected.issues,
  }
}

/**
 * Execute one project action under the session's cwd and sandbox policy.
 * One workspace runs at most one project action at a time so a double-click
 * cannot start two builds or two pushes side by side.
 */
export async function runProjectAction(ctx: ProjectContext, sessionId: string, actionId: string,
  { confirmed = false, scope }: { confirmed?: boolean; scope?: 'workspace' | 'global' | undefined } = {}) {
  if (typeof actionId !== 'string' || !ID_PATTERN.test(actionId) || actionId.length > MAX_ID_LENGTH) {
    throw new ProjectActionError('无效的项目动作 id。', 400, 'INVALID_ACTION')
  }
  const { session, cwd } = resolveSession(ctx, sessionId)
  const key = cwd
  if (activeWorkspaces.has(key)) {
    throw new ProjectActionError('当前工作区已有项目动作正在运行，请等待它结束。', 409, 'ACTION_RUNNING')
  }

  activeWorkspaces.add(key)
  const startedAt = Date.now()
  try {
    const collected = await collectEffectiveActions(cwd)
    const action = collected.actions.find((item) => item.id === actionId)
    if (!action) {
      if (collected.discovered.some((skill) => skillActionId(skill.name) === actionId)) {
        throw new ProjectActionError('这个项目技能需要在输入框中通过 /技能名 调用，不能由宿主直接执行。', 400, 'SKILL_ACTION')
      }
      throw new ProjectActionError('找不到这个项目动作，请刷新按钮列表。', 404, 'ACTION_NOT_FOUND')
    }
    if (scope !== undefined && action.scope !== scope) {
      throw new ProjectActionError('这个动作已过期，请刷新按钮列表后重试。', 409, 'SCOPE_MISMATCH')
    }
    if (action.kind === 'prompt') {
      throw new ProjectActionError('这个项目动作需要在输入框中发送，不能由宿主直接执行。', 400, 'PROMPT_ACTION')
    }
    if (action.kind === 'skill') {
      throw new ProjectActionError('这个项目技能需要在输入框中通过 /技能名 调用，不能由宿主直接执行。', 400, 'SKILL_ACTION')
    }
    if (action.confirm && confirmed !== true) {
      throw new ProjectActionError('这个项目动作需要确认后才能执行。', 409, 'CONFIRM_REQUIRED')
    }

    if (action.kind === 'remote-package') {
      return await runRemotePackageAction(ctx, session, cwd, action, startedAt)
    }
    const workdir = action.kind === 'command' ? (action.workdir ?? cwd) : cwd
    const result = await executeShell(ctx, session, { command: action.command, workdir, timeoutMs: action.timeoutMs })
    const stdout = clipOutput(outputText(result?.stdout))
    const stderr = clipOutput(outputText(result?.stderr))
    return {
      action: publicAction(action),
      durationMs: Date.now() - startedAt,
      exitCode: typeof result?.exitCode === 'number' ? result.exitCode : null,
      signal: typeof result?.signal === 'string' ? result.signal : null,
      timedOut: result?.timedOut === true,
      aborted: result?.aborted === true,
      stdout: stdout.text,
      stderr: stderr.text,
      stdoutTruncated: stdout.truncated,
      stderrTruncated: stderr.truncated,
      ...(result?.sandbox && typeof result.sandbox === 'object' ? { sandbox: result.sandbox } : {}),
    }
  } catch (error) {
    if (error instanceof ProjectActionError) throw error
    throw new ProjectActionError(errorMessage(error), 503, 'ACTION_FAILED')
  } finally {
    activeWorkspaces.delete(key)
  }
}
