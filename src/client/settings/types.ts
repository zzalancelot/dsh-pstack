export interface Draft {
  disabledProviders: string[]
  disabledClis: string[]
  models: Record<string, string>
  efforts: Record<string, string>
  pools: Record<string, string>
  cliModels: Record<string, string>
  cliPaths: Record<string, string>
  verificationModel: string
  verificationCli: string
  extraClis: string
  collaboration: string
  humanConfirmation: boolean
  discussionAgents: number
  taskConcurrency: number
  autoAuthorizeModels?: boolean
  verificationTimeoutSeconds?: number
  stageLimits?: Record<string, number>
  workerPermissions?: string
  defaultTaskMode?: string
}
export interface Baseline {
  draft: Draft
  revision: string
}
export interface Cli {
  defaultModel?: string
  id: string
  source: 'acp' | 'extra' | 'scan' | 'override'
  path?: string
  available?: boolean
  checked?: boolean
  reviewSupported?: boolean
}
export interface CliCheck {
  path: string | undefined
  status: string
  available?: boolean
  reviewSupported?: boolean
}
export interface CliStatus {
  id: string
  available: boolean
  reviewSupported: boolean
}
export interface Picker {
  provider?: string
  model?: string
  effort?: string
}
export interface Pool {
  key: string
  label: string
}
export interface Operation {
  phase: 'idle' | 'pending' | 'confirm' | 'done' | 'error'
  message?: string
}
export interface Health {
  key: string
  checking: boolean
  result: { available: boolean; message: string } | null
  error: string
}
export interface Replacement {
  target: string
  efforts?: string[]
  error?: string
}
export interface Usage {
  labels: Set<string>
  levels: Set<string>
}
export type LoadState =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | {
      status: 'ready'
      routes?: string[]
      catalogue?: { provider: string; models: string[] }[]
      discoveryErrors?: { provider: string; message: string }[]
      annotations?: Record<string, { efforts?: string[]; error?: string }>
      config?: Partial<Draft> & { additionalModels?: Record<string, string> }
      acp?: Cli[]
    }
export type Change<T> = React.Dispatch<React.SetStateAction<T>>
export interface Editable {
  draft: Draft
  setDraft: Change<Draft>
}
export type Settings = Extract<LoadState, { status: 'ready' }>
