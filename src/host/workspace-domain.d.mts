import type { Session as HostSession } from './session-services.mjs'
import type { WorkerInput } from './workspace-services.mjs'
import type { WorkerMode } from '../shared/contracts.mjs'
import type { ResourceAssignment } from './workspace-resources.mjs'

export type TaskStatus = 'queued' | 'starting' | 'running' | 'waiting' | 'parked' | 'cancelling' | 'cancelled' | 'completed' | 'failed'
export type GoalStatus = 'dispatched' | 'approval' | 'developing' | 'acceptance' | 'repair' | 'answered' | 'verified' | 'failed' | 'cancelled' | 'blocked' | 'paused'
export type Role = 'analyst' | 'worker' | 'acceptance' | 'repair'
export type TaskType = 'development' | 'research' | 'diagnosis' | 'test' | 'review'
export type Level = 'L1' | 'L2' | 'L3'
export type WaitReason = 'message' | 'approval' | 'resources'

export interface Stage {
  evidenceIds?: string[]
  name: string
  evidence: string
  verdict: 'PASS' | 'BLOCKED' | 'ISSUES'
  checkId?: string
}
interface Draft {
  id: string
  at: number
  state: 'pending' | 'rejected'
  raw: WorkerInput
}
export interface Check {
  criterionId?:string
  testFiles?:string[]
  timeoutMs?: number
  outcome?: import('./check-timeout.mjs').CheckOutcome
  durationMs?: number
  exitCode?: number
  shellExitCode?: number
  at?: number
  id: string
  suite: string
  output: string
  outputHash?: string
  listingHash?: string
  commandHash?: string
  fingerprint?: string
  passed: boolean
  terminal?: boolean
}
export type IssueType = typeof import('./workspace-repair.mjs').issueTypes[number]
export interface Report {
  issueType?: IssueType
  version?: number
  verdict: Stage['verdict'] | 'PARTIAL'
  evidence: string
  stages?: Stage[] | undefined
  taskId?: string | undefined
  coverage?: string[] | undefined
  at?: number
  coverageById?: Record<string, string>
}
export interface Evidence {
  id: string
  tool: string
  path?: string
  pages?: number[]
  from?: number
  to?: number
  matches?: [string, number][]
  hash: string
  length: number
}
export interface Citation {
  criterion: number
  references: {
    path: string
    from: number
    to: number
    ids: string[]
    captured: boolean
    gaps?: [number, number][]
  }[]
}

export interface Task extends ResourceAssignment {
  continuesTaskId?:string
  priorRevision?:number
  recheckFiles?:string[]
  carried?: {goalId:string,revision:number,taskId:string,proof?:string,projectNode?:boolean,files:string[],checks:string[]}[]
  deliveryProof?:string
  boundCriteria?:string[]
  replacementBase?:{before:string,rest:string,paths:string[]} // legacy proof input
  editedFiles?:{file:string,before:string,after:string}[]
  projectEvidence?:{
    root:string
    files:string[]
    observed:string[]
    changes:{file:string,before:string|null,after:string}[]
  }
  nodeScope?:'task'|'project'
  proposal?: import('./team-speculation.mjs').Proposal
  resumePoint?: { at:number, task:string, revision:number, space:string, base:string, snapshot:string, session:string,
    member:string, generation:number, permission:string, approval:string|null, effects:string[], files:string[], consumed?:number }
  contractTask?:{kind:'author'|'reviewer',file:string,criterion:string}
  selfTests?:{file:string,hash:string,revision:number,base:string,outputHash:string,check:string}[]
  dataProof?:{version:string,root:string,check:string,hash:string,output:string}
  localProof?:{check:string,version:string,keys:string[]}
  redTest?:{hash:string,check:string,version:string,outputHash:string}
  businessReview?:string
  businessBase?:string
  businessProof?:import('./team-business.mjs').BusinessEvidence
  integrated?: { at:number, paths:string[] }
  space?: import('./team-workspace.mjs').Space
  waitCause?: 'dependency' | 'file' | 'resource' | undefined
  waits?: { reason: string, start: number, end?: number }[]
  memberId?: string
  pool?: { preferred: string, claimedAt?: number, reads: string[], writes: string[] }
  generation?: number
  queueSeq?: number
  priority?: number
  inputs?: { taskId: string, revision: number, file: string, digest?: string }[]
  deliveries?: { id: string, state: string, at: number, checks: string[], output?: Task['outputVersion'] }[]
  freshSession?: boolean
  suspension?: { at: number, sessionId: string, generation: number, scopes: string[], checks: string[] }
  requiredMode?: 'standard' | 'lite'
  intakeStart?: number
  intakeCorrection?: string
  intakeRetries?: number
  deliveryRecovery?: { checks: string[], missing: string[] }
  resumedBeforeWrite?: boolean
  interruptedWork?: boolean
  exploring?: boolean
  routing?: 'native' | 'pending' | 'selected' | 'answered'
  assessment?: boolean
  requirements?: import('./requirements.mjs').Requirements
  handoff?: import('./analysis-handoff.mjs').AssignmentPlan[]
  expanded?: boolean
  dependencyFailure?: boolean
  plannedDependencies?: string[]
  id: string
  status: TaskStatus
  title: string
  prompt: string
  scopeRefusals?: {task:string,session:string,callId:string,seq:number,name:string,path:string}[]
  createOnly?: string[]
  createdFiles?: {file:string,version:string}[]
  writeScopes: string[]
  updatedAt?: number
  createdAt?: number
  shared?: boolean
  coordinatorTaskId?: string | null | undefined
  callId?: string | undefined
  batchId?: string | null
  goalId?: string
  retryOf?: string
  retriedBy?: string
  retryCount?: number
  previousFailure?: {error: string | undefined, diagnostics: Task['diagnostics']}
  previousStageId?: string
  failureTaskId?: string | null
  sessionId?: string
  auditLog?: string | undefined
  preemptiveFiles?: string[] | undefined
  role?: Role
  mode?: WorkerMode
  revision?: number
  phase?: WaitReason | 'implementation' | 'acceptance' | 'design' | 'reported'
  park?: WaitReason
  pauseRequested?: boolean
  continuation?: string
  boardCursor?: number
  boardWait?: { revision: number, from: string[] }
  parallelId?: string
  reuseTaskId?: string
  holdSlot?: boolean
  outputVersion?: { file: string, digest: string, at: number }
  delivery?: 'complete' | 'hold' | 'fail'
  outputFile?: string
  outputBefore?: string | null
  stopOnExit?: number
  afterCheckpoint?: string
  checkpoint?: { at: number, evidence: string, hold: boolean }
  cancellationSnapshot?: { at: number, file: string, digest: string | null }
  timeline?: { seq?: number, at: number, status: TaskStatus, session?: string, held: string[], dependencies?: string[], blockers: string[], paused: boolean, slot?: boolean, checkpoint?: number, checks: string[], lease?: string }[]
  activity?: { start: number, end: number, tool: string, callId: string, file?: string }[]
  paused?: boolean
  granted?: boolean
  plan?: string
  replan?: string
  resolvedConflicts?: string[]
  approvalId?: string
  answer?: {question: string, answer: string, actor: Actor}
  waitingSince?: number
  waitOrder?: number
  readFiles?: string[] | undefined
  continueFrom?: string | undefined
  promptRequestId?: string
  startedAt?: number
  stateObservationFailures?: number
  eventStart?: number
  eventEnd?: number
  error?: string
  diagnostics?: Record<string, unknown>
  checks?: Check[]
  evidenceIndex?: Evidence[] | undefined
  citations?: Citation[]
  report?: Report
  reportError?: string
  result?: string
  verificationId?: string
  model?: string
  verdict?: 'VERIFIED' | 'VERIFIED_WITH_DEGRADATION' | 'INDIVIDUALLY_VERIFIED' | 'ANSWERED' | 'BLOCKED' | 'ISSUES' | 'PARTIAL'
  stageUsage?: {rounds: number}
  stopReason?: string
  baseline?: {fingerprint: string, capturedAt: number, files: [string, string][]}
  initialFingerprint?: string
  progress?: string
  sandboxOverride?: number | undefined
  worktreePath?: string
  writingEvidence?: {route:string, path:string}[]
  reportHistory?: {report: Report, at: number, reason: string | undefined, reviewId?: string, verdict?: string, findings?: unknown[] | undefined}[]
  pendingReport?: Draft
  rejectedReports?: (Draft & {reason: string, kind: 'format' | 'validation'})[]
  remoteDiscovery?: {status: string, hostIds?: string[], workspaceIds?: string[]}
  finalAttempt?: {reason:string, at:number}
  capabilities?: Capabilities | undefined
  taskType?: TaskType
  requiredCapabilities?: string[]
  inferredCapabilities?: string[]
  shellRequired?: boolean
  shellApproved?: boolean
  permissionMode?: 'strict' | 'inherit' | 'ask'
  mandatorySuites?: string[]
  parentReadOnly?: boolean
  customCriteria?: boolean | undefined
  criteria?: string[]
  interfaces?: string[]
  dependencies?: string[] | undefined
  blockers?: string[]
  acceptanceLevel?: Level | undefined
  priorRounds?: number
  reportsOnly?: boolean | undefined
  repairSignature?: string
  repairOf?: string | undefined
  updatedDependency?: string
  resumeFrom?: {taskId: string, plan?: string | undefined, writeScopes: string[], readFiles?: string[] | undefined}
}

// Legacy batch entries have neither goal nor mode. Only Full jobs enter the
// goal workflow and receive worker permissions.
export interface GoalTask extends Task {
  goalId: string
  revision: number
  role: Role
  mode: WorkerMode
  taskType: TaskType
  criteria: string[]
}

export type Actor = 'user' | 'parent'
export type Capabilities = {isolatedShell: boolean, remoteInventory?: boolean, sandboxProbedAt: number | null, manifests?: string[]}
export interface Approval {
  actor?: Actor
  answer?: string
  resolvedAt?: number
  interview?: ReturnType<typeof import('./requirements.mjs').interview>
  id: string
  revision: number
  taskIds: string[]
  kind: 'question' | 'conflict' | 'upgrade' | 'permission'
  question: string
  choices: string[]
  status: 'pending' | 'expired' | 'answered' | 'rejected' | 'cancelled'
  sent?: boolean
  authority: Actor
  at: number
}
export interface TeamDecision {
  scope:string, revision:number, version:number, source:'user'|'worker', sourceId:string, at:number,
  kind:'question'|'localOrder', question:string, choices:string[], answer:string, invalidatedAt?:number
}
export interface Goal {
  deliveryPolicy?:{version:1|2,mode:'owner'|'legacy',atdd:boolean,standard:boolean,tiered?:boolean}
  verification?:import('./verification-map.mjs').Verification|undefined
  releasedBusiness?: import('./team-business.mjs').Contract
  business?: import('./team-business.mjs').Contract
  decisions?: TeamDecision[]
  requestId?: string
  teamId?: string
  isolated?: boolean
  board?: import('../shared/board.mjs').BoardPost[]
  repairBlock?: { review: string, owner: string, route: string, reason: string }
  analysis?: { mode: 'single' | 'parallel', requiredCapabilities: string[] }
  id: string
  deliverable?: 'clickable-prototype'
  title: string
  taskType: TaskType
  revision: number
  status: GoalStatus
  approvals: Approval[]
  notifyParent?: boolean
  parallel?: boolean
  stageNotified?: string
  notified?: string
  followUpOf?: string
  reusedDeliveries?:{job:string,taskId:string,consumers:string[],files:string[]}[]
  parallelOrigin?:string
  recentExchanges?: { user: string, assistant: string }[]
  versions?: {revision: number, criteria: string[], objective: string, at: number}[]
  usage?: {buckets: Record<string, number>, total: number | undefined, incomplete: boolean}
  allowPurge?: boolean
  sessionId?: string | undefined
  original: string
  objective: string
  constraints: string[]
  originalConstraints?: string[]
  criteria: string[]
  coordinatorTaskId: string | undefined
  callId: string
  createdAt: number
  updatedAt?: number
  history: {at: number, event: string, detail: unknown}[]
  repairs: number
  changes?: string[]
  delegate?: boolean
  primaryTaskId?: string
  requestedLevel?: 'auto' | Level
  acceptanceLevel?: Level | 'L0'
  acceptanceProof?: {checkId:string, fingerprint:string, at:number, criteria:number, counts:unknown}
  l1Failure?: {reason:string, detail?:string, gaps?: unknown[], criteria?: string[]}
  productVerdict?: 'PASS' | 'ISSUES' | 'PARTIAL'
}

export interface Member {
  id: string
  generation: number
  current?: string
  sessionId?: string
  idleSince?: number
  sleeping?: boolean
  lastVerified?: string
}
export interface Workspace {
  team?: { speculation?:number, isolated?: boolean, published?: string[], managed?: Record<string,string>, id: string, enabled: boolean, nextSeq: number, members: Member[], elastic?: { min: number, max: number, idleMs: number } }
  enabled: boolean
  version: 1
  coordinatorSessionId: string
  activeBatchId: string | null
  nextId: number
  nextBatchId: number
  nextGoalId?: number
  archivedBatches: string[]
  goals?: Goal[]
  tasks: Task[]
}
export interface ForegroundWrite {
  sessionId: string
  writeScopes: string[]
  since: number
  waiting: boolean
}
export interface Tree {
  // Insertion order is FIFO for overlapping foreground requests. Never persisted.
  foreground?: Set<ForegroundWrite>
  budget?: ReturnType<typeof import('./team-budget.mjs').createBudget>
  data: Workspace
  cwd: string
  session: Session
  path: string
  history: Map<string, Task>
  archivedSessions: Set<string>
  waiters?: Set<Task>
}
export type Lock = <T>(id: string, action: () => Promise<T>) => Promise<T>
export type Save = (tree: Tree) => Promise<void>
export type Schedule = (tree: Tree, data?: Workspace) => Promise<void>
export type Warn = (message: string) => void

export interface Part {
  id?: string
  name?: string
  type: string
  text?: string
  isError?: boolean
  content?: Part[]
}
export interface Message {
  role?: string
  source?: { provider?: string; model?: string; callId?: string, kind?: string, summary?: string, name?: string, form?: string, entries?: {name: string}[], sections?: {name: string, text?: string}[] }
  toolCallId?: string
  isError?: boolean
  content: Part[]
}
export interface SessionEvent {
  type: string
  seq: number
  surfaceOp?: {op: string, startSeq?: number, endSeq?: number}
  sourceEventSeqs?: number[]
  data: {
    step?: number
    turn?: number
    inserted?: Message[]
    target?: string
    error?: {code?:string,name?:string}
    reason?: {kind:string, error?: {message:string, code?:string}}
    callId?: string
    name?: string
    arguments?: string
    message?: Message
    source?: {kind: string, rpcId?: string, name?: string, form?: string}
    content?: Part[]
    mode?: string
    preset?: string
  }
}
export interface Session extends HostSession {
  id: string
  header: {agentPreset?: string, cwd?: string, origin?: string, parentSession?: string}
  surface?: {nodes?: number[]}
  append(type: string, data: object, options?: object): void
  append(batch: unknown[]): void
  eventAt?(seq: number): SessionEvent
  deriveMessages(): (Message & import("./session-services.mjs").Message)[]
  inheritedEventCount?: number
  snapshotEvents(): (SessionEvent & import("./session-services.mjs").Event)[]
  isOwnSeq?(seq: number): boolean
  deriveEventMessage?(event: SessionEvent): Message | undefined
}
export interface Agent {
  session: Session
  inject?(message: Message): void
  model?: {current?(): import("../shared/models.mjs").NativeRoute | undefined; select(route: {provider: string, model: string, reasoningEffort?: string}): void}
  followup?(message: Message & {id: string}): void
  whenIdle?(): Promise<void>
  ctx: {
    get(name: 'tools'): ReturnType<import('./capability-services.mjs').Agent['ctx']['get']>
    get(name: 'systemPrompt'): {
      context(options: {name: string, order: number, required: boolean, interpolate: boolean, text(): string}): () => void
      getContextOrder(name: string): number
    }
  }
}
export interface Controller {
  state(args: {sessionId: string}, signal: AbortSignal): Promise<SessionState>
  wait(args: {sessionId: string, timeoutMs: number, maxMessages: number}, signal: AbortSignal): Promise<unknown>
  resolveAgent(id: string): Promise<{agent?: Agent}>
  create(args: {cwd: string, agentPreset?: string}): Promise<{sessionId:string}>
  cancel(args: {sessionId:string}): Promise<{accepted: boolean}>
  updateQueue(args: {sessionId:string, itemId:string, action:{kind:'remove'}}):Promise<unknown>
  prompt(args: {sessionId:string, requestId:string, mode:'queue', content:Part[]}, signal:AbortSignal):Promise<{accepted:boolean}>
}
export interface SessionState {
  running: boolean
  queue?: {id:string, placement:string, rpcId?:string}[]
  pendingInput?: unknown[]
}
