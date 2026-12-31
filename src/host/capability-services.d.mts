import type { ToolGroup } from '../shared/tool-idle.mjs'
interface Entry { name: string; provider?: string; description?: string }
export interface Tool extends Entry { parameters?: { properties?: Record<string, unknown> } }
export interface Event {
  type: string
  surfaceOp?: { op: string }
  data: {
    turn?: number; step?: number; callId?: string; name?: string
    message?: { toolCallId?: string; source?: { callId?: string }; content?: { type: string; text?: string; name?: string }[] }
  }
}
export interface Session {
  id: string
  header?: { cwd?: string; parentSession?: string }
  snapshotEvents?(): Event[]
}
interface ToolHost {
  get(name: string, viewer: Agent): Tool | undefined
  getAll(viewer: Agent): Tool[]
  include(): () => void
}
interface ScopedTools {
  restrict(selection: { allow: string[] } | { deny: string[] }): () => void
  selectRoot?(agent: Agent): ToolHost
  setHosts?(host: ToolHost): () => void
}
export interface Agent { session: Session; ctx: { get(key: 'tools'): ScopedTools } }
export interface Prompt { sections: { name: string; text?: string }[] }
export interface CapabilityContext {
  logger?: { warn?(text: string): void }
  get(key: 'tools'): { getAll?(agent?: Agent): Tool[] } | undefined
  get(key: 'agents'): { list?(): Agent[] } | undefined
  get(key: 'skills'): { list?(options: { scope: Agent | undefined; cwd: string; signal: AbortSignal }):
    Promise<(Entry & { invocation?: { modelInvocable?: boolean }; whenToUse?: string })[]> } | undefined
  get(key: 'systemPrompt'): { assemble?(options: { scope: Agent | undefined; signal: AbortSignal }): Promise<Prompt> } | undefined
}
export interface Job { directWorker?: boolean; routing?: boolean; clarifying?: boolean; taskId: string; native?: boolean; nativeLite?: boolean; mode?: string | undefined }
export interface TaskView {
  closing?: boolean
  readOnly?: boolean | undefined
  task?: {
    id: string
    status?: string
    exploring?: boolean
    intakeStart?: number
    taskType?: string
    requiredCapabilities?: string[]
    permissionMode?: string
    parentReadOnly?: boolean
    approvalId?: string
    replan?: string
    routing?: string
    resumedBeforeWrite?: boolean
    granted?: boolean
    role?: string
    acceptanceLevel?: string | undefined
    park?: string
    paused?: boolean
    writeScopes?: string[]
    createOnly?: string[]
    resourcePools?: { name: string; guardTools?: string[] }[] | undefined
    resourceLease?: { resources: { name: string }[] }
  }
}
export interface State {
  id: string
  agent: Agent
  current(): TaskView | undefined
  job: Job
  needs: Map<ToolGroup, number>
  visible: Set<ToolGroup>
  running: Map<string, ToolGroup>
  expired: Set<ToolGroup>
  lastStep?: { turn: number; step: number }
  known?: Set<string>
  workflowLoaded?: boolean
  recoveryLoaded?: boolean
  fallback?: boolean
  expect?: boolean
  starting?: boolean
}
