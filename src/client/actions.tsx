import { responseBody, optionalStrings } from './http'
import { isRecord } from '../shared/contracts.mjs'
import { BASE, errorMessage, React, ReactDOM, h } from './host'

interface ActionsProps {
  sessionId?: string
  session?: { sessionId?: string; id?: string }
  useInput?<T>(select: (value: { draft?: string }) => T): T
  inputActions?: { setDraft(value: string): void; submit(): void }
}
interface Action {
  id: string
  label: string
  confirm?: boolean
  scope?: string
  description?: string
  kind?: 'skill' | 'prompt' | 'command' | 'remote-package'
  skill?: string
  prompt?: string
  command?: string
}
function isAction(action: unknown): action is Action {
  return (
    isRecord(action) &&
    typeof action.id === 'string' &&
    typeof action.label === 'string' &&
    (action.confirm === undefined || typeof action.confirm === 'boolean') &&
    (action.scope === undefined || action.scope === 'workspace' || action.scope === 'global') &&
    optionalStrings(action, ['description', 'command', 'skill', 'prompt']) &&
    (action.kind === 'skill'
      ? typeof action.skill === 'string'
      : action.kind === 'prompt'
        ? typeof action.prompt === 'string'
        : action.kind === undefined || action.kind === 'command' || action.kind === 'remote-package')
  )
}

interface ActionResult {
  action: Action
  status: 'running' | 'error' | 'success' | 'failed'
  exitCode?: number
  aborted?: boolean
  timedOut?: boolean
  durationMs?: number
  error?: string
  stdout?: string
  stderr?: string
}

/**
 * Project-local actions, read from `pstack.actions.json` in the current
 * workspace. The host executes commands; this component only offers the
 * click target and shows the captured output.
 */
export function ProjectActionsDock(props: ActionsProps) {
  const sessionId =
    typeof props.sessionId === 'string'
      ? props.sessionId
      : typeof props.session?.sessionId === 'string'
        ? props.session.sessionId
        : typeof props.session?.id === 'string'
          ? props.session.id
          : ''
  const [state, setState] = React.useState<{ sessionId: string; status: string; actions: Action[] }>({
    sessionId,
    status: 'loading',
    actions: [],
  })
  const [request] = React.useState({ revision: 0 })
  const [busy, setBusy] = React.useState('')
  const [result, setResult] = React.useState<ActionResult | null>(null)
  const inputActions = props.inputActions
  const currentDraft =
    typeof props.useInput === 'function'
      ? props.useInput((input) => (typeof input?.draft === 'string' ? input.draft : ''))
      : ''

  React.useEffect(() => {
    setBusy('')
    setResult(null)
    if (!sessionId) {
      setState({ sessionId, status: 'ready', actions: [] })
      return undefined
    }
    let alive = true
    const controller = new AbortController()
    let inFlight = false
    let pollTimer: number | null = null
    const win = typeof window !== 'undefined' ? window : null
    const doc = typeof document !== 'undefined' ? document : null

    const load = async (initial: boolean) => {
      if (inFlight) return
      inFlight = true
      if (initial) setState({ sessionId, status: 'loading', actions: [] })
      try {
        const response = await fetch(`${BASE}/actions?session=${encodeURIComponent(sessionId)}`, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        })
        const data = await responseBody(response)
        if (!response.ok || data?.ok !== true) throw new Error(data?.reason || `HTTP ${response.status}`)
        if (!alive) return
        setState({
          sessionId,
          status: 'ready',
          actions: Array.isArray(data.actions) ? data.actions.filter(isAction) : [],
        })
      } catch (error) {
        if (!alive) return
        // A transient failure must not blank a row the user can already see.
        setState((previous) =>
          previous.status === 'ready' ? previous : { sessionId, status: 'error', actions: [] },
        )
      } finally {
        inFlight = false
        if (alive && pollTimer === null) {
          pollTimer = setTimeout(() => {
            pollTimer = null
            void load(false)
          }, 2000)
        }
      }
    }

    const refresh = () => {
      void load(false)
    }
    const onVisibility = () => {
      if (doc?.visibilityState !== 'hidden') refresh()
    }
    win?.addEventListener?.('focus', refresh)
    doc?.addEventListener?.('visibilitychange', onVisibility)
    void load(true)

    return () => {
      alive = false
      request.revision++
      controller.abort()
      if (pollTimer !== null) clearTimeout(pollTimer)
      win?.removeEventListener?.('focus', refresh)
      doc?.removeEventListener?.('visibilitychange', onVisibility)
    }
  }, [sessionId])

  const actions =
    state.sessionId === sessionId && state.status === 'ready' && Array.isArray(state.actions) ? state.actions : []

  if (!sessionId || actions.length === 0) return null

  const runAction = async (action: Action) => {
    if (busy) return
    if (action.confirm === true) {
      const ok =
        typeof window !== 'undefined' && typeof window.confirm === 'function'
          ? window.confirm(`运行「${action.label}」？\n\n${action.command || action.description || ''}`)
          : false
      if (!ok) return
    }
    const revision = ++request.revision
    setBusy(action.id)
    setResult({ action, status: 'running' })
    try {
      const response = await fetch(`${BASE}/actions/run`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          session: sessionId,
          id: action.id,
          confirmed: action.confirm === true,
          scope: action.scope ?? 'workspace',
        }),
      })
      const data = await responseBody(response)
      if (request.revision !== revision) return
      if (!response.ok || data?.ok !== true) {
        setResult({ action, status: 'error', error: data?.reason || `HTTP ${response.status}` })
        return
      }
      const payload = data.result
      if (
        !isRecord(payload) ||
        !optionalStrings(payload, ['stdout', 'stderr', 'error']) ||
        (payload.exitCode != null && !Number.isInteger(payload.exitCode)) ||
        (payload.durationMs !== undefined && !Number.isFinite(payload.durationMs)) ||
        (payload.aborted !== undefined && typeof payload.aborted !== 'boolean') ||
        (payload.timedOut !== undefined && typeof payload.timedOut !== 'boolean')
      )
        throw Error('项目操作返回数据不完整')
      const success = payload.exitCode === 0 && payload.timedOut !== true && payload.aborted !== true
      setResult({ ...payload, action, status: success ? 'success' : 'failed' })
    } catch (error) {
      if (request.revision === revision) setResult({ action, status: 'error', error: errorMessage(error) })
    } finally {
      if (request.revision === revision) setBusy('')
    }
  }

  const sendPrompt = (action: Action) => {
    if (busy) return
    const notices = []
    if (action.confirm === true) notices.push(`发送「${action.label}」？`)
    if (currentDraft.trim() !== '') notices.push('当前输入框已有草稿，发送后会替换草稿。')
    if (notices.length > 0) {
      const ok =
        typeof window !== 'undefined' && typeof window.confirm === 'function'
          ? window.confirm(`${notices.join('\n\n')}\n\n${action.prompt}`)
          : false
      if (!ok) return
    }
    if (typeof inputActions?.setDraft !== 'function' || typeof inputActions?.submit !== 'function') {
      setResult({ action, status: 'error', error: '当前输入框接口不可用。' })
      return
    }
    if (action.prompt === undefined) return
    inputActions.setDraft(action.prompt)
    inputActions.submit()
  }

  const sendSkill = (action: Action) => {
    if (busy) return
    const notices = []
    if (action.confirm === true) notices.push(`调用「${action.label}」？`)
    if (currentDraft.trim() !== '') notices.push('当前输入框已有草稿，发送后会替换草稿。')
    if (notices.length > 0) {
      const ok =
        typeof window !== 'undefined' && typeof window.confirm === 'function'
          ? window.confirm(`${notices.join('\n\n')}\n\n/${action.skill}`)
          : false
      if (!ok) return
    }
    if (typeof inputActions?.setDraft !== 'function' || typeof inputActions?.submit !== 'function') {
      setResult({ action, status: 'error', error: '当前输入框接口不可用。' })
      return
    }
    inputActions.setDraft(`/${action.skill}`)
    inputActions.submit()
  }

  const actionNodes = actions.map((action: Action) => {
    const isGlobal = action.scope === 'global'
    const execution = action.kind === 'skill' ? `/${action.skill}` : action.command || action.prompt || ''
    // Keep description and the concrete command/prompt/skill detail together:
    // a description alone must not hide what the pill actually runs.
    const detail = [action.description, execution].filter(Boolean).join(' · ')
    const title = [
      action.description,
      execution,
      isGlobal ? '全局动作：所有工作区共享，可被本工作区同名、同命令或同 id 的本地动作覆盖。' : '',
    ]
      .filter(Boolean)
      .join('\n')
    return (
      <button
        key={action.id}
        type="button"
        data-pstack-project-action={action.id}
        data-pstack-action-scope={isGlobal ? 'global' : 'workspace'}
        aria-label={`${action.label}：${detail}${isGlobal ? '（全局）' : ''}`}
        title={title}
        disabled={busy !== ''}
        onClick={() =>
          action.kind === 'prompt'
            ? sendPrompt(action)
            : action.kind === 'skill'
              ? sendSkill(action)
              : void runAction(action)
        }
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          height: 28,
          padding: '0 12px',
          border: '1px solid var(--dsw-alias-border-l1)',
          borderRadius: 999,
          background: 'var(--dsw-specific-menu, var(--dsw-alias-bg-layer-2))',
          color: 'var(--dsw-alias-label-primary)',
          boxShadow: 'var(--dsw-elevation-panel)',
          font: 'inherit',
          fontSize: 12,
          lineHeight: '18px',
          whiteSpace: 'nowrap',
          cursor: busy ? 'default' : 'pointer',
          opacity: busy ? 0.6 : 1,
        }}
      >
        {isGlobal ? (
          <span
            aria-hidden={true}
            title="全局动作"
            style={{
              width: 5,
              height: 5,
              borderRadius: '50%',
              flexShrink: 0,
              background: 'var(--dsw-alias-brand-primary, #7daaff)',
            }}
          />
        ) : null}
        {busy === action.id ? `${action.label}…` : action.label}
      </button>
    )
  })

  const panel =
    result === null ? null : (
      <section
        data-testid="pstack-project-action-result"
        aria-label={`项目动作 ${result.action.label}`}
        style={{
          position: 'fixed',
          right: 18,
          bottom: 18,
          zIndex: 1200,
          boxSizing: 'border-box',
          width: 'min(430px, calc(100vw - 36px))',
          maxHeight: '62vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--dsw-specific-menu, var(--dsw-alias-bg-layer-2))',
          color: 'var(--dsw-alias-label-primary)',
          border: '1px solid var(--dsw-alias-border-l1)',
          borderRadius: 'var(--dsw-radius-lg, 12px)',
          boxShadow: 'var(--dsw-elevation-prominent, 0 12px 32px rgba(0,0,0,.22))',
          fontSize: 12,
          lineHeight: '18px',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 12px',
            borderBottom: '1px solid var(--dsw-alias-border-l1)',
          }}
        >
          <strong style={{ flex: '1 1 auto', fontSize: 13, fontWeight: 600 }}>{result.action.label}</strong>
          <span
            role="status"
            style={{
              color:
                result.status === 'success'
                  ? 'var(--dsw-alias-state-success-primary)'
                  : result.status === 'running'
                    ? 'var(--dsw-alias-label-tertiary)'
                    : 'var(--dsw-alias-state-error-primary)',
            }}
          >
            {result.status === 'running'
              ? '运行中…'
              : result.status === 'success'
                ? '完成'
                : result.status === 'failed'
                  ? `未完成${typeof result.exitCode === 'number' ? ` · 退出码 ${result.exitCode}` : ''}`
                  : '失败'}
          </span>
          <button
            type="button"
            aria-label="关闭项目动作输出"
            onClick={() => setResult(null)}
            style={{
              border: 0,
              background: 'transparent',
              color: 'var(--dsw-alias-label-tertiary)',
              cursor: 'pointer',
              font: 'inherit',
              fontSize: 16,
              lineHeight: 1,
              padding: '0 2px',
            }}
          >
            ×
          </button>
        </div>
        {result.status !== 'running' && (
          <div style={{ padding: '8px 12px 0', color: 'var(--dsw-alias-label-tertiary)' }}>
            <code
              style={{
                display: 'block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                background: 'var(--dsw-alias-bg-layer-2)',
                borderRadius: 6,
                padding: '4px 6px',
              }}
            >
              {result.action.command || result.action.prompt || result.action.description || ''}
            </code>
            {typeof result.durationMs === 'number' && (
              <span
                style={{ display: 'block', marginTop: 4 }}
              >{`${(result.durationMs / 1000).toFixed(1)}s${result.timedOut === true ? ' · 超时' : ''}${result.aborted === true ? ' · 已中止' : ''}`}</span>
            )}
          </div>
        )}
        {result.status !== 'running' && (
          <div style={{ minHeight: 0, overflowY: 'auto', padding: '8px 12px 12px' }}>
            {result.status === 'error' || result.error ? (
              <div role="alert" style={{ color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' }}>
                {result.error || '执行失败'}
              </div>
            ) : (
              <pre
                style={{
                  margin: 0,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  fontSize: 11,
                  lineHeight: '17px',
                }}
              >
                {[result.stdout, result.stderr && `[stderr]\n${result.stderr}`].filter(Boolean).join('\n') ||
                  '（无输出）'}
              </pre>
            )}
          </div>
        )}
      </section>
    )

  return h(
    'div',
    {
      'data-testid': 'pstack-project-actions',
      role: 'group',
      'aria-label': '项目快捷动作',
      style: {
        boxSizing: 'border-box',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8,
        alignItems: 'center',
        width:
          'calc(100% - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset))',
        maxWidth:
          'calc(var(--dsh-composer-card-max-width) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset))',
        margin: '0 auto',
        padding: '0 2px',
      },
    },
    ...actionNodes,
    result &&
      ReactDOM &&
      typeof ReactDOM.createPortal === 'function' &&
      typeof document !== 'undefined' &&
      document.body
      ? ReactDOM.createPortal(panel, document.body)
      : panel,
  )
}
