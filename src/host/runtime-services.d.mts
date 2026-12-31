import type { CloseoutResult, CloseoutState, CloseoutWorkspace, DeliveryIssue, DeliveryReview, FileProof } from './closeout.mjs'
import type { Preflight, PreflightContext, Candidate } from './preflight.mjs'
import type { ReviewContext } from './review-evidence.mjs'
import type { HistoryAgent, HistoryContext } from './history.mjs'
import type { Session, Message, Event } from './session-services.mjs'
import type { Tools } from './tool-surface.mjs'
import type { NativeRoute } from '../shared/models.mjs'
import type { LedgerEvent } from './ledger-events.mjs'

export type Agent = {session: Session}
export interface Arguments {
  [key: string]: unknown
  agent?: string
  file_path?: string
  path?: string
  sandbox_permissions?: unknown
}
export interface Execution {
  concludeTurn?(): void
  name: string
  agent: import("./workspace-services.mjs").TaskExecution["agent"]
  signal: AbortSignal
  callId: string
  arguments: Arguments
}
interface Result { isError?: boolean; error?: { message?: string; info?: {code?: string} } }
export interface GateArgs { scope?: string; kind?: 'read-only' | 'code' }
export interface Job {
  nativeLite?: boolean
  goalId?: string | undefined
  taskId: string
  mode?: import("../shared/contracts.mjs").WorkerMode | undefined
  role?: string | undefined
  writeScopes: string[]
  auditLog: string | undefined
  acceptanceLevel?: string | undefined
  reportVersion?: number | undefined
}
export interface Work extends CloseoutWorkspace {
  assignment(session: Session): Job | null
  visible(agent: Agent, listing?: boolean): boolean
  full?: {
    preview?(session: Session): boolean
    summaryTaskId?(sessionId: string, rpcId: string): string | undefined
    notice(agent: Agent, messages: Message[]): string | undefined
    denial(exec: Execution, owner?: Session): string | undefined
    status(id: string): unknown
    reopen(session: Session, review: DeliveryReview, job: {taskId:string; reportVersion:number}): Promise<unknown>
  }
  recordScopeRefusal?(exec:Execution):void
  writeDenial(session: Session, cwd: string, args: Arguments, name?:string): string | undefined
  withWriteLease(session: Session, cwd: string, args: Arguments, next: (create?:boolean) => Promise<Result>, name?:string, signal?:AbortSignal): Promise<Result>
  resourceDenial(session: Session, exec: Execution): string | undefined
  reviewContext(session: Session, evidence: import("./file-attribution.mjs").WritingEvidence[], taskId: string): Promise<ReviewContext | undefined>
  participants(id: string): {id: string; label: string}[]
}
interface Failure { verdict: 'NOT_VERIFIED'; reviewer: string; message: string; actualRoutes: Record<string, number>; kind?: never }
export interface State extends CloseoutState {
  cwd: string
  preflight: Preflight | null
  prepared: (Candidate & {binding: string}) | null
  closeout: CloseoutResult | Failure | null
  exhausted: Set<string>
  childRuns: Record<string, string>
  requestRoutes: Record<string, string>
  verifying?: boolean
}
export interface Window {
  owner: Session
  id: string
  cwd: string
  state: State
  overlaps: boolean
  before?: string
  targeted?: boolean
  credited?: boolean
  failed?: boolean
}
interface Environment extends Tools<[GateArgs, Execution], Agent> {
  guard?(guard: (exec: Execution) => {reason: string} | undefined): () => void
}
interface Step {
  agent: HistoryAgent
  signal: AbortSignal
  turn: number
  modelSelection?: NativeRoute
}
interface Child {
  id: string
  runId: string
  parentSessionId: string
  stopReason?: string
  lastAssistantMessage?: string
  local?: boolean
}
export type RuntimeEvent = Event & LedgerEvent & {
  data: {
    name: string
    arguments?: unknown
    childId?: string
    reason?: {error?: {message?: string}}
    message?: {source?: {provider?: string; model?:string; callId?:string}}
    provider?: string
    model?: string
  }
}
import type {UnitEvents} from './work-units.mjs'
interface Events extends UnitEvents<Session> {
  'fs/write-intent': [unknown,Execution,()=>Promise<{kind:string}|undefined>]
  'session/event': [Session, RuntimeEvent]
  'subagent/start': [Child]
  'subagent/end': [Child]
  'session/created': [Session]
  'session/disposed': [Session]
  'agent/pre-step': [Step, () => Promise<{ kind:string; messages:Message[] }>]
  'tools/pre-execute': [Execution, () => Promise<unknown>]
  'tools/execute': [Execution, () => Promise<Result>]
  'tools/result': [Execution, Result]
  'agent/turn-stopping': [AgentWrap]
}
interface AgentWrap {agent: Agent}
export type RuntimeContext = {
  get(name:'sessionController'):import('./workspace-domain.mjs').Controller|undefined
  get(name: 'sessions'): {get(id: string): Session | undefined; list?(): Session[]}
  get(name: 'subagents'): {
    listDescendants(id: string, signal: AbortSignal): Promise<{kind: string; id: string}[]>
    interrupt(id: string, request: {kind:'user'}): Promise<unknown>
  } | undefined
  get(name: 'tools'): Environment
  on<K extends keyof Events>(name: K, listener: (...args: Events[K]) => unknown, options?:{prepend:boolean,global?:boolean}): void
} & PreflightContext & HistoryContext

export interface Updates {
  task: { taskId: string; fingerprint: string | null }
  preflight: { value: Preflight }
  issue: { value: DeliveryIssue }
  usage: { route: string }
  child: { id: string; runId: string }
  verification: { value: DeliveryReview }
  closeout: { value: CloseoutResult | Failure }
  fallback: { reason: string }
  prepared: { value: Candidate & {binding: string} }
}
export type AuditEvent = { [K in keyof Updates]: Updates[K] & { kind: K; taskId: string } }[keyof Updates]
