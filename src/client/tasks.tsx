import { Board } from './board'
import type { BoardPost } from '../shared/board.mjs'
import { fetchBody, responseBody, optionalStrings, strings } from './http'
import { isRecord } from '../shared/contracts.mjs'
import { runCount } from './ledger'
import { BASE, React, h, errorMessage } from './host'
import { S } from './styles'

// notifyTerminal queues the evidence as user input so the parent can
// summarize it. Claim only that RPC in Chat, including during history replay.
const resultRequest = /^[^/]+\/G-\d+\/\d+\/(?:(?:answered|verified|failed)\/task-\d+(?:,task-\d+)*|stage\/task-\d+-[a-z]+-\d+(?:,task-\d+-[a-z]+-\d+)*)$/
interface ResultEvent {
  surfaceOp?: unknown
  data: {
    id: string
    source?: { kind?: string; rpcId?: string }
    content?: { type: string; text?: string }[]
  }
}
export const resultNoticeNode = {
  kind: 'pstack-result-notice',
  target: 'chat',
  match: {
    'user/message': ({ surfaceOp, data: { id, source, content } }: ResultEvent) => {
      if (surfaceOp !== 'append' || source?.kind !== 'user' || !source.rpcId || !resultRequest.test(source.rpcId))
        return null
      const part = content?.length === 1 && content[0]
      return part && part.type === 'text' && part.text?.startsWith('[pstack-result] ')
        ? { id, role: 'start', exclusive: true }
        : null
    },
  },
  start: () => null,
  update: () => null,
  buildViewNode: () => null,
}

interface Approval {
  id: string
  taskIds: string[]
  status: string
  kind: string
  authority?: string
  dismissed?: boolean
  question: string
  answer?: string
}
type SnapshotAction = 'cancel-rollback' | 'rollback' | 'keep-files'
interface Task {
  memberId?: string
  generation?: number
  priority?: number
  queuePosition?: number
  deliveries?: { state: string, checks: string[], output?: {file: string, digest: string} }[]
  job?: string
  model?: string
  boardWait?: {from: string[]}
  id: string
  title: string
  mode?: string
  phase?: string
  status: string
  role?: string
  clarifying?: boolean
  revision?: number
  paused?: boolean
  held?: string[]
  snapshot?: { id: string; count: number; state: 'saved' | 'pending' | 'conflict'; issue?: string }
  checkpoint?: { at: number; evidence: string; hold: boolean }
  timeline?: unknown[]
  activity?: unknown[]
  retriedBy?: string
  sessionId?: string
  outcome?: string
  plan?: string
  progress?: string
  error?: string
  report?: { stages?: { name: string; verdict: 'PASS' | 'BLOCKED' | 'ISSUES'; evidence: string }[] }
  remoteDiscovery?: {
    status: 'discovered' | 'workspaces' | 'unavailable' | 'no-online-host' | 'workspace-lookup-failed'
  }
  taskType?: 'development' | 'test' | 'review' | 'research' | 'diagnosis'
  capabilities?: { isolatedShell: boolean; remoteInventory?: boolean; manifests?: string[] }
  writeScopes: string[]
  dependencies?: string[]
  blockers?: string[]
  checks?: { id?: string; output?: string; suite: string; passed: boolean }[]
  tokens?: number
  stageUsage?: {
    rounds: number
    models?: number
    tools?: number
    inputTokens?: number
    cacheReadTokens?: number
    cacheWriteTokens?: number
    outputTokens?: number
  }
  priorRounds?: number
  roundLimit?: number
  recovery?: { remaining: number }
  resource?: unknown
  interfaces?: unknown
  result?: unknown
  verificationId?: string
}
export interface Goal {
  parallel?: boolean
  routes?: string[]
  board?: BoardPost[]
  advisory?: boolean
  answered?: boolean
  id: string
  title: string
  revision: number
  status: string
  sessionId?: string
  approvals: Approval[]
  tasks: Task[]
  taskOnly?: boolean
  acceptanceLevel?: 'L0' | 'L1' | 'L2' | 'L3'
  productVerdict?: string
  l1Failure?: { reason: string; gaps?: { path: string; from: number; to: number }[]; criteria?: string[] }
  original?: string
  criteria: string[]
  createdAt?: number
  updatedAt?: number
  usage?: { buckets?: { intake?: number }; total?: number; incomplete?: boolean }
}
function optionalCounts(data: Record<string, unknown>, names: string[]) {
  return names.every(
    (key) => data[key] === undefined || (Number.isSafeInteger(data[key]) && Number(data[key]) >= 0),
  )
}
function validFailure(value: unknown) {
  return (
    isRecord(value) &&
    typeof value.reason === 'string' &&
    (value.criteria === undefined || strings(value.criteria)) &&
    (value.gaps === undefined ||
      (Array.isArray(value.gaps) &&
        value.gaps.every(
          (row: unknown) =>
            isRecord(row) &&
            typeof row.path === 'string' &&
            Number.isSafeInteger(row.from) &&
            Number.isSafeInteger(row.to),
        )))
  )
}
function validUsage(value: unknown) {
  return (
    isRecord(value) &&
    optionalCounts(value, ['total']) &&
    (value.incomplete === undefined || typeof value.incomplete === 'boolean') &&
    (value.buckets === undefined || (isRecord(value.buckets) && optionalCounts(value.buckets, ['intake'])))
  )
}
function validStageUsage(value: unknown) {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.rounds) &&
    optionalCounts(value, [
      'models',
      'tools',
      'inputTokens',
      'cacheReadTokens',
      'cacheWriteTokens',
      'outputTokens',
    ])
  )
}
function isGoal(goal: unknown): goal is Goal {
  if (
    !isRecord(goal) ||
    typeof goal.id !== 'string' ||
    (goal.routes !== undefined && !strings(goal.routes)) ||
    (goal.board !== undefined && (!Array.isArray(goal.board) || !goal.board.every(p =>
      isRecord(p) && strings(p.to) && typeof p.message === 'string' && typeof p.from === 'string' &&
      typeof p.kind === 'string' && optionalStrings(p,['checkId']) && Number.isSafeInteger(p.seq) &&
      Number.isSafeInteger(p.at) && Number.isSafeInteger(p.revision)))) ||
    !Number.isSafeInteger(goal.revision) ||
    typeof goal.title !== 'string' ||
    typeof goal.status !== 'string' ||
    !optionalStrings(goal, ['sessionId', 'original', 'acceptanceLevel', 'productVerdict']) ||
    (goal.taskOnly !== undefined && typeof goal.taskOnly !== 'boolean') ||
    (goal.acceptanceLevel !== undefined &&
      goal.acceptanceLevel !== 'L0' &&
      goal.acceptanceLevel !== 'L1' &&
      goal.acceptanceLevel !== 'L2' &&
      goal.acceptanceLevel !== 'L3') ||
    !optionalCounts(goal, ['createdAt', 'updatedAt']) ||
    (goal.l1Failure !== undefined && !validFailure(goal.l1Failure)) ||
    (goal.usage !== undefined && !validUsage(goal.usage)) ||
    !strings(goal.criteria)
  )
    return false
  if (
    !Array.isArray(goal.approvals) ||
    !goal.approvals.every(
      (approval: unknown) =>
        isRecord(approval) &&
        typeof approval.id === 'string' &&
        typeof approval.question === 'string' &&
        typeof approval.status === 'string' &&
        typeof approval.kind === 'string' &&
        optionalStrings(approval, ['answer']) &&
        (approval.dismissed === undefined || typeof approval.dismissed === 'boolean') &&
        (approval.authority === undefined ||
          approval.authority === 'user' ||
          approval.authority === 'parent') &&
        strings(approval.taskIds),
    )
  )
    return false
  return (
    Array.isArray(goal.tasks) &&
    goal.tasks.every(
      (task: unknown) =>
        isRecord(task) &&
        typeof task.id === 'string' &&
        typeof task.status === 'string' &&
        strings(task.writeScopes) &&
        typeof task.title === 'string' &&
        (task.boardWait === undefined || (isRecord(task.boardWait) && strings(task.boardWait.from))) &&
        optionalStrings(task, [
          'job', 'model',
          'mode',
          'sessionId',
          'phase',
          'role',
          'plan',
          'progress',
          'error',
          'retriedBy',
          'outcome',
          'verificationId',
        ]) &&
        optionalCounts(task, ['revision', 'tokens', 'priorRounds', 'roundLimit']) &&
        (task.paused === undefined || typeof task.paused === 'boolean') &&
        (task.held === undefined || strings(task.held)) &&
        (task.snapshot === undefined ||
          (isRecord(task.snapshot) && typeof task.snapshot.id === 'string' && !!task.snapshot.id &&
            Number.isSafeInteger(task.snapshot.count) && Number(task.snapshot.count) >= 0 &&
            (task.snapshot.state === 'saved' || task.snapshot.state === 'pending' || task.snapshot.state === 'conflict') &&
            optionalStrings(task.snapshot, ['issue']))) &&
        (task.checkpoint === undefined ||
          (isRecord(task.checkpoint) && typeof task.checkpoint.evidence === 'string' &&
            typeof task.checkpoint.hold === 'boolean' && Number.isFinite(task.checkpoint.at))) &&
        (task.stageUsage === undefined || validStageUsage(task.stageUsage)) &&
        (task.recovery === undefined ||
          (isRecord(task.recovery) && Number.isSafeInteger(task.recovery.remaining))) &&
        (task.remoteDiscovery === undefined ||
          (isRecord(task.remoteDiscovery) &&
            typeof task.remoteDiscovery.status === 'string' &&
            ['discovered', 'workspaces', 'unavailable', 'no-online-host', 'workspace-lookup-failed'].includes(
              task.remoteDiscovery.status,
            ))) &&
        (task.taskType === undefined ||
          (typeof task.taskType === 'string' &&
            ['development', 'test', 'review', 'research', 'diagnosis'].includes(task.taskType))) &&
        (task.dependencies == null || strings(task.dependencies)) &&
        (task.blockers == null || strings(task.blockers)) &&
        (task.capabilities == null ||
          (isRecord(task.capabilities) &&
            typeof task.capabilities.isolatedShell === 'boolean' &&
            (task.capabilities.remoteInventory === undefined || typeof task.capabilities.remoteInventory === 'boolean') &&
            (task.capabilities.manifests == null || strings(task.capabilities.manifests)))) &&
        (task.checks == null ||
          (Array.isArray(task.checks) &&
            task.checks.every(
              (check: unknown) =>
                isRecord(check) && optionalStrings(check,['id','output']) && typeof check.suite === 'string' && typeof check.passed === 'boolean',
            ))) &&
        (task.report == null ||
          (isRecord(task.report) &&
            (task.report.stages == null ||
              (Array.isArray(task.report.stages) &&
                task.report.stages.every(
                  (stage: unknown) =>
                    isRecord(stage) &&
                    (stage.verdict === 'PASS' || stage.verdict === 'ISSUES' || stage.verdict === 'BLOCKED') &&
                    typeof stage.name === 'string' &&
                    typeof stage.evidence === 'string',
                ))))),
    )
  )
}

interface StopState {
  pausedOnly?: boolean
  pending?: boolean
  visible?: boolean
  error?: string
}

let workspace: Workspace | undefined
type Workspace = { openSession(id: string): void }
export function setWorkspace(value?: Workspace) {
  workspace = value
}
const goalLabels: Record<string, string> = {
  paused: '已暂停',
  dispatched: '已派发',
  developing: '执行中',
  approval: '阻塞 · 待审批',
  repair: '修复中',
  acceptance: '整体验收',
  waiting: '等待输入',
  answered: '工作会话已回答',
  verified: '验收通过',
  cancelled: '已取消',
  design: '方案设计',
  implementation: '已授权执行',
  resources: '资源排队',
  parked: '已挂起',
  completed: '已结束',
  queued: '排队中',
  starting: '启动中',
  failed: '执行失败',
  reported: '已报告',
}

async function postGoalAction(
  session: string,
  action: string,
  fields?: { goalId: string; revision: number },
) {
  const res = await fetch(BASE + '/goals', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-pstack-action': 'task-center' },
    body: JSON.stringify({ session, action, ...fields }),
  })
  const data = await responseBody(res)
  if (!res.ok || data.ok === false) throw new Error(data.reason || '操作失败')
  const confirmed =
    action === 'stop-all'
      ? strings(data.paused)
      : action === 'reopen'
        ? data.pending === true
        : data.goalId === fields?.goalId && typeof data.status === 'string' && !!data.status
  if (!confirmed) throw new Error('操作结果未确认，请核对任务状态。')
}

// The two input slots mount independently. Reuse the mode poll and keep
// the pending guard while the DSH approval card replaces the composer.
const stopStates = new Map<string, StopState>(),
  stopListeners = new Set<(id: string) => void>()
export function updateStop(session: string, patch: StopState) {
  const state = { ...stopStates.get(session), ...patch }
  if (state.visible || state.pending) stopStates.set(session, state)
  else stopStates.delete(session)
  for (const listener of stopListeners) listener(session)
}
export function StopAll({ sessionId }: { sessionId: string }) {
  const [, refresh] = React.useState(0)
  React.useEffect(() => {
    const listener = (id: string) => {
      if (id === sessionId) refresh((n) => n + 1)
    }
    stopListeners.add(listener)
    listener(sessionId)
    return () => {
      stopListeners.delete(listener)
    }
  }, [sessionId])
  const state = stopStates.get(sessionId)
  if (!state?.visible) return null
  async function stop() {
    const current = stopStates.get(sessionId)
    if (!current?.visible || current.pending || current.pausedOnly) return
    updateStop(sessionId, { pending: true, error: '' })
    try {
      await postGoalAction(sessionId, 'stop-all')
      updateStop(sessionId, { pending: false })
    } catch (err) {
      updateStop(sessionId, { pending: false, error: errorMessage(err) })
    }
  }
  const hint = state.pending
    ? '等待 DSH 确认'
    : state.pausedOnly
      ? '任务已暂停，可在任务中心恢复'
      : '暂停当前会话的全部后台任务'
  return (
    <button
      type="button"
      className="pstack-stop-all"
      data-pstack-stop-all=""
      title={state.error || hint}
      aria-label={'StopAll · ' + hint}
      aria-busy={!!state.pending}
      disabled={!!state.pending || !!state.pausedOnly}
      onClick={stop}
    >
      <span aria-hidden={true} style={{ width: 9, height: 9, borderRadius: 2, background: 'currentColor' }} />
      {state.error ? <span role="alert">StopAll 失败</span> : 'StopAll'}
    </button>
  )
}

export function TaskCenter({ session }: { session: string }) {
  const [goals, setGoals] = React.useState<Goal[]>([])
  const [pollError, setPollError] = React.useState('')
  const [actionError, setActionError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [filter, setFilter] = React.useState('all')
  const [draft, setDraft] = React.useState<Record<string, string>>({})
  const [confirmation, setConfirmation] = React.useState<{ key: string; action: SnapshotAction } | null>(null)
  const [version, refresh] = React.useState(0)
  React.useEffect(() => {
    const abort = new AbortController()
    let timer: number | undefined
    async function load() {
      try {
        const { response: res, data } = await fetchBody(
          BASE + '/goals?session=' + encodeURIComponent(session),
          {
            cache: 'no-store',
            signal: abort.signal,
          },
          10000,
        )
        if (!res.ok || data.ok === false || !Array.isArray(data.goals) || !data.goals.every(isGoal))
          throw new Error(data?.reason || '任务列表不完整')
        if (!abort.signal.aborted) {
          setGoals(data.goals)
          // A successful poll clears only its own transient error; an
          // unresolved action error stays until a later action replaces it.
          setPollError('')
        }
      } catch (err) {
        if (!abort.signal.aborted) setPollError(errorMessage(err))
      }
      if (!abort.signal.aborted) timer = setTimeout(load, 3000)
    }
    load()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [session, version])
  async function act(goal: Goal, action: string, fields: object) {
    setConfirmation(null)
    setBusy(true)
    setActionError('')
    try {
      await postGoalAction(session, action, { goalId: goal.id, revision: goal.revision, ...fields })
      refresh((v) => v + 1)
    } catch (err) {
      setActionError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const button = (title: string, click: () => void, selected?: boolean) => (
    <button
      key={title}
      type="button"
      disabled={busy}
      onClick={click}
      style={{
        padding: '4px 8px',
        margin: '4px 4px 0 0',
        color: 'inherit',
        cursor: 'pointer',
        border: '1px solid #8885',
        borderRadius: 6,
        background: selected ? '#33976955' : 'transparent',
        fontSize: 12,
      }}
    >
      {title}
    </button>
  )
  const input = (id: string, placeholder: string) => (
    <input
      placeholder={placeholder}
      aria-label={placeholder}
      style={{ ...S.field, width: '100%', marginTop: 6 }}
      value={draft[id] || ''}
      onChange={(e) => setDraft({ ...draft, [id]: e.target.value })}
    />
  )
  function question(goal: Goal, a: Approval) {
    return (
      <div key={a.id} style={{ ...S.muted, marginTop: 6 }}>
        {a.taskIds.join(' · ')}
        {' · '}
        {a.authority === 'parent'
          ? '等待父会话协调'
          : a.dismissed
            ? button(a.kind === 'question' ? '未收到有效答复，重新打开提问' : '重新打开 DSH 审批',
                () => act(goal, 'reopen', { approvalId: a.id }))
            : a.kind === 'upgrade'
              ? '等待 DSH 审批开启 /pstack'
              : '等待在 DSH 中答复'}
      </div>
    )
  }
  function turns(goal: Goal) {
    const current: React.ReactNode[] = [],
      history: React.ReactNode[] = []
    for (const t of goal.tasks) {
      const old = t.retriedBy || (t.revision != null && t.revision !== goal.revision)
      ;(old ? history : current).push(row(goal, t, old))
    }
    if (history.length)
      current.push(
        h(
          'details',
          { key: 'history', style: { marginTop: 6 } },
          <summary style={{ cursor: 'pointer' }}>{'历史轮次 · ' + history.length}</summary>,
          ...history.reverse(),
        ),
      )
    return current
  }
  function row(goal: Goal, t: Task, old: string | boolean) {
    const action = (name: string) => act(goal, name, { taskId: t.id })
    const live = !['failed', 'completed', 'cancelled'].includes(t.status)
    const awaiting = live && goal.approvals.some((a) => a.status === 'pending' && a.taskIds.includes(t.id))
    const snapshot = t.snapshot
    const pending = live && snapshot?.state === 'pending'
    const canRestore = t.status === 'failed' || t.status === 'cancelled'
    // A poll can change the task or its snapshot between the two clicks.
    const key = JSON.stringify([session, goal.id, goal.revision, t.id, t.revision, t.status, old,
      snapshot?.id, snapshot?.count, snapshot?.state])
    const confirm = confirmation?.key === key ? confirmation.action : undefined
    const ask = (name: SnapshotAction) => setConfirmation({ key, action: name })
    return (
      <details key={t.id} style={{ marginTop: 6 }}>
        <summary style={{ cursor: 'pointer' }}>
          {t.memberId && <strong>{t.memberId} · v{t.revision} · {t.queuePosition ? '待办第 ' + t.queuePosition + ' 项 · 优先级 ' + (t.priority ?? 0) : t.generation ? '会话 ' + t.generation : '待领取'} · </strong>}
          {t.id +
            (t.title === goal.title ? '' : ' · ' + t.title) +
            ' · ' +
            (t.mode ?? '—') +
            ' · ' +
            (awaiting
              ? goalLabels.approval
              : live && t.paused
                ? t.checkpoint ? (t.checkpoint.hold ? '已保存 · 持有写权' : '已保存 · 已让权') : '已暂停'
                : {
                    partial: '部分完成',
                    issues: t.status === 'completed' ? '已完成 · 发现问题' : '执行失败 · 发现问题',
                    failed: '执行失败',
                  }[t.outcome ?? ''] ||
                  goalLabels[t.status] ||
                  goalLabels[t.phase ?? ''] ||
                  t.status)}
          {snapshot?.state === 'conflict' ? ' · 回滚冲突' : null}
        </summary>
        {t.deliveries?.map((event, index) => <div key={index} style={S.muted}>
          {({ submitted: '局部交付，待集成', verified: '已验证', superseded: '已失效', waiting: '等待', 'integration-failed': '集成未通过' } as Record<string,string>)[event.state] ?? goalLabels[event.state] ?? event.state}
          {event.output && ' · ' + event.output.file + ' @ ' + event.output.digest.slice(0,12)}
          {event.checks.length > 0 && ' · ' + event.checks.join(', ')}
        </div>)}
        <div style={S.muted}>
          {t.plan} {t.progress || ''} {t.error || ''}
        </div>
        {t.paused && t.checkpoint && <div>{t.checkpoint.evidence}</div>}
        {!!t.held?.length && <div>{'持有写权 · ' + t.held.join(', ')}</div>}
        {t.role === 'analyst' && <div>{t.clarifying ? '需求澄清与方案' : '只读技术分析'}</div>}
        {!!t.dependencies?.length && <div>{'前置任务 · ' + t.dependencies.join(', ')}</div>}
        {t.role === 'acceptance' && (
          <div>{t.sessionId && t.sessionId === goal.sessionId ? '同会话只读验收' : '独立验收'}</div>
        )}
        {t.report?.stages?.map((stage) => (
          <div key={stage.name} style={S.muted}>
            {stage.name}
            {' · '}
            {{ PASS: '通过', BLOCKED: '未完成', ISSUES: '发现问题' }[stage.verdict]}
            {' · '}
            {stage.evidence}
          </div>
        ))}
        {t.remoteDiscovery && (
          <div style={S.muted}>
            {'远程查询 · '}
            {
              {
                discovered: '已发现主机',
                workspaces: '已查询工作区',
                unavailable: '查询失败',
                'no-online-host': '无在线主机',
                'workspace-lookup-failed': '工作区查询失败',
              }[t.remoteDiscovery.status]
            }
          </div>
        )}
        {t.taskType && (
          <div style={S.muted}>
            {'任务类型 · '}
            {
              { development: '开发', test: '测试', review: '审查', research: '调研', diagnosis: '排查' }[
                t.taskType
              ]
            }
          </div>
        )}
        {t.capabilities && (
          <div style={S.muted}>
            {'隔离执行 '}
            {t.capabilities.isolatedShell ? '已检测到' : '不可用'}
            {' · 远程主机列表 '}
            {t.capabilities.remoteInventory ? '已注册' : '未检测到'}
            {' · '}
            {t.capabilities.manifests?.join('、') || '未识别项目入口'}（权限以宿主为准）
          </div>
        )}
        <div>
          {'写入范围 '}
          {t.writeScopes.join(', ') || '无'}
          {t.blockers?.length ? ' 等待 ' + t.blockers.join(', ') : ''}
        </div>
        <div>
          {'测试 '}
          {(t.checks || []).map((c) => c.suite + (c.passed ? ' ✓' : ' ×')).join(' · ')}
          {' · '}
          {t.tokens != null ? runCount(t.tokens) + ' Tokens' : live ? '用量统计中' : '未记录用量'}
        </div>
        {t.stageUsage && (
          <div style={S.muted}>
            {t.role === 'acceptance'
              ? '验收 ' +
                ((t.priorRounds ?? 0) + (t.stageUsage.rounds ?? 0)) +
                '/' +
                (t.roundLimit || '不限') +
                ' 轮 · '
              : ''}
            {'模型 '}
            {t.stageUsage.models}
            {' 次 · 工具 '}
            {t.stageUsage.tools}
            {' 次'}
            {t.stageUsage.inputTokens != null &&
              ' · 非缓存输入 ' +
                runCount(t.stageUsage.inputTokens) +
                ' · 缓存读取 ' +
                runCount(t.stageUsage.cacheReadTokens) +
                ' · 缓存写入 ' +
                runCount(t.stageUsage.cacheWriteTokens) +
                ' · 输出 ' +
                runCount(t.stageUsage.outputTokens)}
          </div>
        )}
        {t.sessionId &&
          t.sessionId !== goal.sessionId &&
          (workspace?.openSession
            ? button('打开会话', () => t.sessionId && workspace?.openSession(t.sessionId))
            : t.sessionId)}
        {live && !pending && button(t.paused ? '恢复' : '暂停', () => action(t.paused ? 'resume' : 'pause'))}
        {live && !pending && t.paused && t.checkpoint?.hold && button('释放写权', () => action('release'))}
        {live && !pending && button(snapshot ? '取消并保留修改' : '取消', () => action('cancel'))}
        {snapshot && (
          <div style={{ marginTop: 6 }}>
            <div style={S.muted}>
              {'已保存 ' + snapshot.count + ' 个文件的快照。仅覆盖受管文件操作，Bash 等外部命令的修改可能无法回滚。'}
            </div>
            {pending && <div role="status">正在等待任务停止并回滚。</div>}
            {!live && snapshot.state === 'pending' && <div role="status">回滚尚未完成，可重试。</div>}
            {snapshot.issue && <div role="alert" style={{ color: '#da7755' }}>{snapshot.issue}</div>}
            {confirm ? (
              <div role="group" aria-label="确认快照操作">
                <div>
                  {confirm === 'keep-files'
                    ? '保留当前文件并永久丢弃本任务的快照？此后无法再用这些快照恢复文件。'
                    : (confirm === 'cancel-rollback' ? '取消本任务并' : '') +
                      '恢复到本任务首次写入前的状态？本任务新建的文件也会被移除。'}
                </div>
                {button('返回', () => setConfirmation(null))}
                {button(confirm === 'keep-files' ? '确认丢弃快照' : confirm === 'cancel-rollback' ? '确认取消并回滚' : '确认回滚',
                  () => act(goal, confirm, { taskId: t.id, snapshotId: snapshot.id }))}
              </div>
            ) : (
              <div>
                {live && !old && !pending && button('取消并回滚', () => ask('cancel-rollback'))}
                {canRestore && button(snapshot.state === 'saved' ? '回滚' : '重试回滚', () => ask('rollback'))}
                {canRestore && button('保留文件并丢弃快照', () => ask('keep-files'))}
              </div>
            )}
          </div>
        )}
        {!old && (t.recovery?.remaining ?? 0) > 0 && button('重试', () => action('retry'))}
        <details>
          <summary>资源与验证证据</summary>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11 }}>
            {JSON.stringify(
              {
                resource: t.resource,
                timeline: t.timeline,
                activity: t.activity,
                interfaces: t.interfaces,
                checks: t.checks,
                report: t.report,
                result: t.result,
                review: t.verificationId,
              },
              null,
              2,
            )}
          </pre>
        </details>
      </details>
    )
  }
  return h(
    'section',
    {
      'aria-label': '任务中心',
      style: { padding: 8, whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.55 },
    },
    <strong>{'任务与审批中心 · ' + goals.length}</strong>,
    h(
      'div',
      null,
      ...Object.entries({
        all: '全部',
        paused: '已暂停',
        approval: '阻塞（待审批）',
        failed: '执行失败',
        answered: '已回答',
        verified: '验收通过',
      }).map(([key, label]) => button(label, () => setFilter(key), key === filter)),
    ),
    (pollError || actionError) && (
      <div role="alert" style={{ color: '#da7755' }}>
        {pollError || actionError}
      </div>
    ),
    ...goals
      .slice()
      .reverse()
      .filter((g) => filter === 'all' || g.status === filter)
      .map((g) =>
        h(
          'article',
          { key: g.id, style: { borderTop: '1px solid #8884', marginTop: 10, paddingTop: 8 } },
          <strong>
            {g.id +
              ' · ' +
              g.title +
              ' · ' +
              (g.taskOnly && !g.acceptanceLevel ? '任务级验收 · ' : g.acceptanceLevel && !g.advisory
                ? { L0: 'L0 自然交付', L1: 'L1 自检与程序校验', L2: 'L2 重点验收', L3: 'L3 严格验收' }[g.acceptanceLevel] + ' · '
                : '') +
              (g.answered && g.status === 'verified'
                ? '工作会话已回答'
                : g.advisory && g.status === 'verified'
                ? '方案已交付'
                : g.status === 'verified' && g.productVerdict === 'PARTIAL'
                ? '报告已验收 · 部分完成'
                : g.status === 'verified' && g.productVerdict === 'ISSUES'
                  ? '报告已验收 · 发现问题'
                  : goalLabels[g.status] || g.status)}
          </strong>,
          g.sessionId && (
            <div style={S.muted} title={g.sessionId}>
              {workspace?.openSession
                ? button('打开会话', () => g.sessionId && workspace?.openSession(g.sessionId))
                : g.sessionId}
            </div>
          ),
          ...g.approvals.filter((a) => a.status === 'pending').map((a) => question(g, a)),
          g.parallel && <Board key={session + g.id + g.revision} goal={g} busy={busy} act={(action,fields)=>act(g,action,fields)} />,
          ...turns(g),
          h(
            'details',
            null,
            <summary>{'需求与审批记录 · v' + g.revision}</summary>,
            g.l1Failure &&
              h(
                'div',
                { style: S.muted },
                'L1 转入独立验收 · ',
                g.l1Failure.reason,
                ...(g.l1Failure.gaps ?? []).map((row) => ' · ' + row.path + ':' + row.from + '–' + row.to),
                g.l1Failure.criteria?.length ? ' · ' + g.l1Failure.criteria.join(', ') : '',
              ),
            <div>{g.original}</div>,
            <div>{g.criteria.join(' · ')}</div>,
            <div>
              {'接单 ' +
                runCount(g.usage?.buckets?.intake) +
                ' · 合计 ' +
                runCount(g.usage?.total) +
                ' Tokens' +
                (g.usage?.incomplete ? '（部分记录）' : '') +
                ' · ' +
                (g.updatedAt != null && g.createdAt != null
                  ? Math.round((g.updatedAt - g.createdAt) / 1000)
                  : '—') +
                ' 秒'}
            </div>,
            ...g.approvals.map((a) => <div key={a.id}>{a.question + ' · ' + (a.answer || a.status)}</div>),
            g.status !== 'cancelled' &&
              h(
                'div',
                null,
                input(g.id, '追加或修改需求'),
                g.tasks.some(t => t.role === 'analyst') &&
                  button('交给分析会话更新需求', () => act(g, 'amend', { prompt: draft[g.id] })),
                ...g.tasks
                  .filter((t) => t.revision === g.revision && !t.retriedBy && t.role !== 'acceptance' &&
                    !(t.role === 'analyst' && t.status === 'completed'))
                  .map((t) =>
                    button('更新 ' + t.id, () => act(g, 'revise', { prompt: draft[g.id], taskIds: [t.id] })),
                  ),
                !['answered', 'verified', 'cancelled'].includes(g.status) &&
                  button('取消整个需求', () => act(g, 'cancel-goal', {})),
              ),
          ),
        ),
      ),
  )
}
