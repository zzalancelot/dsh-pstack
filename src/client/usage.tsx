import { isUsage } from './usage-response'
import { responseBody } from './http'
import { BASE, errorMessage, React, ReactDOM } from './host'

import type { UsageInput, ConversationUsage } from '../shared/usage.mjs'

type Usage = ConversationUsage & { sourceSessionId: string; pstack: boolean }
interface UsageStore {
  data: Usage | null
  error: string
  listeners: Set<() => void>
  running: boolean
  timer: number | null
  controller: AbortController
  generation: number
}
interface Snapshot {
  order: string[]
  nodes: Map<string, { kind: string; data: { closing?: { finalNode?: { messageId: string } }; turn: number } }>
}
interface UsageProps {
  sessionId: string
  messageId?: string
  useProjection?(key: 'tokenUsage'): UsageInput
  useChat?<T>(select: (state: Snapshot) => T): T
}

function formatCompactTokens(value: number) {
  const count = Number.isFinite(value) ? Math.max(0, value) : 0
  if (count < 1000) return String(Math.round(count))
  if (count < 1000000) {
    const scaled = count / 1000
    const rounded = scaled >= 100 ? Math.round(scaled) : Math.round(scaled * 10) / 10
    if (rounded >= 1000) return `${Math.round(count / 100000) / 10}M`
    return `${rounded}K`
  }
  const scaled = count / 1000000
  const rounded = scaled >= 100 ? Math.round(scaled) : Math.round(scaled * 10) / 10
  return `${rounded}M`
}

function formatExactTokens(value: number) {
  const count = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function formatPercent(value: number | null) {
  return value === null || value === undefined ? '—' : `${value}%`
}

function fallbackTotals(usage: UsageInput | undefined) {
  if (!usage || typeof usage !== 'object') return null
  const uncachedInputTokens = Number.isFinite(usage.uncachedInputTokens)
    ? Math.max(0, usage.uncachedInputTokens)
    : 0
  const outputTokens = Number.isFinite(usage.outputTokens) ? Math.max(0, usage.outputTokens) : 0
  const cacheReadTokens = Number.isFinite(usage.cacheReadTokens) ? Math.max(0, usage.cacheReadTokens) : 0
  const cacheWriteTokens = Number.isFinite(usage.cacheWriteTokens) ? Math.max(0, usage.cacheWriteTokens) : 0
  const billedInputTokens = uncachedInputTokens + cacheReadTokens + cacheWriteTokens
  const totalTokens = billedInputTokens + outputTokens
  if (totalTokens <= 0) return null
  const raw = billedInputTokens > 0 ? (cacheReadTokens / billedInputTokens) * 100 : null
  return {
    uncachedInputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    billedInputTokens,
    totalTokens,
    cacheHitPercent:
      raw === null ? null : cacheReadTokens >= billedInputTokens ? 100 : Math.min(99.9, Math.round(raw * 10) / 10),
  }
}

function turnForMessage(snapshot: Snapshot, messageId: string | undefined) {
  if (typeof messageId !== 'string' || messageId === '') return null
  if (!snapshot || !Array.isArray(snapshot.order) || !snapshot.nodes || typeof snapshot.nodes.get !== 'function')
    return null
  for (let index = snapshot.order.length - 1; index >= 0; index--) {
    const id = snapshot.order[index]
    if (id === undefined) continue
    const node = snapshot.nodes.get(id)
    if (node?.kind !== 'turn-tail') continue
    const tail = node.data
    if (tail?.closing?.finalNode?.messageId !== messageId) continue
    return typeof tail.turn === 'number' && Number.isFinite(tail.turn) ? tail.turn : null
  }
  return null
}

const usageStores = new Map<string, UsageStore>()

function usageStoreFor(sessionId: string) {
  let store = usageStores.get(sessionId)
  if (store !== undefined) return store
  store = {
    data: null,
    error: '',
    listeners: new Set(),
    running: false,
    timer: null,
    generation: 0,
    controller: new AbortController(),
  }
  usageStores.set(sessionId, store)
  return store
}

function publishUsage(store: UsageStore) {
  for (const listener of [...store.listeners]) listener()
}

function fetchUsage(store: UsageStore, sessionId: string, generation: number) {
  const load = async () => {
    if (!store.running || store.generation !== generation) return
    try {
      const signal =
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(10000)
          : undefined
      const response = await fetch(`${BASE}/usage?session=${encodeURIComponent(sessionId)}`, {
        credentials: 'same-origin',
        signal: signal ? AbortSignal.any([signal, store.controller.signal]) : store.controller.signal,
      })
      const body = await responseBody(response)
      if (!store.running || store.generation !== generation) return
      if (response.ok && isUsage(body) && body.sessionId === sessionId) {
        store.data = { ...body, sourceSessionId: sessionId }
        store.error = ''
      } else {
        store.error = body?.reason || `HTTP ${response.status}`
      }
    } catch (loadError) {
      if (store.running && store.generation === generation) store.error = errorMessage(loadError)
    } finally {
      if (store.running && store.generation === generation) {
        publishUsage(store)
        store.timer = setTimeout(load, 2000)
      }
    }
  }
  load()
}

function startUsage(sessionId: string) {
  const store = usageStoreFor(sessionId)
  if (store.running) return
  store.running = true
  store.generation += 1
  fetchUsage(store, sessionId, store.generation)
}

function stopUsage(sessionId: string) {
  const store = usageStores.get(sessionId)
  if (store === undefined) return
  usageStores.delete(sessionId)
  store.running = false
  store.controller.abort()
  store.generation += 1
  if (store.timer !== null) {
    clearTimeout(store.timer)
    store.timer = null
  }
}

function useConversationUsage(sessionId: string) {
  const key = typeof sessionId === 'string' && sessionId !== '' ? sessionId : ''
  const [, setRevision] = React.useState(0)
  React.useEffect(() => {
    if (key === '') return undefined
    const store = usageStoreFor(key)
    const listener = () => setRevision((value) => value + 1)
    store.listeners.add(listener)
    startUsage(key)
    return () => {
      store.listeners.delete(listener)
      if (store.listeners.size === 0) stopUsage(key)
    }
  }, [key])
  const store = key === '' ? null : usageStores.get(key)
  const data = store?.data && store.data.sourceSessionId === key ? store.data : null
  return { data, error: store?.error ?? '' }
}

export function ConversationUsagePill(props: UsageProps) {
  const projected = typeof props.useProjection === 'function' ? props.useProjection('tokenUsage') : undefined
  const sessionId = props.sessionId
  const { data, error } = useConversationUsage(sessionId)
  const [open, setOpen] = React.useState(false)

  React.useEffect(() => {
    if (!open) return undefined
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const currentData = data && data.sourceSessionId === sessionId ? data : null
  const apiTotals =
    currentData?.totals && Number.isFinite(currentData.totals.totalTokens) ? currentData.totals : null
  const isFallback = apiTotals === null
  const totals = apiTotals ?? fallbackTotals(projected)
  if (!totals || totals.totalTokens <= 0) return null

  const pillText = isFallback
    ? `当前会话 ${formatCompactTokens(totals.totalTokens)} tok`
    : `${formatCompactTokens(totals.totalTokens)} tok · 缓存命中 ${formatPercent(totals.cacheHitPercent)}`
  const title = isFallback
    ? '全量统计暂不可用，仅显示当前会话 Token 用量'
    : '查看本次对话全部模型与子代理的 Token 用量'
  const icon = (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: 'none' }}
    >
      <ellipse cx={12} cy={5} rx={9} ry={3} />
      <path d="M3 5v14a9 3 0 0 0 18 0V5" />
      <path d="M3 12a9 3 0 0 0 18 0" />
    </svg>
  )
  const pill = (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => setOpen((value) => !value)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        boxSizing: 'border-box',
        height: 'calc(28px + var(--dsh-content-font-delta, 0px))',
        maxWidth: '100%',
        padding: '1px 8px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        background: 'transparent',
        color: open ? 'var(--dsw-alias-label-secondary, #666)' : 'var(--dsw-alias-label-tertiary, #888)',
        fontFamily: 'inherit',
        fontWeight: 'inherit',
        fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 2px)',
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      }}
    >
      {icon}
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{pillText}</span>
    </button>
  )

  let panel = null
  if (open) {
    const row = (label: string, value: string, key: string) => (
      <div key={key} style={{ display: 'contents' }}>
        <dt style={{ color: 'var(--dsw-alias-label-tertiary, #888)' }}>{label}</dt>
        <dd
          style={{
            margin: 0,
            textAlign: 'right',
            color: 'var(--dsw-alias-label-secondary, #555)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {value}
        </dd>
      </div>
    )
    const sectionTitle = (text: string) => (
      <div
        style={{
          margin: '14px 0 6px',
          paddingTop: 10,
          borderTop: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.25))',
          color: 'var(--dsw-alias-label-primary, #222)',
          fontWeight: 500,
          fontSize: 12,
        }}
      >
        {text}
      </div>
    )
    const stats = (
      <dl
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(88px, auto) minmax(0, 1fr)',
          gap: '6px 16px',
          margin: 0,
        }}
      >
        {row('总计', `${formatExactTokens(totals.totalTokens)} tokens`, 'total')}
        {row('缓存命中', formatPercent(totals.cacheHitPercent), 'hit')}
        {row('输入（未缓存）', formatExactTokens(totals.uncachedInputTokens), 'input')}
        {row('缓存读取', formatExactTokens(totals.cacheReadTokens), 'read')}
        {row('缓存写入', formatExactTokens(totals.cacheWriteTokens), 'write')}
        {row('输出', formatExactTokens(totals.outputTokens), 'output')}
      </dl>
    )

    const routes = !isFallback && Array.isArray(currentData?.routes) ? currentData.routes : []
    const routeNodes =
      routes.length === 0
        ? [
            <div key="none" style={{ color: 'var(--dsw-alias-label-tertiary, #888)' }}>
              暂无模型用量
            </div>,
          ]
        : routes.map((route) => (
            <div key={route.route} style={{ padding: '4px 0' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 16,
                  color: 'var(--dsw-alias-label-primary, #222)',
                }}
              >
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {route.route === 'unknown' ? '未标注模型' : route.route}
                </span>
                <span
                  style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}
                >{`${formatCompactTokens(route.totalTokens)} tokens`}</span>
              </div>
              <div
                style={{ color: 'var(--dsw-alias-label-tertiary, #888)', lineHeight: '17px', fontSize: 11 }}
              >{`输入 ${formatExactTokens(route.uncachedInputTokens)} · 缓存读 ${formatExactTokens(route.cacheReadTokens)} · 缓存写 ${formatExactTokens(route.cacheWriteTokens)} · 输出 ${formatExactTokens(route.outputTokens)} · 命中 ${formatPercent(route.cacheHitPercent)}`}</div>
            </div>
          ))

    const sessions =
      !isFallback && Array.isArray(currentData?.sessions)
        ? currentData.sessions.filter((entry) => entry.totalTokens > 0)
        : []
    const sessionNodes =
      sessions.length === 0
        ? [
            <div key="none" style={{ color: 'var(--dsw-alias-label-tertiary, #888)' }}>
              暂无会话用量
            </div>,
          ]
        : sessions.map((entry) => (
            <div key={entry.id} style={{ padding: '4px 0' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 16,
                  color: 'var(--dsw-alias-label-primary, #222)',
                }}
              >
                <span
                  style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}
                >{`${entry.isRoot ? '主会话' : '子代理'} · ${entry.label || entry.id.slice(0, 8)}`}</span>
                <span
                  style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}
                >{`${formatCompactTokens(entry.totalTokens)} tokens`}</span>
              </div>
              <div
                style={{ color: 'var(--dsw-alias-label-tertiary, #888)', lineHeight: '17px', fontSize: 11 }}
              >{`${(entry.routes ?? []).map((route) => (route.route === 'unknown' ? '未标注模型' : route.route)).join(' · ') || '—'} · 命中 ${formatPercent(entry.cacheHitPercent)}`}</div>
            </div>
          ))

    const issues = !isFallback && Array.isArray(currentData?.issues) ? currentData.issues : []
    const warning =
      issues.length > 0 ? (
        <div
          style={{
            marginTop: 10,
            padding: '8px 10px',
            borderRadius: 6,
            background: 'rgba(255,170,0,.12)',
            color: 'var(--dsw-alias-label-secondary, #7a5b00)',
            fontSize: 11,
            lineHeight: '17px',
          }}
        >{`部分统计可能不完整：${issues.map((issue) => issue.message).join('；')}`}</div>
      ) : null

    const meta = isFallback
      ? error
        ? `全量统计暂不可用（${error}），仅显示当前会话`
        : '全量统计暂不可用，仅显示当前会话'
      : `本次对话 · ${currentData?.sessionCount ?? 0} 个会话 · ${currentData?.subagentCount ?? 0} 个子代理`
    panel = (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 1100,
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'center',
          padding: '12px 12px 88px',
        }}
        onClick={() => setOpen(false)}
      >
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.16)' }} />
        <div
          role="dialog"
          aria-label="Token 用量"
          aria-modal="false"
          onClick={(event) => event.stopPropagation()}
          style={{
            position: 'relative',
            width: 'min(560px, calc(100vw - 24px))',
            maxHeight: 'min(72vh, 680px)',
            overflowY: 'auto',
            boxSizing: 'border-box',
            padding: 16,
            borderRadius: 'var(--dsw-radius-lg, 12px)',
            background: 'var(--dsw-specific-menu, var(--dsj-background-menu, #fff))',
            color: 'var(--dsw-alias-label-secondary, #555)',
            boxShadow: 'var(--dsw-elevation-prominent, 0 12px 32px rgba(0,0,0,.22))',
            fontSize: 12,
            lineHeight: '18px',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: 16,
              marginBottom: 4,
            }}
          >
            <strong style={{ color: 'var(--dsw-alias-label-primary, #222)', fontSize: 13 }}>Token 用量</strong>
            <span
              style={{ color: 'var(--dsw-alias-label-primary, #222)', fontVariantNumeric: 'tabular-nums' }}
            >{`${formatExactTokens(totals.totalTokens)} tokens`}</span>
          </div>
          <div style={{ color: 'var(--dsw-alias-label-tertiary, #888)', marginBottom: 10, fontSize: 11 }}>
            {meta}
          </div>
          {stats}
          {sectionTitle('按模型')}
          {routeNodes}
          {sectionTitle('按会话')}
          {sessionNodes}
          {warning}
        </div>
      </div>
    )
  }

  const target = typeof document !== 'undefined' && document.body ? document.body : null
  const renderedPanel =
    panel && ReactDOM && typeof ReactDOM.createPortal === 'function' && target
      ? ReactDOM.createPortal(panel, target)
      : panel
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
      {pill}
      {renderedPanel}
    </span>
  )
}

export function TurnUsagePill(props: UsageProps) {
  const turn =
    typeof props.useChat === 'function'
      ? props.useChat((snapshot) => turnForMessage(snapshot, props.messageId))
      : null
  const sessionId = props.sessionId
  const { data } = useConversationUsage(sessionId)
  const [open, setOpen] = React.useState(false)

  React.useEffect(() => {
    if (!open) return undefined
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const currentData = data && data.sourceSessionId === sessionId ? data : null
  const turnData =
    currentData?.pstack === true && Number.isFinite(turn) && Array.isArray(currentData?.turns)
      ? currentData.turns.find((entry) => entry.turn === turn)
      : null
  if (!turnData || !Number.isFinite(turnData.totalTokens) || turnData.totalTokens <= 0) return null

  const pillText = `本轮 ${formatCompactTokens(turnData.totalTokens)} tok · 缓存命中 ${formatPercent(turnData.cacheHitPercent)}`
  const title = '查看本轮对话全部模型与子代理的 Token 用量'
  const icon = (
    <svg
      width={13}
      height={13}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: 'none' }}
    >
      <ellipse cx={12} cy={5} rx={9} ry={3} />
      <path d="M3 5v14a9 3 0 0 0 18 0V5" />
      <path d="M3 12a9 3 0 0 0 18 0" />
    </svg>
  )
  const pill = (
    <button
      type="button"
      title={title}
      data-pstack-usage-trigger="turn"
      aria-label={title}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => setOpen((value) => !value)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        boxSizing: 'border-box',
        height: 'calc(28px + var(--dsh-content-font-delta, 0px))',
        maxWidth: '100%',
        padding: '4px 6px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        background: 'transparent',
        color: open ? 'var(--dsw-alias-label-secondary, #666)' : 'var(--dsw-alias-label-tertiary, #888)',
        fontFamily: 'inherit',
        fontWeight: 'inherit',
        fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 2px)',
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      }}
    >
      {icon}
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{pillText}</span>
    </button>
  )

  let panel = null
  if (open) {
    const row = (label: string, value: string, key: string) => (
      <div key={key} style={{ display: 'contents' }}>
        <dt style={{ color: 'var(--dsw-alias-label-tertiary, #888)' }}>{label}</dt>
        <dd
          style={{
            margin: 0,
            textAlign: 'right',
            color: 'var(--dsw-alias-label-secondary, #555)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {value}
        </dd>
      </div>
    )
    const sectionTitle = (text: string) => (
      <div
        style={{
          margin: '14px 0 6px',
          paddingTop: 10,
          borderTop: '0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.25))',
          color: 'var(--dsw-alias-label-primary, #222)',
          fontWeight: 500,
          fontSize: 12,
        }}
      >
        {text}
      </div>
    )
    const stats = (
      <dl
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(88px, auto) minmax(0, 1fr)',
          gap: '6px 16px',
          margin: 0,
        }}
      >
        {row('总计', `${formatExactTokens(turnData.totalTokens)} tokens`, 'total')}
        {row('缓存命中', formatPercent(turnData.cacheHitPercent), 'hit')}
        {row('输入（未缓存）', formatExactTokens(turnData.uncachedInputTokens), 'input')}
        {row('缓存读取', formatExactTokens(turnData.cacheReadTokens), 'read')}
        {row('缓存写入', formatExactTokens(turnData.cacheWriteTokens), 'write')}
        {row('输出', formatExactTokens(turnData.outputTokens), 'output')}
      </dl>
    )

    const routes = Array.isArray(turnData.routes) ? turnData.routes : []
    const routeNodes =
      routes.length === 0
        ? [
            <div key="none" style={{ color: 'var(--dsw-alias-label-tertiary, #888)' }}>
              暂无模型用量
            </div>,
          ]
        : routes.map((route) => (
            <div key={route.route} style={{ padding: '4px 0' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 16,
                  color: 'var(--dsw-alias-label-primary, #222)',
                }}
              >
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {route.route === 'unknown' ? '未标注模型' : route.route}
                </span>
                <span
                  style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}
                >{`${formatCompactTokens(route.totalTokens)} tokens`}</span>
              </div>
              <div
                style={{ color: 'var(--dsw-alias-label-tertiary, #888)', lineHeight: '17px', fontSize: 11 }}
              >{`输入 ${formatExactTokens(route.uncachedInputTokens)} · 缓存读 ${formatExactTokens(route.cacheReadTokens)} · 缓存写 ${formatExactTokens(route.cacheWriteTokens)} · 输出 ${formatExactTokens(route.outputTokens)} · 命中 ${formatPercent(route.cacheHitPercent)}`}</div>
            </div>
          ))

    const sessionIds = new Set(Array.isArray(turnData.sessionIds) ? turnData.sessionIds : [])
    const sessions = Array.isArray(currentData?.sessions)
      ? currentData.sessions.filter((entry) => sessionIds.has(entry.id) && entry.totalTokens > 0)
      : []
    const sessionNodes =
      sessions.length === 0
        ? [
            <div key="none" style={{ color: 'var(--dsw-alias-label-tertiary, #888)' }}>
              本轮无子代理用量
            </div>,
          ]
        : sessions.map((entry) => (
            <div key={entry.id} style={{ padding: '4px 0' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 16,
                  color: 'var(--dsw-alias-label-primary, #222)',
                }}
              >
                <span
                  style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}
                >{`子代理 · ${entry.label || entry.id.slice(0, 8)}`}</span>
                <span
                  style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}
                >{`${formatCompactTokens(entry.totalTokens)} tokens`}</span>
              </div>
              <div
                style={{ color: 'var(--dsw-alias-label-tertiary, #888)', lineHeight: '17px', fontSize: 11 }}
              >{`${(entry.routes ?? []).map((route) => (route.route === 'unknown' ? '未标注模型' : route.route)).join(' · ') || '—'} · 命中 ${formatPercent(entry.cacheHitPercent)}`}</div>
            </div>
          ))

    panel = (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 1100,
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'center',
          padding: '12px 12px 88px',
        }}
        onClick={() => setOpen(false)}
      >
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.16)' }} />
        <div
          role="dialog"
          aria-label="本轮 Token 用量"
          aria-modal="false"
          onClick={(event) => event.stopPropagation()}
          style={{
            position: 'relative',
            width: 'min(560px, calc(100vw - 24px))',
            maxHeight: 'min(72vh, 680px)',
            overflowY: 'auto',
            boxSizing: 'border-box',
            padding: 16,
            borderRadius: 'var(--dsw-radius-lg, 12px)',
            background: 'var(--dsw-specific-menu, var(--dsj-background-menu, #fff))',
            color: 'var(--dsw-alias-label-secondary, #555)',
            boxShadow: 'var(--dsw-elevation-prominent, 0 12px 32px rgba(0,0,0,.22))',
            fontSize: 12,
            lineHeight: '18px',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: 16,
              marginBottom: 4,
            }}
          >
            <strong style={{ color: 'var(--dsw-alias-label-primary, #222)', fontSize: 13 }}>
              本轮 Token 用量
            </strong>
            <span
              style={{ color: 'var(--dsw-alias-label-primary, #222)', fontVariantNumeric: 'tabular-nums' }}
            >{`${formatExactTokens(turnData.totalTokens)} tokens`}</span>
          </div>
          <div
            style={{ color: 'var(--dsw-alias-label-tertiary, #888)', marginBottom: 10, fontSize: 11 }}
          >{`第 ${turn} 轮 · ${sessions.length} 个子代理`}</div>
          {stats}
          {sectionTitle('按模型')}
          {routeNodes}
          {sectionTitle('子代理')}
          {sessionNodes}
        </div>
      </div>
    )
  }

  const target = typeof document !== 'undefined' && document.body ? document.body : null
  const renderedPanel =
    panel && ReactDOM && typeof ReactDOM.createPortal === 'function' && target
      ? ReactDOM.createPortal(panel, target)
      : panel
  return (
    <span data-pstack-usage-wrap="turn" style={{ display: 'inline-flex', alignItems: 'center' }}>
      {pill}
      {renderedPanel}
    </span>
  )
}
