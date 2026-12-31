import type { ModelContext, AuthorizationSession } from './model-context-services.mjs'

export interface Message {
  id?: string
  role?: string
  source?: { kind: string; form?: string; name: string; rpcId?: string; archive?: string }
  content?: { type: string; text: string }[]
}
export interface Todo { content: string; status: 'completed' | 'pending' | 'in_progress' }
export interface Event {
  seq: number
  type: string
  surfaceOp?: { op: string }
  data: Message & {
    callId?: string; name?: string; childId?: string
    provider?: string; model?: string
    header?: {config: {provider: string; model: string}}
    reason?: { kind: string }; todos?: Todo[]; allowedModels?: unknown }
}
export interface Session extends AuthorizationSession {
  header: { origin?: string; parentSession?: string; cwd?: string; agentPreset?: string }
  seq?: number
  isOwnSeq?(seq: number): boolean
  deriveMessages(): Message[]
  snapshotEvents(start?: number, end?: number): Event[]
  append(type: string, data: object, options?: object): void
}
export interface CommandAgent {
  session: Session
  whenIdle(): Promise<unknown>
  ctx?: { get?<K extends keyof Services>(key: K): Services[K] }
}
export interface Invocation { agent: CommandAgent; rawInput: string; signal: AbortSignal; commandId: string }
export interface CommandResult { kind: 'success' | 'error'; text: string; sourceEventSeq?: number }
export interface Command {
  definitionId: string
  name: string
  description: string
  handler(invocation: Invocation): Promise<CommandResult>
}
export interface Meter {
  estimateMessage(message: Message): number
  measure(session: Session): { surfaceTokens: number }
}
interface Services {
  commands?: { register(command: Command): () => void }
  sessions?: { get?(id: string): Session | undefined; list?(): Session[]; flush?(session: Session): Promise<void> }
  tools?: { get?(key: string, agent: CommandAgent): unknown }
  biliBasicCompactionPolicy?: { owner: string }
  tokenMeter?: Meter
  compaction?: { compactNow(agent: CommandAgent, signal: AbortSignal, id: string): Promise<{ summarySeq: number } | null> }
}
interface Listeners {
  'session/event': [Session, Event]
  'agent/inbox/claimed': [{ agent: CommandAgent; message: Message }]
  'session/created': [Session]
  'session/disposed': [Session]
  'subagent/start': [{ parentSessionId: string; id: string; runId: string }]
  'subagent/end': [{ id: string; runId: string }]
}
export type SessionContext = {
  get<K extends keyof Services>(key: K): Services[K]
  on<K extends keyof Listeners>(name: K, handler: (...args: Listeners[K]) => void): void
  effect(setup: () => () => void | Promise<void>): void
} & ModelContext
