import {bindRechecks,changedDelivery,deliveryPlan} from './delivery-dependencies.mjs'
import { baseVersion,dataRequest,lockTests, routeFailures, assertBusiness, validateBusiness, requirements } from './team-business.mjs'
import {bytes,git} from './team-workspace.mjs'
import { gitProvider, integrate, taskCwd } from './team-workspace.mjs'
import { confirmedDecision, enroll, memberReady, inputState } from './persistent-team.mjs'
import { waitingForPost, reviewPost } from './workspace-board.mjs'
import { repairDecision } from './workspace-repair.mjs'
import { parallelPlan } from "./parallel-work.mjs"
import { applyInterview, discussing, initialRequirements, needsConfirmation } from './requirements.mjs'
import { parseHandoff, route, type Route } from './analysis-handoff.mjs'
import type { WorkerInput } from './workspace-services.mjs'
import type { Actor, Approval, Capabilities, Goal, GoalStatus, GoalTask, Level, Role, Task, Tree, Workspace } from './workspace-domain.mjs'
import { acceptanceFloor, capabilityPlan, current, lookup, reportOnly, taskType, workerPolicy, type Spec } from './workspace-policy.mjs'
import { errorMessage } from '../shared/contracts.mjs'
export { acceptanceContext, goalBrief, workerProtocol } from './workspace-brief.mjs'
export { allowsInventory, capabilityPlan, current, goalStatus, lookup, reportOnly, taskType, taskTypes, workerPolicy } from './workspace-policy.mjs'

interface Intake extends Spec {
  analysis?: Route | 'requirements'
  assessment?: boolean
  discovery?: 'discussion' | 'plan' | 'product'
  tasks?: Spec[]
  constraints?: string[]
  acceptanceLevel?: string
}
interface DecisionRequest {
  action: Approval['kind']
  question: string
  choices?: string[]
  capability?: string
  interview?: Approval['interview']
}
interface Decision {
  action: 'delegate' | 'decide'
  approvalId: string
  answer?: string
  future?: boolean
}
interface Plan {
  plan: string
  dependencies?: string[]
  writeScopes?: string[]
  readFiles?: string[]
  interfaces?: string[]
  resourcePools?: unknown
}
import { missingCitations } from './workspace-evidence.mjs'
import { inventory } from './worker-results.mjs'
import { randomUUID } from 'node:crypto'
import { projectFingerprint,projectFingerprintSync } from './project-checks.mjs'
import { goalDelivered, LIVE, unfinished } from './workspace-state.mjs'
import { clearScopeWait, fileLocks, markScopeWait, precedes } from './workspace-file-locks.mjs'
import { find } from './workspace-batches.mjs'
import { resourcePools } from './workspace-resources.mjs'

const required = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Expected nonempty text')
  return value.trim()
}
const list = (values: string[] = []) => [...new Set(values.map(required))]
const record = (goal: Goal, event: string, detail?: unknown) => {
  goal.updatedAt = Date.now()
  goal.history.push({ at: goal.updatedAt, event, detail })
}
function stage(goal: Goal, status: GoalStatus) {
  if (goal.status !== status) {
    goal.status = status
    record(goal, status)
  }
}
export function newTask(data: Workspace, goal: Goal, spec: Spec, role: Role, capabilities: Capabilities | undefined, plan = capabilityPlan(goal, spec, role)) {
  const task: GoalTask = { id: 'task-' + data.nextId++, goalId: goal.id, revision: goal.revision,
    coordinatorTaskId: goal.coordinatorTaskId, callId: goal.callId, role, mode: role === 'acceptance' ? 'standard' : 'lite',
    taskType: taskType(spec, goal.taskType), capabilities, ...plan,
    customCriteria: !!spec.criteria?.length, title: required(spec.title), prompt: required(spec.prompt), criteria: list(spec.criteria ?? goal.criteria),
    createdAt: Date.now(), shared: true, writeScopes: [], phase: role === 'acceptance' ? 'acceptance' : 'design', status: 'queued' }
  if (role === 'analyst' && !goal.analysis) task.assessment = true
  data.tasks.push(task)
  return task
}

// A requested level is a floor. Only single, explicitly constrained research
// can skip model review. Never infer read-only authority from a delivery.
export const acceptanceLevels: (Level | 'auto')[] = ['auto', 'L1', 'L2', 'L3']
function selectLevel(goal: Goal, tasks: GoalTask[]): Level {
  const floor = acceptanceFloor(goal, tasks)
  if (floor) return floor
  const [task] = tasks
  return tasks.length === 1 && task && (task.role === 'worker' || task.assessment) && task.mode === 'lite' && task.taskType === 'research' &&
    workerPolicy(goal, task).readOnly && !task.requiredCapabilities?.length && !task.writeScopes.length &&
    !task.resourcePools?.length && !task.mandatorySuites?.length && !goal.repairs && goal.revision === 1 ? 'L1' : 'L2'
}

async function lightweightProof(tree: Tree, goal: Goal, task: GoalTask) {
  const { report, checks = [] } = task
  const gaps = missingCitations(task.citations)
  const fail = (reason: string, detail = {}) => { goal.l1Failure = { reason, ...detail } }
  if (gaps.length) return fail('Missing source ranges', { gaps })
  if (!task.initialFingerprint || task.initialFingerprint !== task.baseline?.fingerprint)
    return fail('Project changed before inventory')
  if (task.verdict !== 'INDIVIDUALLY_VERIFIED' || report?.verdict !== 'PASS' || !report.evidence?.trim())
    return fail('Missing individual PASS or report evidence')
  const criteria = task.criteria.flatMap((_, i) => report.coverage?.[i]?.trim() ? [] : ['C' + (i + 1)])
  if (!Array.isArray(report.coverage) || report.coverage.length !== task.criteria.length || criteria.length ||
      !goal.criteria.every(c => task.criteria.includes(c))) return fail('Incomplete criteria coverage', { criteria })
  const check = checks.at(-1)
  if (!check) return fail('Missing inventory check')
  const invalid = checks.find(c => c.suite !== 'inventory' || !c.passed || !c.terminal || c.fingerprint !== task.initialFingerprint)
  if (invalid) return fail('Additional, failed or stale check', { suite: invalid.suite, checkId: invalid.id })
  // A fresh walk bypasses the execution cache. Compare paths as well as counts.
  const fresh = await inventory(tree.cwd, { ...task, role: 'acceptance' })
  if (fresh.fingerprint !== task.initialFingerprint) return fail('Project fingerprint changed')
  if (fresh.output !== check.output || fresh.listingHash !== check.listingHash) return fail('Inventory paths or counts changed')
  return { checkId: check.id, fingerprint: fresh.fingerprint, listingHash: fresh.listingHash,
    counts: JSON.parse(fresh.output), criteria: report.coverage.length, at: Date.now() }
}

// A normal single assignment needs no workflow selection. Explicit review
// requirements and protected deliveries keep their existing evidence contract.
export function initialRoute(goal: Goal, task: Task, managed = false) {
  return managed || acceptanceFloor(goal, [task]) || /\bL1\b/i.test([goal.original, task.prompt, ...(goal.changes ?? [])].join('\n'))
    ? 'pending' : 'native'
}

export function intake(tree: Tree, spec: Intake | undefined, request: string | undefined, taskId: string | undefined, callId: string, available: Capabilities, managed = false) {
  const data = { ...tree.data, tasks: [...tree.data.tasks], goals: [...(tree.data.goals ?? [])] }
  const args = spec ?? { title: required(request).slice(0, 80), prompt: required(request), taskType: 'development' }
  const goal: Goal = { id: 'G-' + (data.nextGoalId ?? 1), revision: 1, taskType: taskType(args), title: required(args.title),
    original: request || required(args.prompt), objective: required(args.prompt), constraints: list(args.constraints),
    criteria: list(args.criteria ?? [args.prompt]), coordinatorTaskId: taskId, callId, status: 'dispatched',
    createdAt: Date.now(), history: [], approvals: [], repairs: 0 }
  if (!goal.criteria.length) throw new Error('Acceptance criteria required')
  data.nextGoalId = (data.nextGoalId ?? 1) + 1
  data.goals.push(goal)
  const tasks = spec ? configure(data, goal, spec, available) : [newTask(data, goal, args, 'worker', available)]
  const first = tasks[0]
  if (!first) throw new Error('Missing worker task')
  if (!spec) {
    first.prompt = goal.original
    goal.objective = goal.original
    first.routing = initialRoute(goal, first, managed)
  }
  goal.primaryTaskId = first.id
  record(goal, 'dispatched', tasks.map(t => t.id))
  return { data, goal, tasks }
}

export function parallelIntake(tree: Tree, input: unknown, request: string | undefined, taskId: string | undefined, callId: string, available: Capabilities, followUpOf?:string) {
  const original = required(request)
  const {plan,reused}=deliveryPlan(parallelPlan(input),input,!!followUpOf&&!tree.data.team?.enabled)
  const result = intake(tree, { title: original.slice(0, 80), prompt: original, analysis: 'direct',
    tasks: plan.map(row => ({ title: row.title, prompt: row.prompt, criteria: row.criteria,
      taskType: row.readOnly ? 'research' : 'development' })) }, original, taskId, callId, available)
  result.goal.parallel = true
  if(reused.length)result.goal.reusedDeliveries=reused
  if (result.data.team?.enabled) {
    result.data.team = structuredClone(result.data.team)
    result.goal.teamId = result.data.team.id
    result.goal.isolated = !!result.data.team.isolated
  }
  const ids = new Map<string, string>()
  const holders = new Set(plan.map(r => r.afterCheckpoint))
  for (const [index, task] of result.tasks.entries()) {
    const row = plan[index]!
    task.parallelId = row.id
    if(row.continuesTaskId)task.continuesTaskId=row.continuesTaskId
    if (result.goal.teamId) {
      const automatic = result.data.team?.elastic && !row.memberId && !row.reuseTaskId && !row.holdSlot && !row.hold && !holders.has(row.id)
      const pooled = row.reassignable ?? automatic
      enroll(result.data, task, row.memberId?.trim() ?? row.id, !!result.data.team?.elastic && !!pooled)
      task.priority = row.priority
      if (row.upstream?.length) {
        task.inputs = [...new Set(row.upstream)].map(taskId => {
          const source = tree.data.tasks.find(t => t.id === taskId)
          if (!source?.memberId || !source.outputFile || !source.revision || source.retriedBy || source.outputFile === row.outputFile)
            throw new Error('Expected an earlier team output in a separate file')
          return { taskId, revision: source.revision, file: source.outputFile }
        })
        task.status = 'parked'
        task.blockers = row.upstream
      }
      if (pooled) {
        if (holders.has(row.id)) throw new Error('Checkpoint holder must be bound')
        task.pool = { preferred: task.memberId!, reads: task.inputs?.map(i => i.file) ?? [], writes: row.outputFile ? [row.outputFile] : [] }
      }
    } else if (row.reassignable || row.upstream?.length) throw new Error('Persistent team required')
    if (row.reuseTaskId) task.reuseTaskId = row.reuseTaskId
    if (row.holdSlot) task.holdSlot = true
    task.delivery = row.hold || holders.has(row.id) ? 'hold' : row.stopOnExit ? 'fail' : 'complete'
    if (task.delivery === 'hold' && (row.readOnly || row.stopOnExit))
      throw new Error('Checkpoint prerequisite must be a writer')
    if (row.outputFile) task.outputFile = row.outputFile
    if (row.stopOnExit) task.stopOnExit = row.stopOnExit
    if (row.readOnly) task.parentReadOnly = true
    if (row.afterCheckpoint) task.afterCheckpoint = required(ids.get(row.afterCheckpoint))
    if (row.dependencies.length) task.dependencies = task.plannedDependencies = row.dependencies.map(id => required(ids.get(id)))
    if (task.afterCheckpoint || task.dependencies?.length) {
      task.blockers = [...task.dependencies ?? [], ...task.afterCheckpoint ? [task.afterCheckpoint] : []]
      task.status = 'parked'
    }
    if (row.requiredMode === 'standard') requireStandard(result.goal, task)
    ids.set(row.id, task.id)
  }
  useTaskChecks(result.goal, result.tasks)
  return result
}

const wantsIndependentReview = (goal: Goal) => /独立.{0,8}(?:审核|审计|验收|复核|验证)|\bindependent(?:ly)?\s+(?:review|audit|verif|check)/i.test(goal.original)

// Decide when creating a workflow. Restored goals keep their evidence contract.
function useTaskChecks(goal: Goal, tasks: GoalTask[]) {
  if (goal.teamId || goal.analysis || wantsIndependentReview(goal) || acceptanceFloor(goal, tasks) ||
      !tasks.some(t => t.taskType === 'development') || tasks.some(t => t.role !== 'worker')) return
  goal.taskOnly = true
  delete goal.acceptanceLevel
}

function configure(data: Workspace, goal: Goal, args: Intake, available: Capabilities) {
  const discovery = args.discovery ?? (args.analysis === 'requirements' ? 'discussion' : undefined)
  const mode = args.analysis === 'requirements' || discovery ? 'parallel' : route(goal, args.analysis ?? (args.tasks?.length ? 'direct' : undefined))
  if (mode !== 'direct') {
    if (args.tasks?.length) throw new Error('Omit tasks when requesting analysis')
    goal.analysis = { mode, requiredCapabilities: args.requiredCapabilities ?? [] }
  }
  const tasks = goal.analysis || args.assessment ? [newTask(data, goal, {
    title: '分析 · ' + goal.title, prompt: goal.objective, taskType: 'research',
  }, 'analyst', available)] : (args.tasks?.length ? args.tasks : [args]).map(spec => newTask(data, goal, {
    ...spec, taskType: taskType(spec, args.taskType), requiredCapabilities: [...new Set([...(args.requiredCapabilities ?? []), ...(spec.requiredCapabilities ?? [])])],
  }, 'worker', available))
  const level = args.acceptanceLevel ?? 'auto'
  const normalized = typeof level === 'string' ? level.trim().toLowerCase() : ''
  const requested = normalized === 'standard' ? 'L2' : acceptanceLevels.find(name => name.toLowerCase() === normalized)
  if (!requested) throw new Error('Invalid acceptanceLevel: omit or use auto, L1, L2, L3')
  goal.requestedLevel = requested
  goal.acceptanceLevel = selectLevel(goal, tasks)
  const first = tasks[0]
  if (!first) throw new Error('Missing worker task')
  if (discovery) first.requirements = initialRequirements(goal.original, discovery === 'product', discovery === 'plan')
  if (tasks.length === 1) {
    const inherited = args.criteria?.length || goal.acceptanceLevel === 'L1' ? goal.criteria : []
    const unique = new Map(inherited.map(c => [c.trim().replace(/[。.]$/, '').replace(/\s+/g, ' '), c]))
    for (const c of first.criteria) {
      const key = c.trim().replace(/[。.]$/, '').replace(/\s+/g, ' ')
      if (!unique.has(key)) unique.set(key, c)
    }
    first.criteria = list([...inherited, ...unique.values()])
  }
  return tasks
}

export const workerRoutes = ['research', 'assessment', 'diagnosis', 'test', 'review',
  'direct', 'single', 'parallel', 'discussion', 'plan', 'product']

// Prepare the transition off-tree. Invalid input must leave the original
// worker able to retry. Keep its session, task identity and permission ceiling.
export function routeWorker(tree: Tree, goal: Goal, task: GoalTask, args: WorkerInput) {
  if (task.routing !== 'pending' || !task.capabilities || !workerRoutes.includes(args.action))
    throw new Error('Invalid worker route')
  const action = args.action
  const discovery = action === 'discussion' || action === 'plan' || action === 'product' ? action : undefined
  const kind = action === 'research' || action === 'assessment' ? 'research' :
    action === 'diagnosis' || action === 'test' || action === 'review' ? action : 'development'
  const constraints = args.constraints ?? []
  const limits = list([...goal.constraints, ...constraints.filter(s => !discovery || goal.original.includes(s)),
    ...(kind === 'research' ? ['全程只读'] : [])])
  const criteria = discovery ? goal.criteria : list(args.criteria ?? goal.criteria)
  if (!criteria.length) throw new Error('Acceptance criteria required')
  const selected: Goal = { ...goal, taskType: kind, constraints: limits, criteria }
  const spec: Intake = { title: goal.title, prompt: task.prompt, taskType: kind, criteria,
    requiredCapabilities: args.requiredCapabilities, acceptanceLevel: args.acceptanceLevel ?? 'auto',
    analysis: action === 'single' || action === 'parallel' ? action : 'direct',
    assessment: action === 'assessment', ...(discovery ? { discovery } : {}) }
  const [next] = configure({ ...tree.data, tasks: [] }, selected, spec, task.capabilities)
  if (!next) throw new Error('Missing worker workflow')
  const missing = [...(selected.analysis?.requiredCapabilities ?? []), ...(next.requiredCapabilities ?? [])]
    .find(name => (name !== 'remoteInventory' && name !== 'isolatedShell') || !task.capabilities?.[name])
  if (missing) throw new Error('Missing execution capability: ' + missing)
  Object.assign(goal, selected)
  Object.assign(task, next, { id: task.id, createdAt: task.createdAt, status: task.status })
  delete task.exploring
  delete task.intakeCorrection
  task.routing = 'selected'
  delete goal.taskOnly
  useTaskChecks(goal, [task])
  record(goal, 'worker-route', action)
}

// Old stores created a worker per revision. Bind the goal to the latest
// primary worker without relabelling earlier transcripts.
export function goalSessionId(data: Workspace, goal: Goal) {
  if (goal.sessionId) return goal.sessionId
  const workers = data.tasks.filter(t => t.goalId === goal.id && t.role === 'worker')
  const primary = goal.primaryTaskId
    ? workers.find(t => t.id === goal.primaryTaskId)
    : workers.find(t => t.revision === goal.revision && !t.retriedBy)
  return primary?.sessionId ?? workers.find(t => t.id === primary?.continueFrom)?.sessionId
}

export function requireStandard(goal: Goal, task: Task) {
  task.requiredMode = 'standard'
  task.status = 'parked'
  requestDecision(goal, task, { action: 'upgrade', question: '本次工程交付需要 Standard，拒绝将阻塞本单，请缩小范围后重新派单。' })
}

export function requestDecision(goal: Goal, task: Task, args: DecisionRequest) {
  const kind = args.action
  const question = required(args.question)
  if (kind === 'permission' && (task.permissionMode !== 'ask' || task.shellApproved !== undefined ||
      args.capability !== 'isolatedShell' || workerPolicy(goal, task).noEscalation))
    throw new Error('Task shell authorization unavailable or already decided')
  if (kind === 'upgrade' && (task.mode !== 'lite' || goal.approvals.some(a => a.taskIds.includes(task.id) && a.kind === kind && a.status === 'rejected'))) {
    throw new Error('Upgrade unavailable or already declined')
  }
  const choices = list(args.choices)
  // Normalize transport line endings only. Preserve literals, option order and scope.
  const sameQuestion=(text:string)=>goal.teamId?text.replace(/\r\n/g,'\n')===question.replace(/\r\n/g,'\n'):text===question
  if(goal.teamId && kind==='question' && !args.interview) {
    const prior=goal.decisions?.findLast(d=>confirmedDecision(goal,d)&&
      sameQuestion(d.question)&&JSON.stringify(d.choices)===JSON.stringify(choices))
    if(prior) {
      task.answer={question,answer:prior.answer,actor:'user'}
      record(goal,'decision-reused',{task:task.id,version:prior.version})
      return
    }
  }
  const prior = !args.interview && kind === 'question' && goal.approvals.find(a => !a.interview && a.revision === goal.revision && a.status === 'pending' &&
    a.kind === kind && sameQuestion(a.question) && JSON.stringify(a.choices) === JSON.stringify(choices))
  const approval: Approval = prior || { id: randomUUID(), revision: goal.revision, kind, question, choices, taskIds: [],
    status: 'pending', at: Date.now(), authority: kind === 'conflict' || (kind === 'question' && goal.delegate && !goal.teamId) ? 'parent' : 'user' }
  if (args.interview) {
    approval.interview = args.interview
    approval.authority = 'user'
  }
  if (!prior) goal.approvals.push(approval)
  approval.taskIds.push(task.id)
  task.approvalId = approval.id
  task.park = 'approval'
  clearScopeWait(task)
  record(goal, kind, approval.id)
}

export function decide(tree: Tree, goal: Goal, args: Decision, actor: Actor) {
  const a = goal.approvals.find(item => item.id === args.approvalId)
  if (!a || a.status !== 'pending' || a.revision !== goal.revision) throw new Error('Stale approval')
  if (actor !== 'user' && (a.authority !== 'parent' || ['upgrade','permission'].includes(a.kind))) throw new Error('User approval required')
  if (args.action === 'delegate') {
    if (goal.teamId || a.interview || a.kind !== 'question' || actor !== 'user') throw new Error('Not delegatable')
    a.authority = 'parent'
    if (args.future) goal.delegate = true
    record(goal, 'delegated', a.id)
    return
  }
  const answer = required(args.answer)
  if (['upgrade','permission'].includes(a.kind) && !['approve', 'reject'].includes(answer)) throw new Error('Invalid upgrade decision')
  const jobs = a.taskIds.map(id => find(tree, id)).filter(t => unfinished(t) && t.approvalId === a.id)
  if (!jobs.length) throw new Error('No waiting tasks')
  for (const t of jobs) {
    if (a.interview) applyInterview(goal, t, a, answer)
    if (a.kind === 'permission') t.shellApproved = answer === 'approve'
    if (a.kind === 'upgrade' && answer === 'approve') t.mode = 'standard'
    if (a.kind === 'upgrade' && answer === 'reject' && t.requiredMode === 'standard') {
      t.status = 'failed'
      t.verdict = 'BLOCKED'
      t.error = 'Standard declined. Narrow the assignment before resubmitting.'
    }
    if (a.kind === 'conflict' && t.replan) (t.resolvedConflicts ??= []).push(t.replan)
    t.answer = { question: a.question, answer, actor }
    delete t.approvalId
    if (t.park === 'approval' && !LIVE.has(t.status)) delete t.park
  }
  if(goal.teamId&&a.kind==='question'&&!a.interview&&actor==='user') {
    const decisions=goal.decisions??=[]
    decisions.push({scope:goal.id,revision:goal.revision,version:decisions.length+1,source:'user',sourceId:a.id,
      at:Date.now(),kind:'question',question:a.question,choices:[...a.choices],answer})
  }
  Object.assign(a, { status: ['upgrade','permission'].includes(a.kind) && answer === 'reject' ? 'rejected' : 'answered', actor, answer, resolvedAt: Date.now() })
  record(goal, a.status, a.id)
}

export function dependency(tree: Tree, id: string) {
  let target = find(tree, id)
  const visited = new Set()
  while (target.retriedBy) {
    if (visited.has(target.id)) throw new Error('Cyclic retry chain')
    visited.add(target.id)
    target = find(tree, target.retriedBy)
  }
  return target
}
export function validateDependencies(tree: Tree, task: Task, ids: string[]) {
  const seen = new Set()
  function visit(id: string) {
    const next = dependency(tree, id)
    if (next.id === task.id) throw new Error('Cyclic task dependency')
    if (seen.has(next.id)) return
    seen.add(next.id)
    if (next.goalId !== task.goalId || next.revision !== task.revision) throw new Error('Invalid dependency')
    for (const other of next.dependencies ?? []) visit(other)
    if (next.afterCheckpoint) visit(next.afterCheckpoint)
  }
  for (const id of ids) visit(id)
}
// Compare explicit, named contracts only. Free-form descriptions remain available for review.
function interfaceConflict(tree: Tree, task: Task) {
  const signatures = (values?: string[]) => (values ?? []).map(s => s.replace(/\s+/g, '')).filter(s => /^[\w.]+\(/.test(s))
  const own = new Map(signatures(task.interfaces).map(s => [s.split('(')[0], s]))
  if (!own.size) return
  for (const peer of tree.data.tasks) {
    if (peer === task || !peer.goalId || peer.retriedBy || peer.replan || ['failed', 'cancelled'].includes(peer.status)) continue
    if (peer.goalId === task.goalId ? peer.revision !== task.revision : !unfinished(peer)) continue
    for (const sig of signatures(peer.interfaces)) {
      const proposed = own.get(sig.split('(')[0])
      if (proposed && proposed !== sig) return 'Coordinate ' + task.id + ' ' + proposed + ' with ' + peer.id + ' ' + sig
    }
  }
  return undefined
}

// Only host-captured delivery versions pin inputs. Worker prose is never a digest receipt.
export async function changedInput(tree: Tree, task: Task, beforeStart = false, phase:'use'|'write'|'commit'|'diagnose'='commit') {
  const previous=await changedDelivery(tree,task,phase)
  if(previous)return previous
  const versions: NonNullable<Task['outputVersion']>[]=[]
  for(const id of task.plannedDependencies??[]){
    const prior=dependency(tree,id),v=prior.outputVersion
    if(!v || (!beforeStart&&task.outputFile===v.file&&task.writeScopes.includes(v.file)))continue
    if(!prior.space){versions.push(v);continue}
    const files:[string,string][]=[]
    await projectFingerprint(taskCwd(tree,prior),prior.auditLog,[v.file],files)
    if(new Map(files).get(v.file)!==v.digest)return 'Changed prerequisite output: '+v.file
  }
  if (task.inputs?.length && inputState(tree.data, task, versions) !== 'ready') return 'Stale upstream revision'
  if (!versions.length) return
  const files: [string, string][] = []
  await projectFingerprint(tree.cwd, task.auditLog, versions.map(v => v.file), files)
  const actual = new Map(files)
  const stale = versions.find(v => actual.get(v.file) !== v.digest)
  return stale ? 'Changed prerequisite output: ' + stale.file : undefined
}

function unmetDependencies(tree: Tree, task: Task) {
  return (task.dependencies ?? []).map(id => dependency(tree, id))
    .filter(target => target.status !== 'completed').map(target => target.id)
}
function blockedBy(tree: Tree, task: Task, cwdPeers: Task[] = [], addition?:string) {
  const blocked = unmetDependencies(tree, task)
  blocked.push(...fileLocks(tree).scopeBlockers(task, [...tree.data.tasks, ...cwdPeers], addition))
  task.waitCause = unmetDependencies(tree,task).length ? 'dependency' : blocked.length ? 'file' : undefined
  return [...new Set(blocked)]
}
function reserveAcceptance(tree: Tree, task: GoalTask, cwdPeers: Task[]) {
  task.blockers = blockedBy(tree, task, cwdPeers)
  if(tree.data.goals?.find(g=>g.id===task.goalId)?.isolated){
    const earlier=tree.data.tasks.slice(0,tree.data.tasks.indexOf(task)).find(p=>p.role==='acceptance'&&unfinished(p)&&!p.paused&&!p.approvalId)
    task.blockers=earlier?[earlier.id]:[]
    if(earlier)task.waitCause='resource'
  }
  task.granted = !task.blockers.length
  task.phase = task.granted ? 'acceptance' : 'resources'
  task.status = task.granted ? 'queued' : 'parked'
}

export async function grant(tree: Tree, task: Task, cwdPeers: Task[] = [], addition?:string) {
  const deps = unmetDependencies(tree, task)
  task.blockers = blockedBy(tree, task, cwdPeers,addition)
  if (task.routing === 'native') {
    // No plan or validation baseline. A conflicting operation never starts.
    task.granted = !task.blockers.length
    return task.granted
  }
  if (tree.budget && task.writeScopes.length && !task.granted && !addition) {
    const writers = [...tree.data.tasks,...cwdPeers].filter(t => t !== task && t.granted && unfinished(t) && t.writeScopes.length)
    if (writers.length >= tree.budget.limits.writers) {
      task.waitCause ??= 'resource'
      task.blockers.push(...writers.map(t=>t.id))
    }
  }
  if (task.blockers.length) {
    // Only a task whose explicit dependencies are already satisfied may hold a
    // writer barrier, preventing any dependency-vs-barrier cycle.
    if (deps.length || task.role === 'acceptance' || task.paused || task.approvalId || task.replan) {
      clearScopeWait(task)
    } else if (!Number.isFinite(task.waitingSince)) {
      markScopeWait(task)
    }
    return false
  }
  clearScopeWait(task)
  const files: [string, string][] = []
  const fingerprint = await projectFingerprint(taskCwd(tree,task), task.auditLog, task.writeScopes, files)
  task.baseline = { capturedAt: Date.now(), fingerprint, files }
  if (task.outputFile && task.outputBefore === undefined && task.writeScopes.includes(task.outputFile))
    task.outputBefore = files.find(([path]) => path === task.outputFile)?.[1] ?? null
  task.granted = true
  task.phase = 'implementation'
  return true
}

export async function registerPlan(tree: Tree, task: Task, args: Plan, scopes: (paths: string[]) => string[], cwdPeers: Task[] = [], create?:string) {
  if (task.role === 'acceptance') throw new Error('Acceptance is read-only')
  if (args.writeScopes?.length && workerPolicy(lookup(tree, task.goalId), task).readOnly) throw new Error('Read-only assignment')
  const extending=create && task.granted && task.writeScopes.length ? create : undefined
  const prior=extending?{...task}:undefined
  const plan = required(args.plan)
  const dependencies = list([...(task.plannedDependencies ?? []), ...(args.dependencies ?? task.dependencies ?? [])])
  validateDependencies(tree, task, dependencies)
  const pools = resourcePools(args.resourcePools ?? task.resourcePools)
  if (args.resourcePools && pools?.some(pool => [pool.name, ...pool.candidates].some(id => /^file(?:-sha256)?:/i.test(id))))
    throw Error('Use writeScopes for file paths. The runtime manages their locks automatically.')
  const businessGoal=lookup(tree,task.goalId)
  const auto:string[]=[]
  if(!create&&businessGoal.deliveryPolicy?.version===2&&task.mode==='standard'&&task.space&&task.role==='worker'&&
     !task.approvalId&&!task.parentReadOnly&&task.revision===businessGoal.revision&&args.writeScopes?.length){
    for(const c of businessGoal.business?.items??[]){
      if(!c.self||c.carried||c.author!==task.id||c.task!==task.id)continue
      const file='acceptance-'+businessGoal.id+'-r'+task.revision+'-'+c.id+'.case.mjs'
      if(file!==c.file||bytes(tree.cwd,file)||git(tree.cwd,'ls-files','--cached','--',file)||
        git(tree.cwd,'diff','--cached','--name-only','--',file)||(!task.writeScopes.includes(file)&&bytes(task.space.cwd,file)))
        throw Error('Protected owner example collision')
      auto.push(file)
    }
  }
  const writeScopes = scopes([...new Set([...task.writeScopes,...(args.writeScopes??[]),...auto])])
  if(businessGoal.deliveryPolicy?.version===2&&writeScopes.some(p=>['pstack.verify.json',...businessGoal.verification?.rules.map(r=>r.file)??[]].some(f=>f===p||f.startsWith(p+'/'))))
    throw Error('Protected verification map or test')
  if(task.contractTask&&writeScopes.some(p=>task.contractTask!.kind!=='author'||p!==task.contractTask!.file))
    throw Error('Test writer restricted to assigned check')
  if(businessGoal.business&&requirements(tree,businessGoal).some(c=>c.author!==task.id&&c.file&&
    writeScopes.some(p=>p===c.file||c.file!.startsWith(p+'/'))))throw Error('Protected business test')
  if(task.businessReview){
    const owner=tree.data.tasks.find(t=>t.id===task.repairOf&&t.revision===task.revision&&t.goalId===task.goalId)
    if(!owner||writeScopes.some(p=>!owner.writeScopes.some(s=>p===s||p.startsWith(s+'/'))||
      requirements(tree,lookup(tree,task.goalId)).some(c=>c.file===p||c.file?.startsWith(p+'/'))))
      throw Error('Outside original repair scope or protected check')
  }
  if([...task.carried??[],...businessGoal.reusedDeliveries??[]].some(c=>c.files.some(p=>writeScopes.some(s=>s===p||p.startsWith(s+'/')||s.startsWith(p+'/')))))
    throw Error('Prior delivery is read-only')
  if (task.inputs?.some(i => writeScopes.some(s => i.file === s || i.file.startsWith(s + '/')))) throw new Error('Upstream reference is read-only')
  const readFiles = scopes([ ...(task.readFiles ?? []), ...(args.readFiles ?? []) ])
  if (task.delivery === 'hold' && task.outputFile) {
    if (writeScopes.some(path => path !== task.outputFile&&!auto.includes(path)))
      throw new Error('Reserve only the current stage file: ' + task.outputFile)
    const peers = tree.data.tasks.filter(t => t.goalId === task.goalId && t !== task && t.delivery === 'hold' && t.outputFile)
    if (peers.some(t => readFiles.includes(t.outputFile!)))
      throw new Error('Do not reserve a sibling stage file for future reads. Register only ' + task.outputFile)
  }
  const interfaces = list(args.interfaces ?? task.interfaces)
  Object.assign(task, { plan, writeScopes, readFiles, dependencies, interfaces, resourcePools: pools, granted: false })
  clearScopeWait(task)
  task.checks = []
  record(lookup(tree, task.goalId), 'plan', { taskId: task.id, writeScopes, readFiles, dependencies, interfaces })
  delete task.replan
  const conflict = interfaceConflict(tree, task)
  if (conflict && !task.resolvedConflicts?.includes(conflict)) {
    task.replan = conflict
    requestDecision(lookup(tree, task.goalId), task, { action: 'conflict', question: conflict })
    return
  }
  if (!await grant(tree, task, cwdPeers,extending)) {
    if(prior){
      Object.assign(task,prior)
      clearScopeWait(task)
      delete task.waitCause
      throw Error('[PSTACK_CREATE_CONFLICT] Release held paths before waiting for another destination.')
    }
    task.park = 'resources'
  }else if(prior?.baseline && task.baseline){
    const added=task.baseline.files.filter(([file])=>file===create)
    task.baseline={...prior.baseline,files:[...prior.baseline.files,...added]}
  }
}

// A restart can occur between recording the analyst report and scheduling.
// Validate the persisted plan again and publish all task IDs in one transition.
function expandAnalysis(tree: Tree, goal: Goal, analyst: GoalTask, available: Capabilities | undefined) {
  if (!goal.analysis || !analyst.handoff || analyst.report?.verdict !== 'PASS' || analyst.verdict !== 'INDIVIDUALLY_VERIFIED')
    throw new Error('Missing verified analysis handoff')
  if (analyst.requirements && !goal.approvals.some(a => a.id === analyst.requirements?.approved &&
      a.status === 'answered' && a.revision === goal.revision && a.interview?.proposal && a.authority === 'user'))
    throw new Error('Missing implementation approval')
  const { requiredCapabilities, mode } = goal.analysis
  const missing = requiredCapabilities.find(name => !available || !Object.hasOwn(available, name) || !Reflect.get(available, name))
  if (missing) throw new Error('Missing execution capability: ' + missing)
  const specs = parseHandoff(analyst.handoff, mode)
  const data: Workspace = { ...tree.data, tasks: [] }
  const ids = new Map<string, string>()
  for (const spec of specs) {
    const worker = newTask(data, goal, { title: spec.title, prompt: spec.prompt,
      criteria: goal.deliverable === 'clickable-prototype' ? goal.criteria : spec.criteria, requiredCapabilities }, 'worker', available)
    if (mode === 'parallel') worker.parallelId = spec.id
    ids.set(spec.id, worker.id)
    if (spec.dependencies.length) {
      worker.dependencies = worker.plannedDependencies = spec.dependencies.map(id => required(ids.get(id)))
      worker.blockers = [...worker.dependencies]
      worker.status = 'parked'
    }
  }
  tree.data.tasks.push(...data.tasks)
  tree.data.nextId = data.nextId
  goal.primaryTaskId = required(data.tasks[0]?.id)
  if (mode === 'parallel') goal.parallel = true
  analyst.expanded = true
  record(goal, 'analysis-complete', { analyst: analyst.id, workers: [...ids.values()] })
  stage(goal, 'developing')
}

export function addTestJobs(data:Workspace,goal:Goal,available:Capabilities,standard:boolean){
  const jobs:GoalTask[]=[]
  for(const item of goal.business?.items??[]){
    if(!item.generated||item.carried)continue
    const file='acceptance-'+goal.id+'-r'+goal.revision+'-'+item.id+'.case.mjs'
    if(data.tasks.some(t=>t.outputFile===file))throw Error('Reserved test file collision')
    item.file=file
    const author=newTask(data,goal,{title:'编写验收测试 '+item.id,taskType:'development',criteria:[item.criterion],
      prompt:'根据公开需求编写独立可执行验收测试。'},'worker',available)
    const reviewer=newTask(data,goal,{title:'独立审核验收测试 '+item.id,taskType:'development',criteria:[item.criterion],
      prompt:'只读审核测试与公开需求是否一致，不允许放宽标准。'},'worker',available)
    item.author=author.id
    item.reviewer=reviewer.id
    author.contractTask={kind:'author',file,criterion:item.id}
    reviewer.contractTask={kind:'reviewer',file,criterion:item.id}
    author.outputFile=file
    for(const t of [author,reviewer]){
      t.freshSession=true
      const id='qa-'+t.id
      if(data.team?.members.some(m=>m.id===id))throw Error('Reserved test member collision')
      enroll(data,t,id)
      jobs.push(t)
    }
    reviewer.parentReadOnly=true
    reviewer.status='parked'
    reviewer.dependencies=reviewer.plannedDependencies=[author.id]
    if(standard)requireStandard(goal,author)
  }
  return jobs
}

function businessRepair(tree:Tree,goal:Goal,review:GoalTask,group:GoalTask[],available:Capabilities|undefined,limit:number){
  const contract=goal.business!,proof=review.businessProof!
  const stop=(reason:string)=>{
    contract.status='blocked'
    contract.reason=reason
    record(goal,'business-stop',{review:review.id,reason})
    stage(goal,'failed')
  }
  try { validateBusiness(tree,goal,review) }
  catch(error){return stop(errorMessage(error))}
  if(goal.repairs>=(contract.delivery?.repairs??2))return stop('Repair budget exhausted')
  if(review.stopReason||limit&&(review.priorRounds??0)+(review.stageUsage?.rounds??0)>=limit)
    return stop('Review budget exhausted')
  if(goal.approvals.some(a=>a.revision===goal.revision&&a.status==='rejected'))return stop('Approval rejected')
  const failures=proof.checks.filter(c=>!c.passed)
  if(!failures.length||failures.some(c=>c.exit!==1))return stop('No actionable test failure')
  const signature=JSON.stringify([goal.id,goal.revision,proof.policy,proof.candidate,failures.map(c=>c.key)])
  if(tree.data.tasks.some(t=>t.goalId===goal.id&&t.repairSignature===signature))return stop('Repeated regression on unchanged candidate')
  let routes
  try { routes=routeFailures(tree,goal,review,group) } catch { routes=undefined }
  if(!routes?.size){
    contract.analysis={review:review.id,keys:failures.map(f=>f.key),request:'请分析失败项与实际变更的对应关系并确认责任范围。'}
    return stop('Analysis required: ambiguous or missing change ownership')
  }
  for(const owner of routes.keys())if(!owner.memberId||owner.parentReadOnly||workerPolicy(goal,owner).readOnly||
    owner.requiredCapabilities?.some(k=>!available||!Reflect.get(available,k)))return stop('No eligible repair owner')
  const rows=contract.items
  const queued:string[]=[]
  for(const [owner,failures] of routes){
    const fix=newTask(tree.data,goal,{title:'业务回归修复 '+owner.title,taskType:'development',
      criteria:rows.map(c=>c.criterion),requiredCapabilities:owner.requiredCapabilities,
      prompt:JSON.stringify({original:owner.prompt,review:review.id,failures,allowed:owner.writeScopes,
        rule:'Repair the implementation only. Reproduce with the pinned tests. Never change checks or infer product decisions. Ask Human when ambiguous.'})},'repair',available)
    fix.repairOf=owner.id
    fix.businessReview=review.id
    fix.repairSignature=signature
    fix.priority=owner.priority??0
    fix.inputs=structuredClone(owner.inputs??[])
    enroll(tree.data,fix,owner.memberId!)
    if(owner.requiredMode==='standard'||owner.mode==='standard')requireStandard(goal,fix)
    queued.push(fix.id)
  }
  review.retriedBy=queued[0]!
  goal.repairs++
  contract.status='pending'
  delete contract.reason
  delete contract.analysis
  record(goal,'business-repair',{review:review.id,tasks:queued,keys:failures.map(c=>c.key)})
  stage(goal,'repair')
}

export async function advanceGoals(tree: Tree, cwdPeers: Task[] = [], detect: () => Capabilities | undefined = () => undefined, roundLimit = 0) {
  const pending = []
  // One disk snapshot for all previously verified outputs, including roots.
  const verified = (tree.data.goals ?? []).filter(g => g.teamId && g.status === 'verified')
  const paths = verified.flatMap(g => current(tree, g).flatMap(t => t.outputVersion?.file ?? []))
  const manifest: [string,string][] = []
  if (paths.length) await projectFingerprint(tree.cwd, undefined, [...new Set(paths)], manifest)
  const disk = new Map(manifest)
  for (const goal of verified) {
    const stale = current(tree, goal).find(t => t.outputVersion && disk.get(t.outputVersion.file) !== t.outputVersion.digest)
    if (!stale) continue
    delete goal.productVerdict
    stale.status = 'failed'
    stale.error = 'Verified output changed on disk'
    record(goal, 'output-invalidated', stale.id)
    stage(goal, 'failed')
  }
  for (const goal of tree.data.goals ?? []) {
    if (goal.status === 'verified' && goal.teamId) {
      const invalid = current(tree, goal).find(t => t.inputs?.length && inputState(tree.data, t) !== 'ready')
      if (invalid) {
        delete goal.productVerdict
        invalid.status = 'failed'
        invalid.error = 'Verified upstream invalidated'
        record(goal, 'upstream-invalidated', invalid.id)
        stage(goal, 'failed')
        continue
      }
    }
    if (goalDelivered(goal.status) || goal.status === 'cancelled') continue
    const group = current(tree, goal)
    if (goal.repairBlock && group.at(-1)?.id !== goal.repairBlock.review) delete goal.repairBlock
    for (const approval of goal.approvals) {
      if (approval.status === 'pending' && !group.some(t => unfinished(t) && t.approvalId === approval.id)) approval.status = 'expired'
    }
    for (const t of group) {
      if (!t.afterCheckpoint || t.paused || !unfinished(t)) continue
      const owner = dependency(tree, t.afterCheckpoint)
      if (owner.paused && owner.checkpoint) delete t.afterCheckpoint
      else if (!unfinished(owner)) {
        t.status = 'failed'
        t.error = 'Missing prerequisite checkpoint: ' + owner.id
        delete t.afterCheckpoint
      }
    }
    // Ordered resumes may already have an idle session. Keep it parked until success.
    // A failed branch must settle too, or terminal notification never runs.
    // Retry resolves through dependency(), restoring only descendants parked at this barrier.
    for (const t of group) {
      if (!t.plannedDependencies || t.paused || (t.status !== 'parked' && !t.dependencyFailure)) continue
      const blocked = t.plannedDependencies.map(id => dependency(tree, id))
        .filter(d => d.status === 'failed' || d.status === 'cancelled' ||
          (t.parallelId && d.status === 'completed' && d.report?.verdict !== 'PASS'))
      if (blocked.length) {
        t.status = 'failed'
        t.dependencyFailure = true
        t.error = 'Unavailable prerequisite: ' + blocked.map(d => d.id).join(', ')
      } else if (t.dependencyFailure) {
        t.status = 'parked'
        delete t.dependencyFailure
        delete t.error
      }
    }
    // A cancelled prerequisite can never satisfy a dependency. An unfinished
    // dependent that waits on it would otherwise stay parked in a developing
    // goal forever: cancelled tasks are intentionally excluded from the failed
    // deliverable block below so independent siblings still progress. Fail the
    // dependent instead of granting it, and let the goal reach a terminal
    // failure state rather than falsely dispatching it.
    const cancelled = new Set(group.filter(t => t.status === 'cancelled').map(t => t.id))
    if (cancelled.size) {
      for (const t of group) {
        if (!unfinished(t)) continue
        const missing = (t.dependencies ?? []).map(id => dependency(tree, id).id).filter(id => cancelled.has(id))
        if (missing.length) {
          t.status = 'failed'
          t.verdict = 'BLOCKED'
          t.error = 'Dependency cancelled: ' + missing.join(', ')
          delete t.granted
          delete t.park
          clearScopeWait(t)
        }
      }
    }
    for (const t of group) {
      if (t.approvalId || t.paused || t.afterCheckpoint || waitingForPost(goal, group, t)) continue
      if (t.role === 'acceptance' && ['queued','parked'].includes(t.status)) {
        delete t.park
        reserveAcceptance(tree, t, cwdPeers)
      } else if (t.status === 'parked') pending.push(t)
    }
    // A failed deliverable still blocks the goal. An intentionally cancelled
    // task is excluded from delivery instead of blocking its siblings.
    if (goal.approvals.some(a => a.status === 'pending' && a.revision === goal.revision)) {
      stage(goal, 'approval')
      continue
    }
    // A disjoint write can invalidate the global review fingerprint. Never
    // re-use that review, or silently retry denials or substantive findings.
    const review = group.at(-1)
    if(goal.business&&goal.status==='failed'&&goal.business.status==='blocked'&&!group.some(unfinished))continue
    if(goal.business&&review?.role==='acceptance'&&['failed','completed'].includes(review.status)&&!review.integrated&&
        goal.status!=='failed'&&!group.some(t=>t!==review&&t.status!=='completed')){
      if(review.businessProof?.status==='failed'){
        businessRepair(tree,goal,review,group,detect(),roundLimit)
        continue
      }
      if(review.status==='failed'||review.businessProof?.status!=='passed'){
        goal.business.status='blocked'
        goal.business.reason=review.businessProof?.reason??(review.businessProof?'Independent review failed':'Missing business evidence')
        stage(goal,'failed')
        continue
      }
    }
    if (!goal.business && goal.teamId && review?.role === 'acceptance' && review.status === 'failed' &&
        !review.retryOf && !review.stopReason && review.baseline && goal.status !== 'failed' &&
        !goal.approvals.some(a => a.status === 'rejected' && a.taskIds.includes(review.id)) &&
        (review.report?.verdict === 'BLOCKED' || review.error === 'Source changed during acceptance') &&
        (!roundLimit || (review.priorRounds ?? 0) + (review.stageUsage?.rounds ?? 0) < roundLimit)) {
      const files: [string,string][] = []
      const hash = await projectFingerprint(tree.cwd, review.auditLog, undefined, files)
      const before = new Map(review.baseline.files), after = new Map(files)
      const changed = [...new Set([...before.keys(), ...after.keys()])].filter(p => before.get(p) !== after.get(p))
      if (hash !== review.baseline.fingerprint && changed.length && changed.every(p =>
        !review.readFiles?.some(path => path === p || p.startsWith(path + '/')) &&
        tree.data.tasks.some(t => t.memberId && t.goalId !== goal.id &&
          t.activity?.some(a => a.file === p && a.end >= review.baseline!.capturedAt)))) {
        const retry = newTask(tree.data, goal, { title: review.title, prompt: review.prompt,
          criteria: review.criteria, taskType: review.taskType }, 'acceptance', detect())
        review.retriedBy = retry.id
        retry.retryOf = review.id
        retry.readFiles = review.readFiles
        retry.acceptanceLevel = review.acceptanceLevel
        retry.reportsOnly = review.reportsOnly
        retry.priorRounds = (review.priorRounds ?? 0) + (review.stageUsage?.rounds ?? 0)
        if (review.inputs) retry.inputs = structuredClone(review.inputs)
        reserveAcceptance(tree, retry, cwdPeers)
        record(goal, 'fresh-acceptance', retry.id)
        stage(goal, 'acceptance')
        continue
      }
    }
    if (group.some(t => t.status === 'failed')) {
      if(goal.business&&goal.business.status==='pending'){
        goal.business.status='blocked'
        goal.business.reason=group.some(t=>t.businessReview&&t.status==='failed')?'Repair failed':'Incomplete delivery'
      }
      stage(goal, 'failed'); continue
    }
    if (group.some(unfinished)) {
      stage(goal, group.some(t => t.role === 'acceptance' && unfinished(t)) ? 'acceptance' : 'developing')
      continue
    }
    const last = group.at(-1)
    if (!last) continue
    if(goal.business){
      try {lockTests(goal,group)}
      catch(error){
        goal.business.status='blocked'
        goal.business.reason=errorMessage(error)
        stage(goal,'failed')
        continue
      }
    }
    // Older L0 sessions persisted their answer in a PASS report. Neither
    // representation supplies verification evidence for another task.
    if (!goal.parallel && group.length === 1 && last.role === 'worker' && last.mode === 'lite' &&
        last.routing === 'answered' && last.status === 'completed' &&
        (last.report?.verdict === 'PASS' || (!last.report && last.verdict === 'ANSWERED' && last.result?.trim()))) {
      goal.acceptanceLevel = 'L0'
      stage(goal, 'answered')
      continue
    }
    if (last.role === 'analyst' && !last.assessment && last.status === 'completed') {
      if (discussing(last)) {
        if (last.requirements && needsConfirmation(last.requirements)) {
          last.status = 'failed'
          last.error = 'Missing user confirmation for requested delivery'
          stage(goal, 'failed')
          continue
        }
        if (last.report?.verdict !== 'PASS' || last.handoff) throw new Error('Invalid advisory delivery')
        goal.productVerdict = 'PASS'
        stage(goal, 'verified')
        continue
      }
      try {
        expandAnalysis(tree, goal, last, detect())
      } catch (error) {
        last.status = 'failed'
        last.error = errorMessage(error)
        stage(goal, 'failed')
      }
      continue
    }
    if (last.role === 'acceptance') {
      if ((last.inputs?.length||last.carried?.length) && await changedInput(tree, last)) {
        stage(goal, 'failed')
        continue
      }
      if(goal.business&&!last.space){last.status='failed';last.error='Missing isolated review';stage(goal,'failed');continue}
      if (last.verdict === 'VERIFIED' && last.space && !last.integrated) {
        try {
          if(group.some(t=>t.role!=='acceptance' && t.status==='completed' && t.report?.verdict!=='PASS'))throw new Error('Incomplete local delivery')
          if(!last.baseline || await projectFingerprint(taskCwd(tree,last),last.auditLog)!==last.baseline.fingerprint)
            throw new Error('Integration evidence changed')
          const approved=group.filter(t=>t.role!=='acceptance'&&t.status==='completed').flatMap(t=>t.writeScopes)
          if(gitProvider.diff(last.space).some(p=>!approved.some(s=>s===p||p.startsWith(s+'/'))))throw new Error('Unapproved integration path')
          if(goal.business)assertBusiness(tree,goal,last)
          const publishedAt=Date.now()
          const paths=integrate(tree,last,publishedAt)
          if(goal.business){goal.business.status='passed';goal.business.publishedAt=publishedAt;delete goal.business.reason;goal.releasedBusiness=structuredClone(goal.business)}
          const files:[string,string][]=[]
          if(paths.length)await projectFingerprint(tree.cwd,undefined,paths,files)
          for(const source of group)if(source.outputVersion&&paths.includes(source.outputVersion.file)){
            const digest=new Map(files).get(source.outputVersion.file)
            if(!digest)throw new Error('Missing integrated version')
            source.outputVersion={...source.outputVersion,digest,at:Date.now()}
          }
          record(goal,'integrated',paths)
          if(goal.business)record(goal,'publication',{revision:goal.revision,attempt:last.id,
            candidate:last.businessProof?.candidate,base:last.businessBase,at:publishedAt,
            checks:last.businessProof?.checks.map(c=>[c.key,c.hash,c.outputHash]),paths})
        }catch(error){
          last.status='failed'
          last.error=errorMessage(error)
          if(goal.business){goal.business.status='blocked';goal.business.reason=last.error}
          record(goal,'integration-blocked',last.error)
          stage(goal,'failed')
          continue
        }
      }
      if (last.verdict === 'VERIFIED') {
        const reports = group.filter(t => reportOnly(t) && t.status === 'completed')
        goal.productVerdict = reports.some(t => t.verdict === 'PARTIAL') ? 'PARTIAL'
          : reports.some(t => t.verdict === 'ISSUES') ? 'ISSUES' : 'PASS'
        stage(goal, 'verified')
        continue
      }
      if (roundLimit && (last.priorRounds ?? 0) + (last.stageUsage?.rounds ?? 0) >= roundLimit) {
        record(goal, 'acceptance-limit', roundLimit)
        stage(goal, 'failed')
        continue
      }
      const owner = group.find(t => t.id === last.report?.taskId && t.role !== 'acceptance')
      if (last.report?.verdict !== 'ISSUES' || !owner || goal.repairs >= 2) { stage(goal, 'failed'); continue }
      const decision = repairDecision(goal, group, last, owner)
      if ('block' in decision) {
        if (goal.repairBlock?.review !== last.id) record(goal, 'repair-blocked', decision.block)
        goal.repairBlock = decision.block
        reviewPost(goal, last, owner)
        stage(goal, 'failed')
        continue
      }
      const available = detect()
      const missing = owner.requiredCapabilities?.find(name => !available || !Object.hasOwn(available, name) || !Reflect.get(available, name))
      if (missing) {
        if (goal.status !== 'failed') record(goal, 'missing-capability', missing)
        stage(goal, 'failed')
        continue
      }
      reviewPost(goal, last, owner)
      goal.repairs++
      const fix = newTask(tree.data, goal, { title: '修复 ' + owner.title,
        prompt: JSON.stringify({ original: owner.prompt, defect: last.report.evidence }), criteria: owner.criteria, taskType: owner.taskType, requiredCapabilities: owner.requiredCapabilities }, 'repair', available)
      if (owner.inputs) fix.inputs = structuredClone(owner.inputs)
      if (owner.memberId) enroll(tree.data, fix, owner.memberId)
      if (owner.requiredMode === 'standard') requireStandard(goal, fix)
      if (owner.parentReadOnly) fix.parentReadOnly = true
      fix.repairOf = decision.target ?? owner.id
      if (decision.signature) fix.repairSignature = decision.signature
      if (!owner.memberId && last.sessionId === goal.sessionId && last.sessionId) fix.continueFrom = last.id
      stage(goal, 'repair')
      continue
    }
    // Acceptance covers only the non-cancelled completed deliverables. With no
    // completed deliverable (every worker was cancelled) there is nothing to
    // verify, so the goal is cancelled rather than opening an empty acceptance.
    const deliverables = group.filter(t => t.role !== 'acceptance' && t.status === 'completed')
    const first = deliverables[0], latest = deliverables.at(-1)
    if (!first || !latest) { stage(goal, 'cancelled'); continue }
    // An unresolved read-only repair cannot change the artifact rejected by
    // the reviewer. Preserve its findings instead of replaying the same review.
    if (latest.role === 'repair' && reportOnly(latest) && latest.report?.verdict === 'ISSUES' &&
        workerPolicy(goal, latest).readOnly) {
      const rejected = group.findLast(t => t.role === 'acceptance' && t.report?.verdict === 'ISSUES')
      const fingerprint = latest.checks?.at(-1)?.fingerprint
      if (fingerprint && rejected?.checks?.at(-1)?.fingerprint === fingerprint) {
        goal.productVerdict = 'ISSUES'
        if (goal.status !== 'failed') record(goal, 'unresolved-read-only-repair', latest.id)
        stage(goal, 'failed')
        continue
      }
    }
    // Existing saved workflows retain their original model review.
    if(goal.business&&group.length===1&&first.dataProof&&!acceptanceFloor(goal,group)&&first.status==='completed'&&first.verdict==='VERIFIED'&&
      !goal.approvals.some(a=>a.status!=='answered'||a.kind!=='upgrade')){
      const proof=first.dataProof
      const gate=()=>!!first.space&&dataRequest(tree,goal,first)?.hash===proof.hash&&!!proof.output&&
        proof.root===baseVersion(tree.cwd)&&first.checks?.findLast(c=>c.suite==='node')?.id===proof.check&&
        projectFingerprintSync(first.space.cwd,first.auditLog??'',first.writeScopes)===proof.version
      if(gate()){
        const at=Date.now()
        try{integrate(tree,first,at,gate)}
        catch(error){goal.business.reason=errorMessage(error);goal.business.status='blocked';stage(goal,'failed');continue}
        goal.acceptanceLevel='L1'
        goal.business.status='passed'
        goal.business.publishedAt=at
        goal.releasedBusiness=structuredClone(goal.business)
        goal.productVerdict='PASS'
        record(goal,'data-verified',proof)
        stage(goal,'verified')
        continue
      }
    }
    if (goal.business) goal.acceptanceLevel = acceptanceFloor(goal,group)==='L3'?'L3':'L2'
    else if (goal.requestedLevel || goal.acceptanceLevel === 'L0') {
      goal.acceptanceLevel = selectLevel(goal, group)
      if (goal.acceptanceLevel === 'L1') {
        let proof
        delete goal.l1Failure
        try { proof = await lightweightProof(tree, goal, first) }
        catch (error) { goal.l1Failure = { reason: 'Inventory recheck failed', detail: errorMessage(error).slice(0, 240) } }
        if (proof) {
          goal.acceptanceProof = proof
          goal.productVerdict = 'PASS'
          record(goal, 'L1-checked', proof.checkId)
          stage(goal, 'verified')
          continue
        }
        goal.acceptanceLevel = 'L2'
        record(goal, 'L2-required', goal.l1Failure)
      }
    }
    const carried=deliverables.flatMap(t=>t.carried??[])
    let invalid
    for(const t of deliverables){
      invalid=goal.taskOnly ? await changedInput(tree,t) : await changedDelivery(tree,t)
      if(invalid)break
    }
    if(invalid){
      if(goal.status!=='failed')record(goal,'delivery-invalidated',invalid)
      stage(goal,'failed')
      continue
    }
    // Each worker has already passed its own evidence and closeout gates.
    // Keep dependency validation above, without dispatching a project reviewer.
    if (goal.taskOnly && !goal.business && !goal.teamId && !acceptanceFloor(goal, group) &&
        deliverables.every(t => t.role === 'worker' && !t.space && t.report?.verdict === 'PASS' &&
          (t.verdict === 'INDIVIDUALLY_VERIFIED' || t.verdict === 'VERIFIED'))) {
      delete goal.acceptanceLevel
      goal.productVerdict = 'PASS'
      record(goal, 'tasks-verified', deliverables.map(t => t.id))
      stage(goal, 'verified')
      continue
    }
    delete goal.taskOnly
    const reportsOnly = deliverables.every(reportOnly)
    const deliveryRows = deliverables.map(t => ({ id: t.id, title: t.title, taskType: t.taskType, verdict: t.report?.verdict,
          stages: t.report?.stages, coverage: t.report?.coverage, result: t.result, scopes: t.writeScopes, interfaces: t.interfaces, checks: t.checks }))
    const acceptance = newTask(tree.data, goal, { taskType: reportsOnly ? first.taskType : 'development', title: '整体验收 ' + goal.title,
      prompt: JSON.stringify(goal.revision > 1 || goal.parallel ? {
        currentAssignments: deliverables.map(t => ({ id: t.id, objective: t.continuation ? t.prompt + "\nContinuation: " + t.continuation : t.prompt, criteria: t.criteria })),
        deliveries: deliveryRows, verifiedPriorInputs: carried.length?carried:undefined,
      } : { original: goal.original, objective: goal.objective, deliveries: deliveryRows }) }, 'acceptance', detect())
    // A single line of work can change roles in place. Never pick one
    // parallel author's history as the context for a combined review.
    const independentReview = wantsIndependentReview(goal)
    if (!goal.teamId && !deliverables.some(t => t.requiredMode === 'standard') && !independentReview && !goal.analysis && goal.sessionId && deliverables.every(t => t.sessionId === goal.sessionId)) {
      acceptance.continueFrom = latest.id
    }
    if(carried.length)acceptance.carried=carried
    if (deliverables.some(t => t.inputs?.length)) acceptance.inputs = deliverables.flatMap(t => t.inputs ?? [])
    acceptance.priorRounds = group.filter(t => t.role === 'acceptance').reduce((n, t) => n + (t.stageUsage?.rounds ?? 0), 0)
    acceptance.acceptanceLevel = goal.acceptanceLevel
    acceptance.reportsOnly = reportsOnly
    acceptance.readFiles = list(deliverables.flatMap(t => [...t.writeScopes, ...(t.readFiles ?? [])]))
    reserveAcceptance(tree, acceptance, cwdPeers)
    stage(goal, 'acceptance')
  }
  // Reserve newly completed work for integration before queued writers can
  // overwrite it, including when the waiting goal precedes the owner in storage.
  // Grant parked tasks in strict FIFO wait order so older scope waiters advance
  // ahead of younger ones across goals.
  pending.sort((a, b) => (precedes(a, b) ? -1 : precedes(b, a) ? 1 : 0))
  for (const t of pending) {
    if (t.inputs?.length) {
      const state = inputState(tree.data, t)
      if (state === 'waiting') { t.waitCause = 'dependency'; continue }
      if (state === 'stale') {
        t.status = 'failed'
        t.error = 'Stale upstream revision'
        t.verdict = 'BLOCKED'
        continue
      }
      t.readFiles = list([...(t.readFiles ?? []), ...t.inputs.map(i => i.file)])
    }
    if (t.plannedDependencies?.length) {
      t.blockers = unmetDependencies(tree, t)
      if (t.blockers.length) { t.waitCause = 'dependency'; continue }
      t.plannedDependencies = t.plannedDependencies.map(id => dependency(tree, id).id)
      t.dependencies = list(t.dependencies?.map(id => dependency(tree, id).id))
      const versions = t.plannedDependencies.flatMap(id => dependency(tree, id).outputVersion ?? [])
      if (versions.length) t.readFiles = list([...(t.readFiles ?? []), ...versions.map(v => v.file)])
    }
    if(t.carried?.length||t.continuesTaskId){
      bindRechecks(tree,t)
      const stale=await changedDelivery(tree,t,'use')
      if(stale){
        t.status='failed'
        t.error=stale
        t.verdict='BLOCKED'
        record(lookup(tree,t.goalId),'delivery-blocked',{taskId:t.id,reason:stale})
        continue
      }
      if(t.carried?.length)t.readFiles=list([...t.readFiles??[],...t.carried.flatMap(c=>c.files)])
    }
    if (t.memberId && (!t.pool || t.pool.claimedAt) && !memberReady(tree.data, t)) continue
    if (t.plan && !t.replan && !await grant(tree, t, cwdPeers)) { t.phase = 'resources'; continue }
    if (!t.plan || t.replan) { t.phase = 'design'; t.blockers = [] }
    delete t.park
    t.status = 'queued'
  }
}

export { record, stage }
