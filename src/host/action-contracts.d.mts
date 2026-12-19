import type { ToolAgent } from './tool-surface.mjs'
type Scope = 'global' | 'workspace'
interface Metadata {
  id: string
  label: string
  confirm: boolean
  description: string
  skill?: string
  scope?: Scope
}

export type Command = { kind: 'command'; command: string; workdir?: string }
export type Prompt = { kind: 'prompt'; prompt: string }
export type Pill = Pick<Metadata, 'id' | 'label' | 'confirm'> & (Command | Prompt)
export type RemotePackage = Metadata & {
  kind: 'remote-package'
  timeoutMs: number
  bundleCommand: string
  bundleName: string
  buildMessage: string
  deployCommand: string
  remote: { backend: string; hostId: string; workspaceId: string; sessionId: string }
  waitMs: number
}

export type StoredAction = RemotePackage | (Metadata & { timeoutMs: number } & (Command | Prompt))
export type Action = StoredAction | (Metadata & { kind: 'skill'; skill: string })
export interface ProjectSkill { name: string; label: string; description: string }
export type Session = ToolAgent['session']

export interface ShellRequest { command: string; workdir: string; timeoutMs: number; sandboxPolicy?: unknown }
interface ShellResult {
  exitCode?: number
  signal?: string
  aborted?: boolean
  timedOut?: boolean
  stdout?: unknown
  stderr?: unknown
  sandbox?: unknown
}

interface RemoteResult {
  status?: string
  localPath?: string
  records?: { json?: unknown }[]
  sessions?: { status?: string }[]
}

export interface ProjectContext {
  get(key: 'sessions'): { get?(id: string): Session | undefined } | undefined
  get(key: 'workingDirectory'): { get?(session: Session): string | undefined } | undefined
  get(key: 'sandboxPolicy'): { resolve?(options: { session: Session }): unknown } | undefined
  get(key: 'shell'): {
    resolve(request: ShellRequest): unknown
    execute(spec: unknown): Promise<{ result(): Promise<ShellResult> }>
  } | undefined
  get(key: 'dsHarnessRemoteClient'): {
    runSessionTool(operation: string, args: Record<string, unknown>, signal: AbortSignal): Promise<RemoteResult>
  } | undefined
}
