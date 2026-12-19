import { missingCitations } from './workspace-evidence.mjs'
import { numbered } from './report-coverage.mjs'
import { inventory } from './worker-results.mjs'
import { randomUUID } from 'node:crypto'
import { projectFingerprint } from './project-checks.mjs'
import { LIVE, unfinished } from './workspace-lifecycle.mjs'
import { hasScopeBarrier, scopedConflict } from './workspace-scheduler.mjs'
import { find } from './workspace-batches.mjs'
import { resourcePools } from './workspace-resources.mjs'

const required = value => {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Expected nonempty text')
  return value.trim()
}
const list = (values = []) => [...new Set(values.map(required))]
const current = (tree, goal) => tree.data.tasks.filter(t => t.goalId === goal.id && t.revision === goal.revision && !t.retriedBy)
// BLOCKED describes missing evidence in a report. Only a live decision
// can put a goal into approval, including when reading pre-migration stores.
export function goalStatus(tree, goal) {
  if (goal.status === 'verified' || goal.status === 'cancelled') return goal.status
  if (goal.approvals?.some(a => a.status === 'pending' && a.revision === goal.revision)) return 'approval'
  // Project old stores too. Keep the workflow stage intact for resume.
  const group = current(tree, goal)
  const remaining = group.filter(unfinished)
  if (remaining.length && remaining.every(t => t.paused) && !group.some(t => t.status === 'failed')) return 'paused'
  if (goal.status === 'blocked' || goal.status === 'approval') {
    if (group.length && group.every(t => t.status === 'cancelled')) return 'cancelled'
    return group.some(unfinished) && !group.some(t => t.status === 'failed') ? 'developing' : 'failed'
  }
  return goal.status
}

const lookup = (tree, id) => {
  const goal = tree.data.goals?.find(item => item.id === id)
  if (!goal) throw new Error('Unknown goal')
  return goal
}
const record = (goal, event, detail) => {
  goal.updatedAt = Date.now()
  goal.history.push({ at: goal.updatedAt, event, detail })
}
function stage(goal, status) {
  if (goal.status !== status) {
    goal.status = status
    record(goal, status)
  }
}
export const taskTypes = ['development', 'test', 'review', 'research', 'diagnosis']
export function taskType(spec, fallback) {
  if (spec.taskType !== undefined) {
    if (!taskTypes.includes(spec.taskType)) throw new Error('Unknown taskType')
    return spec.taskType
  }
  if (fallback) return fallback
  const title = spec.title?.trim() ?? ''
  if (/^(测试|验证|验收|test\b|verify\b)/i.test(title)) return 'test'
  if (/^(审查|审计|review\b|audit\b)/i.test(title)) return 'review'
  if (/^(调研|研究|research\b)/i.test(title)) return 'research'
  if (/^(排查|诊断|diagnose\b|investigate\b)/i.test(title)) return 'diagnosis'
  return 'development'
}

// Only a read-only report may be complete while the product has issues.
export function reportOnly(task) {
  return task.role !== 'acceptance' && !task.writeScopes?.length &&
    ['test','review','research','diagnosis'].includes(task.taskType)
}

// Older coordinators inferred a shell prerequisite even for directory listings.
// Only relax that inference for read-only research. Explicit execution and
// verification requirements remain binding across revisions and retries.
export function capabilityPlan(goal, spec, role) {
  const required = [...(spec.requiredCapabilities ?? [])]
  const inferred = [...(spec.inferredCapabilities ?? [])]
  // Coordinator prose and generated criteria are not user requirements.
  const evidence = [goal.original, ...(goal.changes ?? [])].join('\n')
  if (role === 'worker' && taskType(spec, goal.taskType) === 'research' && workerPolicy(goal, spec).readOnly &&
      !spec.writeScopes?.length && !spec.mandatorySuites?.length) {
    const explicit = /(?:必须|务必|要求|实际|请|需要)?(?:使用|运行|执行|通过|用).{0,12}(?:isolatedShell|bash|shell|zsh|powershell|终端)|(?:必须|务必|要求|实际|请|需要)(?:运行|执行|使用).{0,16}(?:命令|脚本|测试)|\b(?:run|execute|use|via|using|requires?)\b.{0,24}\b(?:bash|shell|zsh|powershell|terminal|isolatedShell|commands?|tests?|scripts?)\b|\b(?:must|require[ds]?) (?:run|execute)\b/i
    const hard = spec.shellRequired || explicit.test(evidence) ||
      (required.includes('isolatedShell') && /isolatedShell|\b(?:bash|shell|zsh|powershell|terminal)\b|终端/i.test(evidence))
    if (!hard && !required.includes('isolatedShell') && !inferred.includes('isolatedShell')) return { requiredCapabilities: required }
    if (!hard) return { requiredCapabilities: required.filter(n => n !== 'isolatedShell'), inferredCapabilities: ['isolatedShell'] }
    if (!required.includes('isolatedShell')) required.push('isolatedShell')
    return { requiredCapabilities: required, shellRequired: true }
  }
  return { requiredCapabilities: required }
}

export function newTask(data, goal, spec, role, capabilities, plan = capabilityPlan(goal, spec, role)) {
  const task = { id: 'task-' + data.nextId++, goalId: goal.id, revision: goal.revision,
    coordinatorTaskId: goal.coordinatorTaskId, callId: goal.callId, role, mode: role === 'acceptance' ? 'standard' : 'lite',
    taskType: taskType(spec, goal.taskType), capabilities, ...plan,
    customCriteria: !!spec.criteria?.length, title: required(spec.title), prompt: required(spec.prompt), criteria: list(spec.criteria ?? goal.criteria),
    createdAt: Date.now(), shared: true, writeScopes: [], phase: role === 'acceptance' ? 'acceptance' : 'design', status: 'queued' }
  data.tasks.push(task)
  return task
}

// A requested level is a floor. Only single, explicitly constrained research
// can skip model review. Never infer read-only authority from a delivery.
export const acceptanceLevels = ['auto', 'L1', 'L2', 'L3']
function selectLevel(goal, tasks) {
  const text = [goal.original, goal.title, goal.objective, ...goal.constraints, ...goal.criteria, ...(goal.changes ?? []),
    ...tasks.flatMap(t => [t.title, t.prompt, ...t.criteria, ...t.writeScopes])].join('\n')
  const sensitive = /(?:^|\/)(?:auth|security|permissions|migrations|crypto)(?:[.\/]|$)/i
  if (goal.requestedLevel === 'L3' || goal.acceptanceLevel === 'L3' ||
      tasks.some(t => t.writeScopes.some(p => sensitive.test(p))) ||
      /\bL3\b|严格验收|强模型验收|高风险|核心重构|重构核心|权限变更|安全审计|数据迁移|生产部署|strict (?:review|acceptance)|high[- ]risk|core refactor|security audit|database migration|production deployment/i.test(text)) return 'L3'
  const [task] = tasks
  if (goal.requestedLevel === 'L2' || /\bL2\b|标准验收|独立(?:验收|评审|验证)|independent (?:review|verification|acceptance)/i.test(text)) return 'L2'
  return tasks.length === 1 && task.role === 'worker' && task.mode === 'lite' && task.taskType === 'research' &&
    workerPolicy(goal, task).readOnly && !task.requiredCapabilities?.length && !task.writeScopes.length &&
    !task.resourcePools?.length && !task.mandatorySuites?.length && !goal.repairs && goal.revision === 1 ? 'L1' : 'L2'
}

async function lightweightProof(tree, goal, task) {
  const { report, checks = [] } = task
  const gaps = missingCitations(task.citations)
  const fail = (reason, detail = {}) => { goal.l1Failure = { reason, ...detail } }
  if (gaps.length) return fail('Missing source ranges', { gaps })
  if (!task.initialFingerprint || task.initialFingerprint !== task.baseline?.fingerprint)
    return fail('Project changed before inventory')
  if (task.verdict !== 'INDIVIDUALLY_VERIFIED' || report?.verdict !== 'PASS' || !report.evidence?.trim())
    return fail('Missing individual PASS or report evidence')
  const criteria = task.criteria.flatMap((_, i) => report.coverage?.[i]?.trim() ? [] : ['C' + (i + 1)])
  if (!Array.isArray(report.coverage) || report.coverage.length !== task.criteria.length || criteria.length ||
      !goal.criteria.every(c => task.criteria.includes(c))) return fail('Incomplete criteria coverage', { criteria })
  if (!checks.length) return fail('Missing inventory check')
  const invalid = checks.find(c => c.suite !== 'inventory' || !c.passed || !c.terminal || c.fingerprint !== task.initialFingerprint)
  if (invalid) return fail('Additional, failed or stale check', { suite: invalid.suite, checkId: invalid.id })
  const check = checks.at(-1)
  // A fresh walk bypasses the execution cache. Compare paths as well as counts.
  const fresh = await inventory(tree.cwd, { ...task, role: 'acceptance' })
  if (fresh.fingerprint !== task.initialFingerprint) return fail('Project fingerprint changed')
  if (fresh.output !== check.output || fresh.listingHash !== check.listingHash) return fail('Inventory paths or counts changed')
  return { checkId: check.id, fingerprint: fresh.fingerprint, listingHash: fresh.listingHash,
    counts: JSON.parse(fresh.output), criteria: report.coverage.length, at: Date.now() }
}

export function intake(tree, args, request, taskId, callId, available) {
  const data = { ...tree.data, tasks: [...tree.data.tasks], goals: [...(tree.data.goals ?? [])] }
  const goal = { id: 'G-' + (data.nextGoalId ?? 1), revision: 1, taskType: taskType(args), title: required(args.title),
    original: request || required(args.prompt), objective: required(args.prompt), constraints: list(args.constraints),
    criteria: list(args.criteria ?? [args.prompt]), coordinatorTaskId: taskId, callId, status: 'dispatched',
    createdAt: Date.now(), history: [], approvals: [], repairs: 0 }
  if (!goal.criteria.length) throw new Error('Acceptance criteria required')
  data.nextGoalId = (data.nextGoalId ?? 1) + 1
  data.goals.push(goal)
  const tasks = (args.tasks?.length ? args.tasks : [args]).map(spec => newTask(data, goal, {
    ...spec, taskType: taskType(spec, args.taskType), requiredCapabilities: [...new Set([...(args.requiredCapabilities ?? []), ...(spec.requiredCapabilities ?? [])])],
  }, 'worker', available))
  const level = args.acceptanceLevel ?? 'auto'
  const normalized = typeof level === 'string' ? level.trim().toLowerCase() : ''
  goal.requestedLevel = normalized === 'standard' ? 'L2' : acceptanceLevels.find(name => name.toLowerCase() === normalized)
  if (!acceptanceLevels.includes(goal.requestedLevel)) throw new Error('Invalid acceptanceLevel: omit or use auto, L1, L2, L3')
  goal.acceptanceLevel = selectLevel(goal, tasks)
  if (tasks.length === 1) {
    const inherited = args.criteria?.length || goal.acceptanceLevel === 'L1' ? goal.criteria : []
    const unique = new Map(inherited.map(c => [c.trim().replace(/[。.]$/, '').replace(/\s+/g, ' '), c]))
    for (const c of tasks[0].criteria) {
      const key = c.trim().replace(/[。.]$/, '').replace(/\s+/g, ' ')
      if (!unique.has(key)) unique.set(key, c)
    }
    tasks[0].criteria = list([...inherited, ...unique.values()])
  }
  goal.primaryTaskId = tasks[0].id
  record(goal, 'dispatched', tasks.map(t => t.id))
  return { data, goal, tasks }
}

// Acceptance independently reruns suites. Keep the latest proof per suite
// (the exact rule used by delivery), every failure, and count superseded
// successes. Never change the original task, test history or fingerprints.
export function acceptanceContext(prompt) {
  const [body, ...retry] = prompt.split('\n')
  let payload
  try { payload = JSON.parse(body) } catch { return prompt }
  if (!Array.isArray(payload?.deliveries)) return prompt
  const outputs = new Map()
  for (const delivery of payload.deliveries) {
    if (!Array.isArray(delivery.checks)) continue
    const latest = new Map(delivery.checks.map(check => [check.suite, check]))
    const kept = delivery.checks.filter(check => !check.passed || latest.get(check.suite) === check)
    if (kept.length < delivery.checks.length) delivery.supersededPasses = delivery.checks.length - kept.length
    delivery.checks = kept
    for (const check of kept) {
      if (typeof check.output !== 'string' || check.output.length < 256) continue
      const prior = outputs.get(check.output)
      if (prior && prior.id) {
        check.sameOutputAsCheckId = prior.id
        delete check.output
      } else outputs.set(check.output, check)
    }
  }
  if (retry.length) payload.retry = retry.join('\n')
  return payload
}

// Old stores created a worker per revision. Bind the goal to the latest
// primary worker without relabelling earlier transcripts.
export function goalSessionId(data, goal) {
  if (goal.sessionId) return goal.sessionId
  const workers = data.tasks.filter(t => t.goalId === goal.id && t.role === 'worker')
  const primary = goal.primaryTaskId
    ? workers.find(t => t.id === goal.primaryTaskId)
    : workers.find(t => t.revision === goal.revision && !t.retriedBy)
  return primary?.sessionId ?? workers.find(t => t.id === primary?.continueFrom)?.sessionId
}

// Only recognize explicit restrictions. Unrecognized prose stays visible in
// the brief. Never infer permissions from model-generated delivery evidence.
export function workerPolicy(goal, task) {
  const limits = goal.constraints ?? []
  return {
    readOnly: !!task.parentReadOnly || task.role === 'acceptance' || /(?:全程只读|禁止创建、修改、删除|^read[- ]only\b)/im.test(goal.original) || limits.some(s => /(?:执行|进行|做(?:完整)?)只读检查|禁止创建、修改、删除|^(?:全程|仅限)?只读(?:[：:，。 ]|$)|^read[- ]only(?=[:. ,]|$)/i.test(s)),
    noDelegation: limits.some(s => /^(?:不得|禁止|不要)(?:创建|启动|使用)(?:新的)?子(?:代理|任务|会话)|^no (?:delegation|subagents?)\b/i.test(s)),
    noEscalation: /(?:不得|禁止|不要)(?:申请)?(?:提权|沙箱升级)|no (?:privilege |sandbox )?escalation/i.test(goal.original) || limits.some(s => /^(?:不得|禁止|不要)(?:申请)?(?:提权|沙箱升级)|^no (?:privilege |sandbox )?escalation\b/i.test(s)),
  }
}

export function allowsInventory(task) {
  return task.taskType === 'research' && !task.shellRequired && !task.requiredCapabilities?.includes('isolatedShell') &&
    (reportOnly(task) || task.reportsOnly)
}

export function workerProtocol(task, policy) {
  const research = allowsInventory(task)
  const skills = (research ? ' Request filesystem.read. Call pstack_check({"suite":"inventory"}) first. Use pstack_work inventory query=top/tests for lists, read targeted sources. No shell for counts. Report BLOCKED for missing proof, never claim PASS after rejection.' : '') + ' Need a skill? Ask parent via pstack_work(action="skills", capability="…").'
  if (task.role === 'acceptance' && task.acceptanceLevel === 'L2') return 'L2 read-only. pstack_work details by delivery taskId. Check critical claims via evidenceId. Read only changes/gaps. Run mandatory suites + targeted pstack_check. PASS covers all criteria, no blocked stages. ISSUES names owner. Stop if parked. pstack_work report → pstack_verify → pstack_closeout last.' + skills
  if (task.role === 'acceptance') return (task.acceptanceLevel === 'L3' ? 'L3: recheck all criteria and suites from scratch. Require fresh independent verification. ' : '') + (task.continueFrom ? 'Switch to read-only Standard acceptance. Recheck from scratch, ignoring prior role and grants.' : 'Read-only independent review.') + skills + ' pstack_work details for evidence (taskId selects delivery). PASS covers criteria, never blocked stages. ISSUES names owner. Stop if parked. pstack_check → pstack_work report → pstack_verify → pstack_closeout last.'
  const role = task.mode === 'lite' ? 'Lite. No delegation or /pstack.' :
    (policy.noDelegation ? 'No delegation.' : 'pstack_collaboration before delegation.') + ' Verify and close out last.'
  const rule = reportOnly(task) ? 'ISSUES for findings, PARTIAL for mixed stages. No deployment.' + (research ? ' Self-check every criterion. coverage maps C1,C2,… to evidence, not stage numbers.' : '') :
    'Register edits, re-read on grant. Coordinate concurrent edits. Review final diff and test. Lease pools together; release before yield.'
  const shellPolicy = task.permissionMode === 'ask' && !task.shellApproved
    ? (policy.noEscalation || task.shellApproved === false ? ' No shell requests.' :
      ' Prefer inventory. Before isolated commands request pstack_work permission capability=isolatedShell with question, then stop.')
    : task.permissionMode === 'strict' && research ? ' Inventory only for checks.' : ''
  return 'pstack worker. Host permissions are upper bounds. ' + role + shellPolicy + skills + ' ' + rule + ' Stop if parked. pstack_check → pstack_work report.'
}

function reviewBrief(goal, task, prefix) {
  const payload = acceptanceContext(task.prompt)
  const data = { acceptanceLevel: task.acceptanceLevel, id: task.id, goalId: goal.id, revision: task.revision, constraints: goal.constraints,
    criteria: numbered(task.criteria), mandatorySuites: task.mandatorySuites, decision: task.answer }
  if (task.acceptanceLevel === 'L2' && goal.l1Failure) {
    const { reason, gaps, criteria } = goal.l1Failure
    data.focus = { reason, gaps: gaps?.slice(0, 6), criteria: criteria?.slice(0, 12) }
  }
  if (payload?.deliveries) {
    if (payload.currentAssignments) {
      data.assignments = payload.currentAssignments.map(({ id, objective, criteria }) =>
        ({ id, objective: objective?.length <= 480 ? objective : undefined, criteria }))
    } else {
      data.objective = payload.objective
      if (payload.original !== payload.objective && payload.original?.length <= 480) data.original = payload.original
    }
    data.deliveries = payload.deliveries.map(({ id, verdict, stages, title, checks, scopes }) => ({
      id, title, verdict, stages: stages?.map(s => [s.name, s.verdict]),
      ...(task.acceptanceLevel === 'L2' ? { scopes: scopes?.slice(0, 8),
        checks: checks?.slice(-8).map(c => [c.suite, c.passed, c.fingerprint && c.fingerprint === task.baseline?.fingerprint ? 'current' : 'recheck']) } : {}),
    }))
  } else data.task = task.prompt
  for (const key of Object.keys(data)) if (Array.isArray(data[key]) && !data[key].length) delete data[key]
  return prefix + JSON.stringify(data)
}

export function goalBrief(tree, task, environment) {
  const goal = lookup(tree, task.goalId)
  const protocol = environment?.protocol ?? workerProtocol(task, workerPolicy(goal, task))
  const prefix = environment?.retained ? '' : protocol + '\n'
  if (task.role === 'acceptance') return reviewBrief(goal, task, prefix)
  const info = { acceptanceLevel: goal.acceptanceLevel, id: task.id, goalId: goal.id, revision: goal.revision, constraints: goal.constraints,
    task: task.prompt,
    taskType: task.taskType, updatedDependency: task.updatedDependency, previousPlanForReference: task.resumeFrom, replanRequired: task.replan, criteria: task.criteria,
    peers: current(tree, goal).filter(t => t.id !== task.id).map(t => [t.id, t.title]),
    mandatorySuites: task.mandatorySuites, decision: task.answer, plan: task.plan, scopes: task.writeScopes, resources: task.resourcePools }
  if (!info.peers.length) delete info.peers
  if (!info.constraints.length) delete info.constraints
  if (info.criteria.length === 1 && info.criteria[0] === info.task) {
    delete info.criteria
    info.taskIsCriterion = 'C1'
  }
  if (task.role === 'repair') info.repairOf = task.repairOf
  else if (task.continueFrom) info.replaces = task.continueFrom
  if (task.retryOf) info.retry = { id: task.retryOf, reason: find(tree, task.retryOf).error?.slice(0, 160) }
  if (task.prompt.length > 480 && task.role !== 'repair') {
    // Keep restrictions visible. The original, including any command recipes,
    // remains on the task and is retrievable without re-dispatch.
    const limits = task.prompt.split(/\n|(?<=。)/).filter(line =>
      /禁止|切勿|不得|不要|仅限|只读|必须|需授权|不允许|严禁|未经|不能|never\b|must\b|do not\b|only\b/i.test(line))
    info.task = task.title
    if (info.taskIsCriterion) delete info.taskIsCriterion
    info.constraints = [...new Set([...goal.constraints, ...limits])]
    info.details = info.criteria ? 'pstack_work details: full requirements' : 'Read pstack_work details before acting'
  }
  if (info.criteria) info.criteria = numbered(info.criteria)
  for (const key of Object.keys(info)) if (Array.isArray(info[key]) && !info[key].length) delete info[key]
  return prefix + JSON.stringify(info)
}

export function requestDecision(goal, task, args) {
  const kind = args.action
  const question = required(args.question)
  if (kind === 'permission' && (task.permissionMode !== 'ask' || task.shellApproved !== undefined ||
      args.capability !== 'isolatedShell' || workerPolicy(goal, task).noEscalation))
    throw new Error('Task shell authorization unavailable or already decided')
  if (kind === 'upgrade' && (task.mode !== 'lite' || goal.approvals.some(a => a.taskIds.includes(task.id) && a.kind === kind && a.status === 'rejected'))) {
    throw new Error('Upgrade unavailable or already declined')
  }
  const choices = list(args.choices)
  const prior = kind === 'question' && goal.approvals.find(a => a.revision === goal.revision && a.status === 'pending' &&
    a.kind === kind && a.question === question && JSON.stringify(a.choices) === JSON.stringify(choices))
  const approval = prior || { id: randomUUID(), revision: goal.revision, kind, question, choices, taskIds: [],
    status: 'pending', at: Date.now(), authority: kind === 'conflict' || (kind === 'question' && goal.delegate) ? 'parent' : 'user' }
  if (!prior) goal.approvals.push(approval)
  approval.taskIds.push(task.id)
  task.approvalId = approval.id
  task.park = 'approval'
  clearScopeWait(task)
  record(goal, kind, approval.id)
}

export function decide(tree, goal, args, actor) {
  const a = goal.approvals.find(item => item.id === args.approvalId)
  if (!a || a.status !== 'pending' || a.revision !== goal.revision) throw new Error('Stale approval')
  if (actor !== 'user' && (a.authority !== 'parent' || ['upgrade','permission'].includes(a.kind))) throw new Error('User approval required')
  if (args.action === 'delegate') {
    if (a.kind !== 'question' || actor !== 'user') throw new Error('Not delegatable')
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
    if (a.kind === 'permission') t.shellApproved = answer === 'approve'
    if (a.kind === 'upgrade' && answer === 'approve') t.mode = 'standard'
    if (a.kind === 'conflict' && t.replan) (t.resolvedConflicts ??= []).push(t.replan)
    t.answer = { question: a.question, answer, actor }
    delete t.approvalId
    if (t.park === 'approval') delete t.park
  }
  Object.assign(a, { status: ['upgrade','permission'].includes(a.kind) && answer === 'reject' ? 'rejected' : 'answered', actor, answer, resolvedAt: Date.now() })
  record(goal, a.status, a.id)
}

export function dependency(tree, id) {
  let target = find(tree, id)
  const visited = new Set()
  while (target.retriedBy) {
    if (visited.has(target.id)) throw new Error('Cyclic retry chain')
    visited.add(target.id)
    target = find(tree, target.retriedBy)
  }
  return target
}
function validateDependencies(tree, task, ids) {
  const seen = new Set()
  function visit(id) {
    const next = dependency(tree, id)
    if (next.id === task.id) throw new Error('Cyclic task dependency')
    if (seen.has(next.id)) return
    seen.add(next.id)
    if (next.goalId !== task.goalId || next.revision !== task.revision) throw new Error('Invalid dependency')
    for (const other of next.dependencies ?? []) visit(other)
  }
  for (const id of ids) visit(id)
}
// Compare explicit, named contracts only. Free-form descriptions remain available for review.
function interfaceConflict(tree, task) {
  const signatures = values => (values ?? []).map(s => s.replace(/\s+/g, '')).filter(s => /^[\w.]+\(/.test(s))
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
}
let nextWaitOrder = 1
function clearScopeWait(task) {
  delete task.waitingSince
  delete task.waitOrder
}
function precedes(a, b) {
  const ta = a.waitingSince ?? Infinity, tb = b.waitingSince ?? Infinity
  if (ta !== tb) return ta < tb
  const oa = a.waitOrder ?? Infinity, ob = b.waitOrder ?? Infinity
  if (oa !== ob) return oa < ob
  return String(a.sessionId ?? a.id).localeCompare(String(b.sessionId ?? b.id)) < 0
}
function unmetDependencies(tree, task) {
  return (task.dependencies ?? []).map(id => dependency(tree, id))
    .filter(target => target.status !== 'completed').map(target => target.id)
}
function blockedBy(tree, task, cwdPeers = []) {
  const blocked = unmetDependencies(tree, task)
  for (const peer of [...tree.data.tasks, ...cwdPeers]) {
    if (peer === task || !unfinished(peer)) continue
    const active = peer.goalId ? peer.granted : LIVE.has(peer.status)
    // Acceptance always takes priority over parked writers to protect newly
    // completed deliverables from being overwritten before verification.
    const barrier = task.role !== 'acceptance' && hasScopeBarrier(peer) && precedes(peer, task)
    if (!active && !barrier) continue
    if (scopedConflict(task, peer)) blocked.push(peer.id)
  }
  return blocked
}
function reserveAcceptance(tree, task, cwdPeers) {
  task.blockers = blockedBy(tree, task, cwdPeers)
  task.granted = !task.blockers.length
  task.phase = task.granted ? 'acceptance' : 'resources'
  task.status = task.granted ? 'queued' : 'parked'
}

export async function grant(tree, task, cwdPeers = []) {
  const deps = unmetDependencies(tree, task)
  task.blockers = blockedBy(tree, task, cwdPeers)
  if (task.blockers.length) {
    // Only a task whose explicit dependencies are already satisfied may hold a
    // writer barrier, preventing any dependency-vs-barrier cycle.
    if (deps.length || task.role === 'acceptance' || task.paused || task.approvalId || task.replan) {
      clearScopeWait(task)
    } else if (!Number.isFinite(task.waitingSince)) {
      task.waitingSince = Date.now()
      task.waitOrder = nextWaitOrder++
    }
    return false
  }
  clearScopeWait(task)
  const files = []
  const fingerprint = await projectFingerprint(tree.cwd, task.auditLog, task.writeScopes, files)
  task.baseline = { capturedAt: Date.now(), fingerprint, files }
  task.granted = true
  task.phase = 'implementation'
  return true
}

export async function registerPlan(tree, task, args, scopes, cwdPeers = []) {
  if (task.role === 'acceptance') throw new Error('Acceptance is read-only')
  if (args.writeScopes?.length && workerPolicy(lookup(tree, task.goalId), task).readOnly) throw new Error('Read-only assignment')
  const plan = required(args.plan)
  const dependencies = list(args.dependencies ?? task.dependencies)
  validateDependencies(tree, task, dependencies)
  const pools = resourcePools(args.resourcePools ?? task.resourcePools)
  const writeScopes = scopes([ ...task.writeScopes, ...(args.writeScopes ?? []) ])
  const readFiles = scopes([ ...(task.readFiles ?? []), ...(args.readFiles ?? []) ])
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
  if (!await grant(tree, task, cwdPeers)) task.park = 'resources'
}

export async function advanceGoals(tree, cwdPeers = [], detect = () => undefined, roundLimit = 20) {
  const pending = []
  for (const goal of tree.data.goals ?? []) {
    if (['verified', 'cancelled'].includes(goal.status)) continue
    const group = current(tree, goal)
    for (const approval of goal.approvals) {
      if (approval.status === 'pending' && !group.some(t => unfinished(t) && t.approvalId === approval.id)) approval.status = 'expired'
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
      if (t.approvalId || t.paused) continue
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
    if (group.some(t => t.status === 'failed')) { stage(goal, 'failed'); continue }
    if (group.some(unfinished)) {
      stage(goal, group.some(t => t.role === 'acceptance' && unfinished(t)) ? 'acceptance' : 'developing')
      continue
    }
    const last = group.at(-1)
    if (!last) continue
    if (last.role === 'acceptance') {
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
      const available = detect()
      const missing = owner.requiredCapabilities?.find(name => !available?.[name])
      if (missing) {
        if (goal.status !== 'failed') record(goal, 'missing-capability', missing)
        stage(goal, 'failed')
        continue
      }
      goal.repairs++
      const fix = newTask(tree.data, goal, { title: '修复 ' + owner.title,
        prompt: JSON.stringify({ original: owner.prompt, defect: last.report.evidence }), criteria: owner.criteria, taskType: owner.taskType, requiredCapabilities: owner.requiredCapabilities }, 'repair', available)
      fix.repairOf = owner.id
      if (last.sessionId === goal.sessionId && last.sessionId) fix.continueFrom = last.id
      stage(goal, 'repair')
      continue
    }
    // Acceptance covers only the non-cancelled completed deliverables. With no
    // completed deliverable (every worker was cancelled) there is nothing to
    // verify, so the goal is cancelled rather than opening an empty acceptance.
    const deliverables = group.filter(t => t.role !== 'acceptance' && t.status === 'completed')
    if (!deliverables.length) { stage(goal, 'cancelled'); continue }
    // Existing saved workflows retain their original model review.
    if (goal.requestedLevel) {
      goal.acceptanceLevel = selectLevel(goal, group)
      if (goal.acceptanceLevel === 'L1') {
        let proof
        delete goal.l1Failure
        try { proof = await lightweightProof(tree, goal, deliverables[0]) }
        catch (error) { goal.l1Failure = { reason: 'Inventory recheck failed', detail: String(error.message).slice(0, 240) } }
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
    const reportsOnly = deliverables.every(reportOnly)
    const deliveryRows = deliverables.map(t => ({ id: t.id, title: t.title, taskType: t.taskType, verdict: t.report?.verdict,
          stages: t.report?.stages, coverage: t.report?.coverage, result: t.result, scopes: t.writeScopes, interfaces: t.interfaces, checks: t.checks }))
    const acceptance = newTask(tree.data, goal, { taskType: reportsOnly ? deliverables[0].taskType : 'development', title: '整体验收 ' + goal.title,
      prompt: JSON.stringify(goal.revision > 1 ? {
        currentAssignments: deliverables.map(t => ({ id: t.id, objective: t.prompt, criteria: t.criteria })),
        deliveries: deliveryRows,
      } : { original: goal.original, objective: goal.objective, deliveries: deliveryRows }) }, 'acceptance', detect())
    // A single line of work can change roles in place. Never pick one
    // parallel author's history as the context for a combined review.
    if (goal.sessionId && deliverables.every(t => t.sessionId === goal.sessionId)) {
      acceptance.continueFrom = deliverables.at(-1).id
    }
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
    if (t.plan && !t.replan && !await grant(tree, t, cwdPeers)) continue
    if (!t.plan || t.replan) t.phase = 'design'
    delete t.park
    t.status = 'queued'
  }
}

export { lookup, current, record, stage }
