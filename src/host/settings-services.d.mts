import type { Agent as ScopedAgent } from './capability-services.mjs'
import type { ProjectContext } from './action-contracts.mjs'
import type { ModelAgent, ModelContext } from './model-context-services.mjs'
import type { Settings } from './settings.mjs'
import type { ConfigContext } from './settings-persistence.mjs'
import type { IncomingHttpHeaders, ServerResponse } from 'node:http'

export interface RouteRequest extends AsyncIterable<Uint8Array> {
  method?: string
  url?: string
  headers: IncomingHttpHeaders
}
export type Send = (status: number, body: unknown) => void

interface WebServer {
  register(options: {
    kind: 'prefix'
    path: string
    auth: 'required'
    handler(request: RouteRequest, response: ServerResponse): Promise<void>
  }): () => void
}

interface Skill {
  name: string
  provider: string
  source: string
  path?: string
  invocation?: { modelInvocable?: boolean; userInvocable?: boolean }
  description: string
}

export type SettingsContext = { get(key: 'agents'): {get?(id: string): (ModelAgent & ScopedAgent) | undefined} | undefined } & ProjectContext & ConfigContext & ModelContext & {
  get(key: 'webServer'): WebServer | undefined
  get(key: 'workspaceRegistry'): { readonly archivedSessionIds?: readonly string[] } | undefined
  get(key: 'skills'): { list(): Promise<Skill[]> } | undefined
  get(key: 'sessionQuery'): import('./session-usage.mjs').ReadOptions['sessionQuery'] | undefined
  effect(init: () => () => void): void
}

export interface Discussions {
  select(session: string, group: string, agent: string): unknown
  query(session: string | null, group: string | null): unknown
}

export interface Runtime {
  clearRuns?(): Promise<object>
  flushRuns?(): Promise<void>
  query(session: string | null): unknown
  execution?(session: string, options: { forTaskSwitch: true }): { participants: unknown[] } | null
}

export interface Tasks {
  panel?(session: string | null, id: string): Promise<unknown>
  full?: {
    center(session: string | null): Promise<unknown>
    centerControl(session: string, body: Record<string, unknown>): Promise<unknown>
    status?(session: string): unknown
  }
  enabled: boolean
  setEnabled?(session: string, enabled: boolean): Promise<boolean | null>
  isEnabled?(session: string): Promise<boolean>
  taskSwitchLock?(session: string): Promise<{ code?: string; locked: boolean; reason: string }>
  unavailableReason?(): string | null
  isWorker?(session: string): boolean
  liteWait?(session: string): { file: string, seconds: number } | undefined
  scanCapabilities?(input: { category: unknown; mode: unknown; idle?: unknown }, agent?: ScopedAgent): Promise<unknown>
  optimizeWorkers?(settings: Settings): Promise<object>
}
