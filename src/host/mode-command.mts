import type { SessionContext, Session, Message, CommandAgent, CommandResult, Command, Invocation } from './session-services.mjs'
import { randomUUID } from 'node:crypto'

// These instructions are persisted as ordinary skill messages by DSH. Keep
// the original text recognizable when restoring pre-existing sessions.
export const taskExit = 'The per-task pstack workflow has ended. Handle subsequent requests normally in this agent unless the user explicitly enters /pstack again. Preserve pending work, facts and user constraints. This automatic task-scope exit does not compact history.'
export const workerEntry = 'Standard /pstack'
export const moduleEntry = 'Enter /pstack for shared module '

export function automaticInstruction(message: Message) {
  const text = message.content?.find(part => part.type === 'text')?.text
  return text === taskExit || text === workerEntry || !!text?.startsWith(moduleEntry)
}

export function waitForIdle(agent: CommandAgent, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<unknown>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve().then(() => agent.whenIdle()).then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort))
  })
}

export function latestMode(session: Session, modeName = 'pstack', aliases: string[] = []) {
  const source = session.deriveMessages().findLast(message =>
    message.source?.kind === 'skill-invocation'
      && [modeName, `${modeName}-off`, ...aliases].includes(message.source.name))?.source
  return source === undefined ? undefined : source.name === `${modeName}-off` ? source.name : modeName
}

export function modeIsActive(session: Session, settings: { aliases?: string[]; collaboration?: string } = {}) {
  const mode = latestMode(session, 'pstack', settings.aliases)
  return mode === 'pstack' || (mode === undefined && settings.collaboration === 'always')
}

export function appendModeInstruction(session: Pick<Session, 'append'>, name: string, text: string) {
  session.append('user/message', {
    id: randomUUID(), role: 'user',
    source: { kind: 'skill-invocation', name, form: 'instructions' },
    content: [{ type: 'text', text }],
  }, { surfaceOp: 'append' })
}

/** Each command owns its deduplication, cancellation and teardown lifetime. */
export function registerModeCommand(ctx: SessionContext, { execute, usage, ...definition }: Omit<Command, 'handler'> & {
  execute(invocation: Invocation, signal: AbortSignal): Promise<CommandResult>
  usage: string
}) {
  const commands = ctx.get('commands')
  if (typeof commands?.register !== 'function') return false
  const active = new Map<CommandAgent, Promise<CommandResult>>()
  const shutdown = new AbortController()
  const dispose = commands.register({
    ...definition,
    handler(invocation) {
      if (invocation.rawInput.trim() !== '') return Promise.resolve({ kind: 'error', text: usage })
      const pending = active.get(invocation.agent)
      if (pending !== undefined) return pending
      const signal = AbortSignal.any([invocation.signal, shutdown.signal])
      const operation = execute(invocation, signal)
      active.set(invocation.agent, operation)
      const retire = () => { active.delete(invocation.agent) }
      void operation.then(retire, retire)
      return operation
    },
  })
  ctx.effect(() => async () => {
    dispose()
    shutdown.abort(new Error('pstack plugin unloaded'))
    await Promise.allSettled(active.values())
  })
  return true
}
