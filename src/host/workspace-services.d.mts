import type {UnitEvents as importUnits} from './work-units.mjs'
import type { Agent as Scoped } from './capability-services.mjs'
import type { Tools } from './tool-surface.mjs'
import type { WorkerMode } from '../shared/contracts.mjs'
import type { Agent, Controller, Level, Part, Session, SessionEvent, Task, TaskType, Role } from './workspace-domain.mjs'

export interface TaskExecution {
  agent: Agent & Scoped
  name: string
  signal: AbortSignal
  arguments?: Record<string, unknown>
  callId: string
  concludeTurn?(): void
}

export interface WorkerRequest {
  attemptId?:string
  step?:number
  retryPolicy?:unknown
  agent: Agent
  signal: AbortSignal
  turn: number
  failure?: {code?: string, message?: string}
}

interface HostEvents extends importUnits<Session> {
  'agent/request-error': [WorkerRequest, () => Promise<unknown>]
  'workspace/session-archived': [{sessionId: string}]
  'subagent/start': [{id: string}]
  'agent/request-finish': [
    {agent: Agent, signal: AbortSignal, turn: number, step: number, attemptId?:string, retryPolicy?:unknown, reason:
      {kind: 'stop' | 'tool-calls' | 'max-tokens'} |
      {kind: 'error' | 'aborted', failure: {code: string, message?: string}}},
    () => Promise<unknown>,
  ]
  'system-prompt/assemble': [unknown, {session?: Session, toolStep?: {declarations?: import('./capability-services.mjs').Tool[]}}, () => Promise<Assembly>]
  'agent/inbox/claimed': [{agent: Agent & Scoped, message?: {source?: {kind: string, name?: string, form?: string}, content?: Part[]}}]
  'approval/request': Parameters<Parameters<NonNullable<Parameters<typeof nativeApprovals>[0]['ctx']['on']>>[1]>
  'session/event': [Session, SessionEvent]
  'session/disposed': [Session]
  'agent/pre-step': [{agent: Agent, modelSelection?: import('../shared/models.mjs').NativeRoute, step: number, turn: number}, () => Promise<Decision>]
  'agent/created': [{agent: Agent}]
  'ready': []
  'tools/change': []
}

export interface WorkspaceServices {
  shell?: import('./check-timeout.mjs').ShellLimits
  jobs?: import('./workspace-checks.mjs').CheckJobs
  sandbox?: import('./check-seatbelt.mjs').SeatbeltProvider
  sessionController: Controller
  workspaceRegistry?: {
    readonly archivedSessionIds?: readonly string[]
    archiveSession?(id: string): Promise<void>
    environments?: { mainDirectory(id: string): string }
    list(): readonly { path?: string, defaultEnvironmentId?: string, sessionIds: readonly string[], attachSession(id: string): Promise<void> }[]
  }
  sessions?: {
    get?(id: string): Session | undefined
    flush?(session: Session): Promise<void>
    list?(): Session[]
  }
  workingDirectory?: {
    host?(session: Session): {cwd: string, id: string} | undefined
    get?(session: Session): string | undefined
    ensure?(agent: Agent, signal: AbortSignal): Promise<string>
  }
  agents?: {list?(): Agent[], get?(id: string): Agent | undefined}
  tokenMeter?: {estimateMessage(message?: import('./workspace-domain.mjs').Message): number}
  skills?: {list(scope: SkillScope): Promise<Skill[]>, get(name: string, scope: SkillScope): Promise<Skill | undefined>}
  sessionQuery?: import('./session-usage.mjs').ReadOptions['sessionQuery']
  userQuestions: ReturnType<Parameters<typeof nativeApprovals>[0]['ctx']['get']>
  tools: Tools<[TaskInput | WorkerInput, TaskExecution], Agent> & {
    get?(name: string, agent: {session: Session}): unknown
    execute(request: {agent: Agent, signal: AbortSignal, calls: {type: string, name: string, id: string, arguments: string}[]}): Promise<{
      results: {result?: {isError?: boolean, error?: {message: string}, value?: {exitCode?: number, hosts?: {hostId: string, name?: string}[], workspaces?: {workspaceId: string}[]}}}[]
    }>
  }
}

export interface Section {name: string, text?: string, complete?: boolean, retire?: boolean}
export interface Assembly {sections: Section[], contexts?: Section[]}
export type WorkspaceContext = WorkspaceHost & import('./capability-services.mjs').CapabilityContext & import('./model-context-services.mjs').ModelContext
interface WorkspaceHost {
  get(key: 'tools'): WorkspaceServices['tools']
  get(key: 'skills'): WorkspaceServices['skills']
  get(key: 'agents'): WorkspaceServices['agents']
  on?(event: 'session/disposed', listener: (session: Session) => unknown): (() => void) | undefined
  get(key: 'systemPrompt'): {assemble?(input: {signal: AbortSignal}): Promise<Assembly>} | undefined
  get<K extends keyof WorkspaceServices>(name: K): WorkspaceServices[K]
  on?<E extends keyof HostEvents>(event: E, listener: (...args: HostEvents[E]) => unknown, options?: { prepend: boolean, global?: boolean }): (() => void) | undefined
  effect?(init: () => () => void): void
  logger?: {warn?(message: string): void}
}
export interface WorkspaceRuntime {
  snapshotRoot?: string
  closeout?(agent: Agent, kind: string): Promise<{verdict:string,verificationId?:string,message?:string}>
  units?:import('./work-units.mjs').WorkUnits
  trace?: import('./native-trace.mjs').NativeTrace
  enabled: boolean
  transport?(session: Session, childId: string, dispatch: import("./delegation.mjs").DelegateDispatch | undefined, alternate?: string): void
  standard?(agent: Agent): boolean
  usage?(id: string): unknown
  retain?(session: Session, key: string): void
  release?(session: Session, key: string): void
  canList?(session: Session): boolean
  isLite?(session: Session): boolean
  isActive(session: Session): boolean
  execution?(id: string, options?: {forTaskSwitch: true}): {participants: {route?:string}[], coordinator?:string} | null
  restoreWorkers?(rootSession: string, cwd: string, tasks: Task[]): void
  recordWorkers?(tasks: Task[]): void
  taskId?(session: Session): string | undefined
  attachWorkspaceTasks?(service: import("./runtime-services.mjs").Work): void
}
export interface WorkspaceSettings {
  disabledProviders?: readonly string[]
  verificationModel?: string
  verificationCli?: string
  aliases?: readonly string[]
  teamRiskReview?:boolean
  teamDeliveryMode?:'legacy'|'owner'
  teamATDD?:boolean
  teamBusiness?: boolean
  teamSpeculation?: number
  teamWorkspace?: string
  teamGovernance?: boolean
  teamModels?: number
  teamWriters?: number
  teamChecks?: number
  teamElastic?: boolean
  teamMinWorkers?: number
  teamMaxWorkers?: number
  teamIdleSeconds?: number
  persistentTeam?: string
  taskConcurrency: number
  defaultTaskMode: string
  workerPermissions?: string
  stageLimits?: Partial<import('./settings.mjs').StageLimits>
}
export interface TaskInput {
  managed?: boolean
  finish?: boolean
  business?: unknown
  tasks?: unknown
  followUpOf?: string
  taskId?: string
  title?: string
  prompt?: string
  action?: string
  goalId?: string
  offset?: number
  limit?: number
  resourceAudit?: boolean
  timeoutSeconds?: number
  batchId?: string
  pools?: string[]
}

export interface Assignment {
  nativeLite?: boolean
  directWorker?: boolean
  routing?: boolean
  clarifying?: boolean
  sessionId: string
  coordinatorSessionId: string
  taskId: string
  goalId?: string | undefined
  cwd: string
  writeScopes: string[]
  preemptiveFiles?: string[] | undefined
  auditLog: string | undefined
  role?: Role | undefined
  mode?: WorkerMode | undefined
  resourcePools?: Task['resourcePools']
  baseline?: Task['baseline']
  reportVersion?: number | undefined
  acceptanceLevel?: Level | undefined
  sandboxOverride?: number | undefined
  allowPurge?: boolean
  optimization?: {omit: string[]} | undefined
  context?: {
    protocol: string
    protocolVersion: number
    policy: {readOnly: boolean, noDelegation: boolean, noEscalation: boolean}
    taskType: TaskType | undefined
    constraints: string[]
    capabilities: Task['capabilities']
    instructions: string[]
  }
}

import type { Approval, Goal, GoalTask, Lock, Report, Save, Schedule, SessionState, Stage, Tree, Warn } from './workspace-domain.mjs'
import type { createTaskLifecycle } from './workspace-lifecycle.mjs'
import type { nativeApprovals } from './workspace-approvals.mjs'
import type { createCapabilityPool } from './capability-pool.mjs'

export interface Control {
  business?:unknown
  priority?: number
  snapshotId?: string
  freshWorker?: boolean
  afterTaskId?: string
  model?: string
  member?: string
  readOnly?: boolean
  action: string
  taskId?: string
  taskIds?: string[]
  targets?: [string, number][]
  goalId?: string
  revision?: number
  prompt?: string
  criteria?: string[]
  answer?: string
  future?: boolean
  approvalId?: string
}
export interface WorkerInput {
  alternatives?: import('./team-speculation.mjs').Option[]
  to?: string[]
  revision?: number
  key?: string
  kind?: import('../shared/board.mjs').BoardPost['kind']
  message?: string
  checkId?: string
  replyTo?: number
  issueType?: import('./workspace-domain.mjs').IssueType
  hold?: boolean
  constraints?: string[]
  acceptanceLevel?: string
  requiredCapabilities?: string[]
  document?: string
  questions?: unknown
  prompt?: string
  criteria?: string[]
  action: string
  plan?: string
  dependencies?: string[]
  writeScopes?: string[]
  readFiles?: string[]
  interfaces?: string[]
  resourcePools?: unknown
  evidence?: string
  stages?: Stage[] | undefined
  verdict?: Report['verdict']
  coverage?: string[] | Record<string, string | (string | number)[]> | undefined
  question?: string
  choices?: string[]
  taskId?: string
  query?: string
  scope?: string
  summaryOnly?: boolean
  offset?: number
  line?: number
  evidenceId?: string
  capability?: string
  checkScope?:string | undefined
  criterionId?: string | undefined
  suite?: string | undefined
  packagePath?: string | undefined
  target?: string | undefined
  script?: string | undefined
  reuse?: boolean | undefined
}
export interface FullOptions {
  snapshots: ReturnType<typeof import('./workspace-snapshots.mjs').workspaceSnapshots>
  ctx: WorkspaceContext
  settings: WorkspaceSettings
  resolveSession(id: string): Promise<Session | null>
  pool: ReturnType<typeof createCapabilityPool>
  runtime: WorkspaceRuntime
  tools(): WorkspaceServices['tools']
  guard(agent: Agent): Promise<Tree>
  assignment(session: Session): Assignment | null
  load(id: string): Promise<Tree | null>
  locked: Lock
  save: Save
  schedule: Schedule
  wake(id: string, delay?: number): void
  trees: Map<string, Tree>
  visible(agent: {session: Session}, listing?: boolean, preview?: boolean): boolean
  scopes(paths: string[]): string[]
  cancelTask: ReturnType<typeof createTaskLifecycle>['cancelTask']
  stopTasks: ReturnType<typeof createTaskLifecycle>['stopTasks']
  stateOf(id: string): Promise<SessionState>
  controller(): Controller
  signal: AbortSignal
  writing(task: Task): boolean
  updateWorker(tree: Tree, task: Task): Promise<void>
  warn: Warn
  withCwdLock?: Lock
  wakePeers?(cwd: string, tree: Tree): void
}

interface SkillScope {
  scope: Agent
  cwd: string | undefined
  host: string | undefined
  signal: AbortSignal
}
export interface Skill {
  name: string
  provider: string
  path?: string
  description?: string
  whenToUse?: string
  invocation?: {modelInvocable?: boolean}
  content?: string
  resourceBase?: unknown
}
export type Decision = {kind: 'enter', messages: import('./workspace-domain.mjs').Message[]} | {kind: 'reject' | 'skip' | 'stop'}
