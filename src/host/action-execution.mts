import { isRecord } from '../shared/contracts.mjs'
import type { Action, ProjectContext, Session, ShellRequest } from './action-contracts.mjs'
import { MAX_OUTPUT_LENGTH, ProjectActionError } from './action-schema.mjs'

export function clipOutput(value: unknown) {
  const text = typeof value === 'string' ? value : ''
  if (text.length <= MAX_OUTPUT_LENGTH) return { text, truncated: false }
  const half = Math.floor(MAX_OUTPUT_LENGTH / 2)
  return {
    text: `${text.slice(0, half)}\n…（输出已截断）…\n${text.slice(-half)}`,
    truncated: true,
  }
}

export function outputText(value: unknown) {
  if (typeof value === 'string') return value
  return isRecord(value) && typeof value.text === 'string' ? value.text : ''
}

/** Run one shell command under the session cwd and sandbox policy. */
export async function executeShell(ctx: ProjectContext, session: Session, { command, workdir, timeoutMs }: ShellRequest) {
  const shell = ctx.get('shell')
  if (typeof shell?.resolve !== 'function' || typeof shell?.execute !== 'function') {
    throw new ProjectActionError('当前 DSH 没有可用的 shell 执行器。', 503, 'SHELL_UNAVAILABLE')
  }
  let sandboxPolicy
  const policyService = ctx.get('sandboxPolicy')
  if (typeof policyService?.resolve === 'function') sandboxPolicy = policyService.resolve({ session })
  const request: ShellRequest = { command, workdir, timeoutMs }
  if (sandboxPolicy !== undefined) request.sandboxPolicy = sandboxPolicy
  const spec = shell.resolve(request)
  const execution = await shell.execute(spec)
  return execution.result()
}

export function publicAction(action: Action) {
  const value = {
    id: action.id,
    label: action.label,
    scope: action.scope ?? 'workspace',
    ...(action.description === '' ? {} : { description: action.description }),
    confirm: action.confirm,
    kind: action.kind,
  }
  if (action.kind === 'prompt') return { ...value, prompt: action.prompt }
  else if (action.kind === 'command') {
    return { ...value, command: action.command, timeoutMs: action.timeoutMs }
  } else if (action.kind === 'skill') {
    return { ...value, skill: action.skill }
  }
  return value
}
