import { interviewAnswer, matchesQuestionOption, type Interview } from './requirements.mjs'
import { errorMessage } from '../shared/contracts.mjs'
import { isRecord } from '../shared/contracts.mjs'
import type { Agent, Approval, Controller, Goal, Session, Task, Tree, Warn } from './workspace-domain.mjs'

interface Question {
  id: string
  question: string
  options: { label: string }[]
  detail?: string
  header?: string
  intent?: { kind: 'approval', approve: string, reject: string }
}
type Decision = { action: 'delegate', future?: true, answer?: never } | { action: 'decide', answer: string }
type ToolApproval = Pick<Approval, 'id' | 'taskIds' | 'question' | 'revision'> & {
  kind: 'tool'
  status: 'pending'
  authority: 'user'
}
interface ApprovalRequest {
  agent: Agent
  signal?: AbortSignal
  toolName: string
  callId?: string
  reason?: string
  displayReason?: Record<string, string>
}
interface ApprovalOptions {
  ctx: {
    get(name: 'userQuestions'): {ask(input: {agent: Agent, signal: AbortSignal, questions: Question[]}): Promise<unknown>} | undefined
    on?(name: 'approval/request', handler: (req: ApprovalRequest, next: () => Promise<string>) => Promise<string>, options: {prepend: boolean}):void
  }
  controller(): Pick<Controller, 'resolveAgent'>
  signal: AbortSignal
  control(id: string, args: Decision & {approvalId: string, goalId: string, revision: number}, actor: 'user'): Promise<unknown>
  warn: Warn
  wake(id: string, delay?: number): void
  workerFor(session: Session): {task: Task, tree: Tree, goal: Goal} | {task?: never} | undefined
}

import { randomUUID } from 'node:crypto'

// DSH owns presentation, keyboard handling, the per-session queue and the answer.
// userQuestions can be asked between turns. approval.request requires an open
// tool turn and would keep the coordinator occupied for the entire decision.
function permission(id: string, question: string, detail: string, approve: string, reject: string): Question {
  return { id: 'pstack-approval-' + id, question, detail, options: [{ label: approve }, { label: reject }],
    intent: { kind: 'approval', approve, reject } }
}

function prompt(goal: Goal, approval: Approval): Question {
  const label = [goal.id, goal.title, approval.taskIds.join(', ')].join(' · ')
  if (approval.kind === 'permission') {
    return permission(approval.id, '允许本任务运行隔离检查命令吗？',
      label + '。仅限当前任务的 pstack_check，仍受宿主沙箱和审批限制。申请理由「' + approval.question + '」',
      '允许本任务', '拒绝')
  }
  if (approval.kind === 'upgrade') {
    return permission(approval.id, '允许此任务开启 /pstack 吗？',
      label + '。申请理由为「' + approval.question + '」。仅此任务从 Lite 升级为 Standard，可使用多模型协作和独立评审，可能增加 Token 消耗。拒绝后不升级，必须使用 Standard 的任务将阻塞。',
      '允许开启 /pstack', '保持 Lite')
  }
  const options = approval.choices.map(label => ({ label }))
  // Do not let worker-provided choices impersonate delegation controls.
  const extra = ['交给父会话决定', '本需求后续问题也交给父会话'].map(text => {
    while (approval.choices.includes(text)) text += '（委托）'
    return { label: text }
  })
  return { id: 'pstack-question-' + approval.id, header: label, question: approval.question, options: options.concat(extra) }
}

function decision(item: Question, result: unknown): Decision | undefined {
  if (!isRecord(result) || !Array.isArray(result.answers) || result.answers.length !== 1) return
  const answer: unknown = result.answers[0]
  if (!isRecord(answer) || answer.id !== item.id || !Array.isArray(answer.selected)) return
  const { selected, custom } = answer
  if (custom != null && typeof custom !== 'string') return
  if (!item.intent && !selected.length && custom?.trim()) return { action: 'decide', answer: custom.trim() }
  if (selected.length !== 1 || custom?.trim()) return
  const choice: unknown = selected[0]
  if (typeof choice !== 'string') return
  if (item.intent) {
    if (!item.options.some(o => o.label === choice)) return
    return { action: 'decide', answer: choice === item.intent.approve ? 'approve' : 'reject' }
  }
  if (choice === item.options.at(-1)?.label) return { action: 'delegate', future: true }
  if (choice === item.options.at(-2)?.label) return { action: 'delegate' }
  if (!matchesQuestionOption(item.options.slice(0, -2), choice)) return
  return { action: 'decide', answer: choice }
}

export function nativeApprovals({ ctx, controller, signal, control, warn, wake, workerFor }: ApprovalOptions) {
  const live = new Map<string, AbortController>()
  // A tool request belongs to the child's open turn. Never replay it from
  // storage or resolve it through task controls or delegated model answers.
  const tools = new Map<string, {tree: Tree, goal: Goal, approval: ToolApproval, abort: AbortController, valid: () => boolean}>()
  const withdrawn = new Set<string>()
  async function present(id: string, items: Question[], lifetime: AbortSignal) {
    const questions = ctx.get('userQuestions')
    if (!questions?.ask) throw new Error('DSH userQuestions unavailable')
    const { agent } = await controller().resolveAgent(id)
    lifetime.throwIfAborted()
    if (!agent || agent.session?.id !== id) throw new Error('Coordinator unavailable')
    const result = await questions.ask({ agent, signal: lifetime, questions: items })
    lifetime.throwIfAborted()
    return result
  }
  async function ask(id: string, item: Question, lifetime: AbortSignal) {
    return decision(item, await present(id, [item], lifetime))
  }
  async function askInterview(id: string, goal: Goal, items: Interview[], confirmation: boolean, lifetime: AbortSignal): Promise<Decision | undefined> {
    const header = goal.id + ' · ' + goal.title
    const result = await present(id, items.map(q => ({ ...q, header })), lifetime)
    const answer = interviewAnswer(items, result, confirmation)
    return answer ? { action: 'decide', answer } : undefined
  }
  ctx.on?.('approval/request', async (req, next) => {
    const owner = workerFor(req.agent.session)
    if (!owner) return next()
    if (!owner.task) return 'unavailable'
    const { tree, goal, task } = owner
    const abort = new AbortController()
    const lifetime = AbortSignal.any(req.signal ? [signal, abort.signal, req.signal] : [signal, abort.signal])
    const valid = () => !lifetime.aborted && approval.revision === goal.revision && workerFor(req.agent.session)?.task === task
    const id = randomUUID()
    const approval: ToolApproval = { id, kind: 'tool', taskIds: [task.id], revision: goal.revision,
      question: req.toolName, status: 'pending', authority: 'user' }
    tools.set(id, { tree, goal, approval, abort, valid })
    try {
      const reason = req.displayReason?.['zh-CN'] || req.displayReason?.zh || req.reason || req.displayReason?.en
      const call = req.callId && req.agent.session.snapshotEvents?.().findLast(e =>
        e.type === 'tool/call' && e.data.callId === req.callId && e.data.name === req.toolName)
      const detail = [goal.id + ' · ' + goal.title + ' · ' + task.id, reason,
        call && JSON.stringify(call.data.arguments)].filter(Boolean).join('\n')
      const item = permission(id, '允许子会话执行 ' + req.toolName + ' 吗？', detail, '仅允许本次', '拒绝')
      const reply = await ask(tree.session.id, item, lifetime)
      if (!valid()) return 'cancelled'
      if (reply?.answer === 'approve') return 'allowed-once'
      return reply?.answer === 'reject' ? 'rejected' : 'cancelled'
    } catch (error) {
      if (lifetime.aborted) return 'cancelled'
      warn('DSH worker approval unavailable: ' + (errorMessage(error)))
      return 'unavailable'
    } finally {
      tools.delete(id)
      wake(tree.session.id)
    }
  }, { prepend: true })
  function pending(goal: Goal) {
    return [...tools.values()].filter(t => t.goal === goal && t.valid()).map(t => t.approval)
  }
  function sync(tree: Tree) {
    for (const t of tools.values()) if (t.tree === tree && !t.valid()) t.abort.abort()
    const id = tree.session.id
    for (const goal of tree.data.goals ?? []) for (const approval of goal.approvals) {
      const key = approval.id
      if (approval.status !== 'pending' || approval.authority !== 'user' || approval.revision !== goal.revision) {
        live.get(key)?.abort()
        withdrawn.delete(key)
        continue
      }
      if (live.has(key) || withdrawn.has(key) || signal.aborted) continue
      const abort = new AbortController()
      const lifetime = AbortSignal.any([signal, abort.signal])
      live.set(key, abort)
      // Never await DSH input while holding the tree mutation lock. The
      // normal transition rechecks revision, authority and waiting tasks.
      const request = approval.interview
        ? askInterview(id, goal, approval.interview.items, !!approval.interview.proposal, lifetime)
        : ask(id, prompt(goal, approval), lifetime)
      void request.then(async reply => {
        if (!reply) { withdrawn.add(key); return }
        await control(id, { ...reply, approvalId: key, goalId: goal.id, revision: approval.revision }, 'user')
      }).catch(error => {
        if (lifetime.aborted) return
        withdrawn.add(key)
        warn('DSH approval ' + key + ' pending: ' + (errorMessage(error)))
      }).finally(() => live.delete(key))
    }
  }
  async function confirmPause(id: string, count: number) {
    const reply = await ask(id, permission('pause-all-' + randomUUID(), '暂停全部任务？',
      '将暂停当前会话下 ' + count + ' 个需求的全部未完成任务，包括正在执行、排队和等待审批的任务。已写入的修改会保留，可在任务与审批中心逐项恢复。',
      '确认全部暂停', '取消'), signal)
    return reply?.answer === 'approve'
  }
  async function confirmGoal(id: string, goal: Goal, change: string) {
    const item = permission('amend-' + randomUUID(), '将补充需求交给此需求的分析会话？',
      [goal.id, goal.title, change, '当前版本正在进行的任务将停止。'].join(' · '), '确认更新', '取消')
    return (await ask(id, item, signal))?.answer === 'approve'
  }
  return { sync, pending, confirmPause, confirmGoal, dismissed: (id: string) => withdrawn.has(id),
    reopen(id: string, key: string) { withdrawn.delete(key); wake(id, 0) } }
}
