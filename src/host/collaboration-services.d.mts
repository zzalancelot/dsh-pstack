import type { Session } from './session-services.mjs'
import type { Tools } from './tool-surface.mjs'

interface Agent {
  session: Session
}
export interface Audit {
  verificationRequired?: boolean
  issues: readonly unknown[]
  verification?: unknown
  closeout?: { kind?: string; verdict?: string } | null
  codeChanged?: boolean
}
export interface CollaborationRuntime {
  isActive?(session: Session): boolean
  canList?(session: Session): boolean
  standard?(agent: Agent): boolean
  assignment?(session: Session): { goalId?: string | undefined } | null | undefined
  retain?(session: Session, id: string): void
  release?(session: Session, id: string): void
  query(id: string): Audit | null
  closeout?(agent: Agent, kind: string): Promise<unknown>
}
export interface Options {
  runtime?: CollaborationRuntime
  aliases?: string[]
  collaboration?: string
  humanConfirmation?: boolean
  discussionAgents?: number
}
export interface Participant {
  id: string
  name: string
  model: string
  label?: string
  status: 'pending' | 'running' | 'completed' | 'cancelled' | 'unknown' | 'error'
  progress: string
  conclusion: string
  runId?: string
  stopReason?: string
  activity: { id: string; name: string; status: string }[]
}
export interface Group {
  id: string
  title: string
  status:
    | 'running'
    | 'awaiting-user'
    | 'awaiting-summary'
    | 'completed'
    | 'cancelled'
    | 'not-verified'
    | 'interrupted'
    | 'exited'
  agents: Participant[]
  summary: string
  selected: string[]
  selectionReason?: string | undefined
  humanConfirmation?: boolean
  humanChoice?: string
  phase?: string | undefined
  participantLimit?: number | null
  targetCount?: number | null
  choiceAvailable?: boolean
  audit?: Audit | null
}
export type PanelData =
  | { action: 'start'; id: string; title: string; phase?: string; participants?: number | undefined }
  | { action: 'agent'; id: string; agent: Participant }
  | { action: 'interrupt'; id: string }
  | {
      action: 'finish' | 'exit' | 'cancel'
      id: string
      status?: Group['status']
      summary: string
      selected: string[]
      selectionReason: string
      audit?: Audit
    }
export interface ParentState {
  session: Session
  groups: Map<string, Group>
  active: string | null
  auto?: Group
}
export interface Link {
  parent: Session
  group: Group
  row: Participant
  attempt?: string
  revision?: number
  liveText?: string
}
export interface GuardCall {
  agent: Agent
  token?: unknown
  name: string
  arguments?: { name?: string; sandbox_permissions?: unknown }
}
type TextBlock = { type: string; text?: string }
export interface HostEvent {
  seq: number
  type: string
  data: {
    source?: { kind: string; name: string }
    header?: { config: { provider: string; model: string } }
    provider?: string
    model?: string
    childId?: string
    name?: string
    label?: string
    callId?: string
    message?: { content?: TextBlock[]; source?: { callId?: string }; isError?: boolean }
    reason?: { kind: string }
  }
}
interface Frame {
  type: string
  attemptId: string
  revision: number
  chunk: { type: string; text: string }
}
interface Listeners {
  'tools/pre-execute': [GuardCall, () => Promise<unknown>]
  'tools/execute': [GuardCall, () => Promise<unknown>]
  'tools/result': [GuardCall]
  'session/event': [Session, HostEvent]
  'session/created': [Session]
  'session/disposed': [Session]
  'subagent/start': [{ parentSessionId: string; id: string; runId: string }]
  'subagent/end': [{ id: string; runId: string; stopReason: string; lastAssistantMessage: TextBlock[] }]
  'agent/assistant-stream': [{ agent: Agent; frame: Frame }]
}
interface Args {
  action: string
  title?: string
  phase?: string
  participants?: number
  groupId?: string
  summary?: string
  selected?: string[]
  selectionReason?: string
}
interface Registry extends Tools<[Args, { agent: Agent; signal: AbortSignal; callId: string }], Agent> {
  guard?(check: (exec: GuardCall) => { reason: string; info: { code: string } } | undefined): void
}
export interface CollaborationContext {
  get(key: 'tools'): Registry | undefined
  get(key: 'sessions'): { get(id: string): Session | undefined; list?(): Session[] } | undefined
  get(
    key: 'agents',
  ): { get(id: string): { send(message: object, mode: 'next-step', notify: boolean): void } | undefined } | undefined
  on<K extends keyof Listeners>(event: K, listener: (...args: Listeners[K]) => void): void
}
