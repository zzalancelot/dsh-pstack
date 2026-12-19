import { responseBody, strings, optionalStrings } from './http'
import { isRecord } from '../shared/contracts.mjs'
import { BASE, React, h, errorMessage } from './host'
import { S } from './styles'
import { ModelLogo } from './model'

type Block = { type: string; text?: string }
interface HostEvent {
  type: string
  seq: number
  surfaceOp?: string
  data: {
    childId?: string
    callId?: string
    subCallId?: string
    name: string
    arguments: unknown
    content?: Block[]
    isError?: boolean
    chunk: { type: string; name?: string; id?: string; block: { type: string; name?: string; id?: string } }
    message: { source: { callId: string }; content: Block[]; isError?: boolean }
    meta?: { pstackCollaboration?: boolean }
  }
}
interface PanelProps {
  sessionId?: string
  callId?: string
  passive?: boolean
  phase?: string
  block?: { argsRaw?: string; call?: { argsRaw: string }; content?: Block[]; isError?: boolean }
}
interface Projection {
  key: string
  id: string
  state?: PanelProps & { action: string; seq: number }
  start?: { location: unknown }
}
interface Audit {
  status?: string
  verdict?: string
  summary?: string
  message?: string
  reviewer?: string
  findings?: { title: string; evidence: string }[]
  resolved?: { route?: string; status: string }
  actualRoutes?: object
  log?: { ok: boolean; mode: string }
}
interface Agent {
  id: string
  name?: string
  model?: string
  label?: string
  progress?: string
  status: string
  conclusion?: string
  activity: { id: string; name: string; status: string }[]
  stopReason?: 'completed' | 'aborted' | 'error' | 'max-tokens' | 'refusal'
}
interface Group {
  id: string
  title?: string
  workspace?: boolean
  agents: Agent[]
  status: string
  summary?: string
  selected: string[]
  humanChoice?: string
  selectionReason?: string
  choiceAvailable?: boolean
  humanConfirmation?: boolean
  audit?: {
    issues?: { message: string }[]
    fallbackReason?: string
    closeout?: { reviewer: string; verdict: string }
  }
  resourceMetrics?: {
    name: string
    held: number
    capacity: number
    waiting: number
    peak: number
    utilization?: number
  }[]
}

function isGroup(group: unknown, id: string | undefined): group is Group {
  return (
    isRecord(group) &&
    typeof id === 'string' &&
    group.id === id &&
    typeof group.status === 'string' &&
    optionalStrings(group, ['title', 'summary', 'humanChoice', 'selectionReason']) &&
    strings(group.selected) &&
    Array.isArray(group.agents) &&
    group.agents.every(
      (agent: unknown) =>
        isRecord(agent) &&
        typeof agent.id === 'string' &&
        typeof agent.status === 'string' &&
        optionalStrings(agent, ['name', 'label', 'model', 'progress', 'conclusion', 'stopReason']) &&
        Array.isArray(agent.activity) &&
        agent.activity.every(
          (row: unknown) => isRecord(row) && typeof row.name === 'string' && typeof row.status === 'string',
        ),
    ) &&
    (group.resourceMetrics == null ||
      (Array.isArray(group.resourceMetrics) &&
        group.resourceMetrics.every((row: unknown) => isRecord(row) && typeof row.name === 'string'))) &&
    (group.audit == null ||
      (isRecord(group.audit) &&
        (group.audit.issues == null ||
          (Array.isArray(group.audit.issues) &&
            group.audit.issues.every((issue: unknown) => isRecord(issue) && typeof issue.message === 'string')))))
  )
}

function isAudit(value: unknown): value is Audit {
  return (
    isRecord(value) &&
    optionalStrings(value, ['status', 'verdict', 'summary', 'message', 'reviewer']) &&
    (value.findings === undefined ||
      (Array.isArray(value.findings) &&
        value.findings.every(
          (row: unknown) => isRecord(row) && typeof row.title === 'string' && typeof row.evidence === 'string',
        )))
  )
}

const COLLAB_STATUS: Record<string, string> = {
  paused: '已暂停',
  parked: '已挂起',
  queued: '排队中',
  starting: '启动中',
  cancelling: '停止中',
  waiting: '等待输入',
  failed: '失败',
  running: '执行中',
  pending: '等待启动',
  completed: '已完成',
  cancelled: '已取消',
  error: '未完成',
  unknown: '状态待确认',
  'awaiting-summary': '等待汇总',
  interrupted: '本轮已中断',
  exited: '已退出',
  'not-verified': '收尾未验证',
  'awaiting-user': '等待用户选择',
}

export const COLLAB_NODE = 'pstack-collaboration'
let standaloneCollaboration = false
export function setStandalone(value: boolean) {
  standaloneCollaboration = value
}

// Project the existing tool lifecycle into a separate Chat row. No new
// session event or model-facing message is needed to place the panel.
export const collaborationNode = {
  kind: COLLAB_NODE,
  target: 'chat',
  match: {
    'assistant/live-chunk': (event: HostEvent) => {
      const chunk = event.data.chunk
      const call =
        chunk.type === 'tool-call-delta'
          ? chunk
          : chunk.type === 'block-end' && chunk.block.type === 'tool-call'
            ? chunk.block
            : null
      return call?.name === 'pstack_collaboration' ? { id: String(call.id), role: 'start', exclusive: true } : null
    },
    'subagent/catalog': (event: HostEvent) =>
      event.data.childId ? { id: 'auto-' + event.data.childId, role: 'start' } : null,
    'tool/call': (event: HostEvent) => collaborationMatch(event, true),
    'tool/ptc-dispatch-start': (event: HostEvent) => collaborationMatch(event, false),
    'tool/ptc-dispatch': (event: HostEvent) => collaborationMatch(event, false),
    'tool/result': (event: HostEvent) =>
      event.surfaceOp === 'append'
        ? {
            id: String(event.data.message.source.callId),
            role: 'update',
            ...(event.data.meta?.pstackCollaboration === true ? { exclusive: true } : {}),
          }
        : null,
  },
  start: (_context: Projection, { event }: { event: HostEvent }) =>
    event.type === 'assistant/live-chunk' ? { phase: 'preparing' } : collaborationCall(event),
  update: (context: Projection, { event }: { event: HostEvent }) => {
    if (['tool/call', 'tool/ptc-dispatch-start', 'tool/ptc-dispatch'].includes(event.type))
      return collaborationCall(event)
    if (!context.state?.block || event.type !== 'tool/result') return context.state
    return {
      ...context.state,
      phase: 'result',
      block: {
        call: { name: 'pstack_collaboration', argsRaw: context.state.block.argsRaw },
        content: event.data.message.content,
        isError: event.data.message.isError === true,
      },
    }
  },
  buildViewNode: (context: Projection) =>
    !context.start || context.state?.action !== 'start'
      ? null
      : {
          key: context.key,
          id: context.id,
          kind: COLLAB_NODE,
          target: 'chat',
          anchorSeq: context.state.seq,
          location: context.start.location,
          visibility: 'visible',
          groupTree: 'turn',
          data: context.state,
        },
}

function startsWorkspaceTask(data: HostEvent['data']) {
  if (data.name === 'pstack_task_create' || data.name === 'pstack_task_retry') return true
  if (data.name !== 'pstack_task_control') return false
  try {
    const args: unknown = typeof data.arguments === 'string' ? JSON.parse(data.arguments) : data.arguments
    return isRecord(args) && args.action === 'retry'
  } catch {
    return false
  }
}

function collaborationMatch(event: HostEvent, exclusive: boolean) {
  if (startsWorkspaceTask(event.data))
    return { id: 'tasks-' + (event.data.callId ?? event.data.subCallId), role: 'start' }
  if (event.data.name !== 'pstack_collaboration') return null
  try {
    const args: unknown =
      typeof event.data.arguments === 'string' ? JSON.parse(event.data.arguments) : event.data.arguments
    return isRecord(args) && typeof args.action === 'string' && ['start', 'finish', 'cancel'].includes(args.action)
      ? {
          id: String(event.data.callId ?? event.data.subCallId),
          role: 'start',
          ...(exclusive ? { exclusive: true } : {}),
        }
      : null
  } catch {
    return null
  }
}

function collaborationCall(event: HostEvent) {
  if (event.type === 'subagent/catalog' || startsWorkspaceTask(event.data)) {
    const callId =
      event.type === 'subagent/catalog'
        ? 'auto-' + event.data.childId
        : 'tasks-' + (event.data.callId ?? event.data.subCallId)
    return { seq: event.seq, action: 'start', phase: 'start', passive: true, callId }
  }
  const argsRaw =
    typeof event.data.arguments === 'string' ? event.data.arguments : JSON.stringify(event.data.arguments)
  const finished = event.type === 'tool/ptc-dispatch'
  return {
    seq: event.seq,
    callId: String(event.data.callId ?? event.data.subCallId),
    action: readArguments({ argsRaw }).action,
    phase: finished ? 'result' : 'start',
    block: finished
      ? {
          call: { name: event.data.name, argsRaw },
          content: event.data.content ?? [],
          isError: event.data.isError === true,
        }
      : { name: event.data.name, argsRaw },
  }
}

export function CollaborationNode(props: PanelProps & { node: { data: PanelProps } }) {
  return <CollaborationPanel {...props} {...props.node.data} />
}

function readArguments(block: PanelProps['block']) {
  try {
    const raw: unknown = JSON.parse(block?.argsRaw ?? block?.call?.argsRaw ?? '{}')
    if (isRecord(raw))
      return {
        action: typeof raw.action === 'string' ? raw.action : '',
        title: typeof raw.title === 'string' ? raw.title : undefined,
      }
  } catch {
    /* incomplete call */
  }
  return { action: '', title: undefined }
}
export function CollaborationTool(props: PanelProps) {
  const args = readArguments(props.block)
  const unprojectedError = props.phase === 'result' && props.block?.isError && args.action !== 'start'
  return !standaloneCollaboration || unprojectedError ? <CollaborationPanel {...props} /> : null
}

function CollaborationPanel(props: PanelProps) {
  const args = readArguments(props.block)
  const finish = ['finish', 'cancel'].includes(args.action ?? '')
  const groupId = props.callId
  const passive = props.passive === true
  const session = props.sessionId
  const key = `${session ?? ''}:${groupId ?? ''}`
  const [answer, setAnswer] = React.useState<{ key: string; group: Group | null; error: string }>({
    key,
    group: null,
    error: '',
  })
  const [choice, setChoice] = React.useState({ key, pending: false, error: '' })
  const choosing = choice.key === key && choice.pending
  const current = answer.key === key ? answer : { group: null, error: '' }
  const failed = props.phase === 'result' && props.block?.isError
  React.useEffect(() => {
    if (!session || !groupId || finish || failed || props.phase === 'preparing') return
    let alive = true
    let timer: number | undefined,
      misses = 0
    const controller = new AbortController()
    const poll = async () => {
      let done = false
      try {
        const response = await fetch(
          `${BASE}/collaboration?session=${encodeURIComponent(session)}&group=${encodeURIComponent(groupId)}`,
          {
            credentials: 'same-origin',
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
          },
        )
        if (passive && response.status === 404) {
          done = ++misses >= 3
          return
        }
        if (!response.ok)
          throw new Error(
            response.status === 404 ? '等待协作记录，尚未读取到参与者。' : '暂时无法读取协作进度，正在重试。',
          )
        const data = await responseBody(response)
        const group = data.group
        if (data.ok !== true || !isGroup(group, groupId)) throw new Error('协作记录暂不可用，正在重试。')
        if (!alive) return
        setAnswer((previous) =>
          previous.key === key && previous.group?.humanChoice && !group.humanChoice
            ? previous
            : { key, group, error: '' },
        )
        done =
          ['completed', 'not-verified', 'exited', 'interrupted', 'cancelled'].includes(group.status) &&
          !group.agents.some((agent: Agent) => ['running', 'pending'].includes(agent.status))
      } catch (error) {
        if (alive)
          setAnswer((previous) => ({
            key,
            group: previous.key === key ? previous.group : null,
            error:
              isRecord(error) && (error.name === 'AbortError' || error.name === 'TimeoutError')
                ? '连接超时，正在重试。'
                : errorMessage(error),
          }))
      } finally {
        if (alive && !done) timer = setTimeout(poll, 1000)
      }
    }
    poll()
    return () => {
      alive = false
      controller.abort()
      clearTimeout(timer)
    }
  }, [session, groupId, finish, failed, props.phase])
  if (passive && (!current.group || (!current.group.workspace && current.group.agents.length < 2))) return null
  if (failed)
    return (
      <div role="status" style={S.muted}>
        协作面板操作未完成：
        {(props.block?.content ?? [])
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n')}
      </div>
    )
  if (finish) return null // The original panel owns the summary, below its participants.
  const group = current.group
  const small = { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 }
  const body: React.CSSProperties = {
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    lineHeight: 1.6,
    margin: 0,
    fontSize: 13,
  }
  const selectProposal = async (agentId: string) => {
    if (choosing) return
    setChoice({ key, pending: true, error: '' })
    try {
      const response = await fetch(`${BASE}/collaboration/select`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session, group: groupId, agent: agentId }),
        signal: AbortSignal.timeout(10000),
      })
      const data = await responseBody(response)
      const group = data.group
      if (!response.ok || data.ok !== true || !isGroup(group, groupId))
        throw new Error(data.reason ?? '选择未提交，请重试。')
      setAnswer({ key, group, error: '' })
      setChoice({ key, pending: false, error: '' })
    } catch (error) {
      setChoice({ key, pending: false, error: errorMessage(error) })
    }
  }
  return (
    <section
      aria-label={group?.title ?? args.title ?? '多 Agent 协作'}
      style={{
        width: '100%',
        minWidth: 0,
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 10,
        overflow: 'hidden',
        color: 'var(--dsw-alias-label-primary)',
        margin: '10px 0',
      }}
    >
      <details open={true} aria-label={group?.workspace ? '多会话执行' : '多 Agent 讨论'}>
        <summary style={{ padding: '12px 14px', cursor: 'pointer', overflowWrap: 'anywhere' }}>
          <strong
            style={{ fontSize: 13 }}
          >{`${group?.workspace ? '多会话执行' : '多 Agent 讨论'} · ${group?.title ?? args.title ?? '并行协作'}`}</strong>
          <span role="status" style={{ ...small, float: 'right', marginLeft: 12 }}>
            {group?.status !== 'cancelled' && group?.audit?.closeout?.verdict === 'VERIFIED_WITH_DEGRADATION'
              ? '已完成 · 编排降级'
              : group
                ? (COLLAB_STATUS[group.status] ?? '状态待确认')
                : '正在建立面板'}
          </span>
        </summary>
        {current.error ? (
          <p role="status" style={{ ...small, padding: '0 14px' }}>
            {current.error}
          </p>
        ) : null}
        {group?.workspace && group.resourceMetrics?.length
          ? h(
              'div',
              { 'aria-label': '资源调度', style: { ...small, padding: '0 14px 10px', overflowWrap: 'anywhere' } },
              ...group.resourceMetrics.map((pool) => (
                <div
                  key={pool.name}
                >{`${pool.name} · 占用 ${pool.held}/${pool.capacity} · 等待 ${pool.waiting} · 峰值 ${pool.peak} · 利用率 ${pool.utilization == null ? '—' : pool.utilization + '%'}`}</div>
              )),
            )
          : null}
        {!group || group.agents.length === 0 ? (
          <p style={{ ...small, padding: '0 14px 12px', margin: 0 }}>
            {group?.status === 'cancelled' ? '本轮已取消，无参与者，未形成讨论结果。' : '等待 Agent 启动'}
          </p>
        ) : (
          h(
            'div',
            {
              role: 'group',
              'aria-label': '并行参与者',
              tabIndex: 0,
              style: {
                display: 'grid',
                gridAutoFlow: 'column',
                gridAutoColumns: 'minmax(240px, 1fr)',
                overflowX: 'auto',
                alignItems: 'stretch',
              },
            },
            ...group.agents.map((agent, index) => (
              <article
                key={agent.id}
                aria-label={agent.name || '角色待确认'}
                style={{
                  minWidth: 0,
                  borderTop: '1px solid var(--dsw-alias-border-l1)',
                  borderLeft: index ? '1px solid var(--dsw-alias-border-l1)' : undefined,
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
                  <strong
                    style={{
                      minWidth: 0,
                      overflowWrap: 'anywhere',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {agent.model ? <ModelLogo route={agent.model} /> : null}
                    {agent.name || '角色待确认'}
                  </strong>
                  <span style={{ ...small, flexShrink: 0 }}>{COLLAB_STATUS[agent.status] ?? '状态待确认'}</span>
                </div>
                <div style={{ ...small, marginTop: 4, overflowWrap: 'anywhere' }}>
                  {agent.model ||
                    (['running', 'pending'].includes(agent.status) ? '等待模型信息' : '宿主未提供模型信息')}
                </div>
                {agent.stopReason && agent.stopReason !== 'completed' ? (
                  <p style={small}>
                    {{
                      aborted: '任务已取消',
                      error: '执行失败',
                      'max-tokens': '输出达到上限',
                      refusal: '任务被拒绝',
                    }[agent.stopReason] ?? '执行未正常完成'}
                  </p>
                ) : null}
                {agent.label ? <p style={small}>{agent.label}</p> : null}
                {agent.progress ? (
                  <div style={{ marginTop: 12 }}>
                    <div style={small}>公开进展</div>
                    <p style={{ ...body, maxHeight: 220, overflowY: 'auto' }}>{agent.progress}</p>
                  </div>
                ) : null}
                {agent.activity.length
                  ? h(
                      'details',
                      { style: { ...small, marginTop: 12 } },
                      <summary style={{ cursor: 'pointer' }}>工具活动</summary>,
                      ...agent.activity.map((item) => (
                        <div
                          key={item.id}
                          style={{ paddingTop: 4 }}
                        >{`${item.name} · ${COLLAB_STATUS[item.status] ?? item.status}`}</div>
                      )),
                    )
                  : null}
                {agent.conclusion ? (
                  <div style={{ marginTop: 12 }}>
                    <div style={small}>{agent.status === 'completed' ? '结论' : '已返回的部分结果'}</div>
                    <p style={{ ...body, maxHeight: 280, overflowY: 'auto' }}>{agent.conclusion}</p>
                  </div>
                ) : null}
                {group.humanConfirmation && group.status === 'awaiting-user' ? (
                  <div style={{ marginTop: 'auto', paddingTop: 14 }}>
                    <button
                      type="button"
                      style={{ ...S.primary, width: '100%' }}
                      disabled={
                        choosing || !group.choiceAvailable || agent.status !== 'completed' || !agent.conclusion
                      }
                      onClick={() => selectProposal(agent.id)}
                    >
                      {choosing ? '提交选择中…' : '我更倾向这个方案'}
                    </button>
                  </div>
                ) : null}
                {group.selected.includes(agent.id) ? (
                  <div style={{ ...small, marginTop: 10, color: 'var(--dsw-alias-brand-primary)' }}>
                    {group.humanChoice === agent.id ? '用户已选择此方案' : '主 Agent 已选用'}
                  </div>
                ) : null}
              </article>
            )),
          )
        )}
      </details>
      <div style={{ borderTop: '1px solid var(--dsw-alias-border-l1)', padding: '12px 14px' }}>
        <strong style={{ fontSize: 13 }}>{group?.workspace ? '会话进度汇总' : '主 Agent 汇总'}</strong>
        {group?.status === 'awaiting-user' ? (
          <p role="status" style={{ ...body, marginTop: 8 }}>
            {group.choiceAvailable
              ? '请在上方选择更倾向的方案；确认后继续执行。'
              : '当前宿主暂不能提交方案选择，本轮保持等待。'}
          </p>
        ) : null}
        {choice.key === key && choice.error ? (
          <p role="alert" style={{ ...body, marginTop: 8 }}>
            {choice.error}
          </p>
        ) : null}
        {group?.audit?.issues?.length ? (
          <p role="status" style={{ ...body, marginTop: 8 }}>
            编排提示：{group.audit.issues.map((issue) => issue.message).join('；')}
          </p>
        ) : null}
        {group?.audit?.fallbackReason ? (
          <p style={{ ...body, marginTop: 8 }}>{`明确降级：${group.audit.fallbackReason}`}</p>
        ) : null}
        {group?.status !== 'cancelled' && group?.audit?.closeout ? (
          <p
            style={{ ...body, marginTop: 8 }}
          >{`收尾结论：${group.audit.closeout.verdict} · ${group.audit.closeout.reviewer}`}</p>
        ) : null}
        {group?.selectionReason ? (
          <p style={{ ...body, marginTop: 8 }}>{`选择依据：${group.selectionReason}`}</p>
        ) : null}
        <p style={{ ...body, marginTop: 8, ...(!group?.summary ? small : {}) }}>
          {group?.summary ||
            (group?.status === 'interrupted' ? '本轮已中断，尚未形成汇总。' : '等待参与者返回，由主 Agent 汇总。')}
        </p>
      </div>
    </section>
  )
}

export function AuditTool(props: PanelProps & { toolName: string }) {
  const labels: Record<string, string> = {
    pstack_preflight: '会话预检',
    pstack_verify: '独立验证',
    pstack_closeout: '收尾检查',
  }
  const raw = (props.block?.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
  let result: Audit | undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isAudit(parsed)) result = parsed
  } catch {
    /* error text or in-progress */
  }
  return h(
    'div',
    {
      style: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 8,
        padding: 12,
        margin: '8px 0',
        fontSize: 13,
        lineHeight: 1.6,
      },
    },
    <strong>{labels[props.toolName] ?? 'pstack 检查'}</strong>,
    <div role="status">
      {result?.verdict ?? result?.status ?? (props.phase === 'result' ? '检查未完成' : '执行中')}
    </div>,
    <div>{result?.message ?? result?.summary ?? (props.phase === 'result' ? raw : '等待实际执行结果')}</div>,
    result?.reviewer ? <div>{`验证者：${result.reviewer}`}</div> : null,
    result?.resolved ? (
      <div>{`解析结果：${result.resolved.route ?? '无可用路由'} · ${result.resolved.status}`}</div>
    ) : null,
    ...(result?.findings ?? []).map((finding, index) => (
      <p key={index}>{`${finding.title}：${finding.evidence}`}</p>
    )),
    result?.actualRoutes ? (
      <div>{`实际模型：${Object.keys(result.actualRoutes).join('、') || '尚无输出证据'}`}</div>
    ) : null,
    result?.log ? (
      <div>{`日志检查：${result.log.ok ? '通过' : '未通过'} · ${result.log.mode === 'format-only' ? '仅格式，追加历史未验证' : result.log.mode === 'not-required' ? '本次无需日志审计' : '追加历史'}`}</div>
    ) : null,
  )
}
