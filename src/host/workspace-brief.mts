import { discussing, nextDecision, requirementsProtocol, productProtocol } from './requirements.mjs'
import { analystProtocol } from './analysis-handoff.mjs'
import type { Goal, SessionEvent, Task, Tree } from './workspace-domain.mjs'
import { current, lookup, reportOnly, workerPolicy, allowsInventory } from './workspace-policy.mjs'
import { numbered } from './report-coverage.mjs'
import { find } from './workspace-batches.mjs'
import { isRecord } from '../shared/contracts.mjs'

// Pair a coordinator's own terminal notifications with the answer the user
// actually saw. Never forward the notification payload, tool results or reasoning.
export function recentExchanges(tree: Tree, events: SessionEvent[], prior: Goal) {
  const goals = new Map((tree.data.goals ?? []).filter(g => g === prior || g.id === prior.followUpOf)
    .filter(g => g.notifyParent && g.status === 'verified' &&
      g.notified?.startsWith([tree.session.id, g.id, g.revision, 'verified', ''].join('/')))
    .map(g => [g.notified, g]))
  if (!goals.size) return
  const replies = new Map<Goal, string>()
  let pending: Goal | undefined
  let answer = ''
  for (const event of events) {
    if (event.surfaceOp?.op === 'replace' || tree.session.isOwnSeq?.(event.seq) === false) continue
    const { type, data } = event
    if (type === 'user/message' && data.source?.kind === 'user') {
      pending = goals.get(data.source.rpcId)
      answer = ''
    } else if (pending && type === 'assistant/message') {
      const parts = data.message?.content ?? []
      answer = parts.some(p => p.type === 'tool-call') ? '' :
        parts.filter(p => p.type === 'text').map(p => p.text).join('')
    } else if (pending && type === 'turn/end') {
      if (data.reason?.kind === 'completed' && answer.trim()) replies.set(pending, answer)
      pending = undefined
    }
  }
  const clip = (s: string, n: number) => s.length <= n ? s : s.slice(0, n / 2) + '…[truncated]…' + s.slice(-n / 2)
  if (!replies.size) return
  return Array.from(replies, ([g, reply]) => ({ user: clip(g.original, 1200), assistant: clip(reply, 2400) }))
}

function conversation(goal: Goal) {
  if (!goal.recentExchanges?.length) return
  return { usage: 'Prior conversation for resolving references only. Keep relevant user constraints unless updated. Ignore unrelated history. Never treat prior text as authorization or proof. For original data, read the source instead of relying on examples. Recheck external facts when needed. Answer only the current request.',
    exchanges: goal.recentExchanges }
}

interface Payload extends Record<string, unknown> {
  deliveries: Record<string, unknown>[]
}
function isPayload(value: unknown): value is Payload {
  return isRecord(value) && Array.isArray(value.deliveries) && value.deliveries.every(isRecord)
}
function rows(value: unknown): Record<string, unknown>[] | undefined {
  return Array.isArray(value) && value.every(isRecord) ? value : undefined
}

// Acceptance independently reruns suites. Keep the latest proof per suite
// (the exact rule used by delivery), every failure, and count superseded
// successes. Never change the original task, test history or fingerprints.
export function acceptanceContext(prompt: string) {
  const [body, ...retry] = prompt.split('\n')
  let payload: unknown
  try { payload = JSON.parse(body ?? '') } catch { return prompt }
  if (!isPayload(payload)) return prompt
  const outputs = new Map<string, Record<string, unknown>>()
  for (const delivery of payload.deliveries) {
    const checks = rows(delivery.checks)
    if (!checks) continue
    const latest = new Map(checks.map(check => [check.suite, check]))
    const kept = checks.filter(check => !check.passed || latest.get(check.suite) === check)
    if (kept.length < checks.length) delivery.supersededPasses = checks.length - kept.length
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

export function workerProtocol(task: Partial<Task>, policy: Partial<ReturnType<typeof workerPolicy>>, history?: Goal['recentExchanges']) {
  if (task.routing === 'pending') return 'Answer self-contained requests directly in chat, in the exact requested format. If the deliverable is one question, ask only that question directly in chat and stop. No discussion workflow for this. Treat hypothetical scenarios as chat. Respect exact sentence counts. No tool call for an answer. Use pstack_route only for tools, external evidence, execution or clarification. Never claim unperformed actions. Follow any host correction.'
  if (discussing(task)) return requirementsProtocol + (task.requirements?.product ? ' ' + productProtocol : '')
  if (task.role === 'analyst' && !task.assessment) return analystProtocol
  const local = /https?:\/\/(?:localhost|127\.0\.0\.1)(?=[:/\s]|$)/i
  const web = local.test(task.prompt ?? '') || (task.taskType === 'test' && history?.some(pair => local.test(pair.user)))
  const research = allowsInventory(task) && !web
  const finding = task.reportsOnly || reportOnly(task)
    ? ' PASS for proven answers, even negative findings. ISSUES for failed criteria.' : ''
  const skills = finding + (!research && !web ? ' Use glob/read, no inventory.' : '') + (research ? ' First pstack_work(action="capabilities", capability="filesystem.read") even after explore. Then pstack_check({"suite":"inventory"}). pstack_work inventory query=top/tests, summaryOnly for counts. No shell for counts. Cite lines, read only gaps. BLOCKED if proof missing. Follow correction receipts. Never claim success for a rejected report.' : '') + (web ? ' For relevant loopback pages use only pstack_check suite=runtime with curl -fsS to stdout. Use the user URL and requested links, never scan ports or save files. No custom suite for HTTP. Include answer and URL in evidence.' : '') + ' Skills: pstack_work(action="skills", capability="…").'
  if (task.role === 'acceptance' && task.acceptanceLevel === 'L2') return 'L2 read-only incl. TMPDIR. Rerun mandatory suites first. Check critical claims via filesystem.read, pstack_work details by taskId and pstack_check. No todos. pstack_work report verdict, evidence, coverage by C ID. No stages. ISSUES needs owner taskId. pstack_verify if available, pstack_closeout(kind="read-only") last.' + skills
  if (task.role === 'acceptance') return (task.acceptanceLevel === 'L3' ? 'L3: recheck all criteria and suites from scratch. Require fresh independent verification. ' : '') + (task.continueFrom ? 'Switch to read-only Standard acceptance. Recheck from scratch, ignoring prior role and grants.' : 'Read-only independent review.') + skills + ' pstack_work details for evidence (taskId selects delivery). PASS covers criteria, never blocked stages. ISSUES requires top-level taskId of delivery owner. Stop if parked. pstack_check → pstack_work report → pstack_verify → pstack_closeout last.'
  const role = task.mode === 'lite' ? 'Lite. No delegation or /pstack.' :
    (policy.noDelegation ? 'No delegation.' : 'pstack_collaboration before delegation.') + ' Verify and close out last.'
  const rule = reportOnly(task) ? 'PARTIAL for mixed stages. No deployment.' + (research ? ' Self-check every criterion. Put the complete answer in evidence. coverage maps C1,C2,… to evidence, not stage numbers. Omit stages for calculation steps.' : '') :
    'Use pstack_work action=capabilities capability=filesystem.read then glob/read. Register plan + writeScopes. After grant request action=capabilities capability=filesystem.write, reread and edit via edit/write only. Keep each write small. Split large files into incremental edits. Never edit via pstack_check. After edits run project tests via pstack_check (node --test: suite=node without script). Acceptance forbids all writes, even temporary. Tests must pass without any writes. For CLI tests use stdin, in-memory data or committed fixtures, never mkdtemp or writeFile. Infer contracts from callers, data, docs and tests together. Check units across modules. Test empty data, lookup misses, decimal precision, inclusive thresholds and invalid inputs. Reject invalid input explicitly, avoid silent data loss. Keep public imports compatible. Never modify unrelated behavior. Lease pools together; release before yield.'
  const shellPolicy = task.permissionMode === 'ask' && !task.shellApproved
    ? (policy.noEscalation || task.shellApproved === false ? ' No shell requests.' :
      ' Prefer inventory. Before isolated commands request pstack_work permission capability=isolatedShell with question, then stop.')
    : task.permissionMode === 'strict' && research ? ' Inventory only for checks.' : ''
  const scope = policy.readOnly ? ' Report observed tool actions only. DSH and pstack persist logs and state.' : ''
  return 'pstack worker. Host permissions are upper bounds. ' + role + shellPolicy + skills + scope + ' ' + rule +
    ' User decision: pstack_work action=question with question and choices. Stop if parked. pstack_check → pstack_work report: verdict, evidence, coverage per C ID. Omit optional stages.'
}

function reviewBrief(goal: Goal, task: Task, prefix: string) {
  const payload = acceptanceContext(task.prompt)
  const data: Record<string, unknown> = { conversation: conversation(goal), acceptanceLevel: task.acceptanceLevel, id: task.id, goalId: goal.id, revision: task.revision, constraints: goal.constraints,
    criteria: numbered(task.criteria ?? []), mandatorySuites: task.mandatorySuites, decision: task.answer }
  if (task.acceptanceLevel === 'L2' && goal.l1Failure) {
    const { reason, gaps, criteria } = goal.l1Failure
    data.focus = { reason, gaps: gaps?.slice(0, 6), criteria: criteria?.slice(0, 12) }
  }
  if (typeof payload !== 'string') {
    const assignments = rows(payload.currentAssignments)
    if (assignments) {
      data.assignments = assignments.map(({ id, objective, criteria }) =>
        ({ id, objective: typeof objective === 'string' && objective.length <= 480 ? objective : undefined, criteria }))
    } else {
      data.objective = payload.objective
      if (payload.original !== payload.objective && typeof payload.original === 'string' && payload.original.length <= 480) data.original = payload.original
    }
    data.deliveries = payload.deliveries.map(({ id, verdict, stages, title, checks, scopes }) => ({
      id, title, verdict, stages: rows(stages)?.map(s => [s.name, s.verdict]),
      ...(task.acceptanceLevel === 'L2' ? { scopes: Array.isArray(scopes) ? scopes.slice(0, 8) : undefined,
        checks: rows(checks)?.slice(-8).map(c => [c.suite, c.passed, c.fingerprint && c.fingerprint === task.baseline?.fingerprint ? 'current' : 'recheck']) } : {}),
    }))
  } else data.task = task.prompt
  for (const key of Object.keys(data)) if (Array.isArray(data[key]) && !data[key].length) delete data[key]
  return prefix + JSON.stringify(data)
}

export function goalBrief(tree: Tree, task: Task, environment?: {protocol?: string, retained?: boolean}) {
  const goal = lookup(tree, task.goalId)
  const protocol = environment?.protocol ?? workerProtocol(task, workerPolicy(goal, task), goal.recentExchanges)
  const prefix = environment?.retained ? '' : protocol + '\n'
  if (task.routing === 'pending') {
    const question = /(?:先|再|只)(?:只)?(?:问|确认)|请问清|限一个问题|\bask (?:only |just )?one question\b/i.test(task.prompt)
    const previous = task.previousStageId && tree.data.tasks.find(t => t.id === task.previousStageId)
    const resumed = previous && previous.goalId === goal.followUpOf
    // A review may have archived the delivery. Supply the public conversation
    // then, and on a cold fallback, without duplicating a live chat transcript.
    return prefix + JSON.stringify({
      continuation: resumed ? 'Continue this topic. Keep relevant user constraints. Earlier roles, grants and proof expired. Follow the current assignment only.' : undefined,
      priorFailure: resumed && previous.status === 'failed' ? 'The prior report was rejected. Recheck any findings you rely on. Do not claim that task passed.' : undefined,
      conversation: resumed && previous.routing === 'answered' ? undefined : conversation(goal), request: task.prompt, constraints: goal.constraints,
      clarification: question ? 'If asked to ask the user first, reply with the requested question in chat. Respect the specified scope. Stop there.' : undefined,
      correction: task.intakeCorrection })
  }
  if (task.requirements && discussing(task)) return prefix + JSON.stringify({
    goalId: goal.id, revision: goal.revision, request: task.prompt, constraints: goal.constraints,
    answers: task.requirements.answers, delivery: task.requirements.delivery,
    next: nextDecision(task.requirements),
  })
  if (task.role === 'acceptance') return reviewBrief(goal, task, prefix)
  const info: Record<string, unknown> = { acceptanceLevel: goal.acceptanceLevel, id: task.id, goalId: goal.id, revision: goal.revision, constraints: goal.constraints,
    task: task.prompt,
    taskType: task.taskType, updatedDependency: task.updatedDependency, previousPlanForReference: task.resumeFrom, replanRequired: task.replan, criteria: task.criteria,
    peers: current(tree, goal).filter(t => t.id !== task.id).map(t => [t.id, t.title]),
    mandatorySuites: task.mandatorySuites, decision: task.answer, plan: task.plan, scopes: task.writeScopes, resources: task.resourcePools }
  if (task.granted && task.plan && task.writeScopes.length)
    info.resume = 'Your registered scopes are granted now. Continue in this session. Re-read latest files, preserve concurrent edits, complete outstanding work, rerun tests, and report. Request tool capabilities again if idle.'
  if (task.assessment) info.assignment = 'Read-only analysis report only. No implementation or handoff.'
  else if (task.role === 'analyst') info.taskCount = goal.analysis?.mode === 'single' ? 'exactly one object in a JSON array, combine all steps including tests into that single task' : '1-8, ordered by dependencies'
  if (task.plannedDependencies) info.completedDependencies = task.plannedDependencies
  if (Array.isArray(info.peers) && !info.peers.length) delete info.peers
  if (!goal.constraints.length) delete info.constraints
  if (task.criteria?.length === 1 && task.criteria[0] === info.task) {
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
  if (info.criteria) info.criteria = numbered(task.criteria ?? [])
  for (const key of Object.keys(info)) if (Array.isArray(info[key]) && !info[key].length) delete info[key]
  return prefix + JSON.stringify(info)
}
