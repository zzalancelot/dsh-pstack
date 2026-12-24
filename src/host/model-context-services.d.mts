import type { NativeRoute } from '../shared/models.mjs'

type Selection = NativeRoute & { reasoningEffort?: string }
interface ModelInfo {
  name?: string
  reasoning?: { efforts?: { id: string }[]; defaultEffort?: string }
  context?: { contextWindow?: number }
  defaultMaxTokens?: number
  inputModalities?: string[]
}
type Entry = string | { id: string }
type ChunkReason = { kind: string; failure?: { code?: string; message?: string }; maxTokens?: number }
type Chunk = { type: string; text?: string; reason?: ChunkReason }

interface LanguageModels {
  listProviders(): Entry[]
  listModels(provider: string): Promise<Entry[]>
  resolveModelInfo(provider: string, model: string): Promise<ModelInfo>
  resolveCallConfig?(options: Selection, signal: AbortSignal): Promise<unknown>
  stream?(options: Selection & {
    maxTokens: number
    messages: { role: 'user'; content: { type: 'text'; text: string }[] }[]
    signal?: AbortSignal
  }): AsyncIterable<Chunk>
}

interface AuthorizationEditor {
  describe(): { ns: string; value?: { enabled?: unknown; allowedModels?: unknown }; revision: unknown }[]
  mutate(ns: string, changes: { op: 'set'; path: string[]; value: NativeRoute[] | boolean }[], revision: unknown): Promise<unknown>
}

export interface AuthorizationSession {
  id: string
  header?: { origin?: string }
  snapshotEvents(): { type: string; data?: { allowedModels?: unknown } }[]
  append(type: string, data: { allowedModels: NativeRoute[] }): void
  requestHeader?(): { config?: Selection }
}

export interface ModelAgent {
  session: AuthorizationSession
  model?: { current?(): Selection | undefined }
  options?: Selection
}

export interface ModelContext {
  get(key: 'llm'): LanguageModels | undefined
  get(key: 'settings'): AuthorizationEditor | undefined
  get(key: 'subagentModelSelection'): { allowedRoutes(): unknown } | undefined
  get(key: 'agentDefaultModel'): { currentSelection?(): Selection | undefined } | undefined
  get(key: 'agents'): { get?(id: string): ModelAgent | undefined } | undefined
  get(key: 'sessionData'): unknown
  effect?(init: () => () => void): void
  inject?(names: string[], setup: () => void): void
  on?(event: 'session/disposed', listener: (session: AuthorizationSession) => void): void
  logger?: { warn?(message: string): void }
}
