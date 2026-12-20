import { isIdlePolicy, maxIdleSteps, type IdlePolicy } from '../shared/tool-idle.mjs'
import { isRecord } from '../shared/contracts.mjs'
import { responseBody, strings } from './http'
import { BASE, React, errorMessage } from './host'
import { S } from './styles'
import { HOST_MODE } from './mode'

interface Inventory {
  rows: { kind: 'skill' | 'tool' | 'prompt'; name: string; category: string; provider?: string; chars: number }[]
  warnings: string[]
  changed: number
  removed: number
  isolation?: { status: string; tools: string[] }
  policies: Record<string, string>
  idle?: IdlePolicy
}

function isInventory(value: unknown): value is Inventory {
  return (
    isRecord(value) &&
    Array.isArray(value.rows) &&
    value.rows.every(
      (row: unknown) =>
        isRecord(row) &&
        ['tool', 'skill', 'prompt'].includes(String(row.kind)) &&
        typeof row.name === 'string' &&
        typeof row.category === 'string' &&
        typeof row.chars === 'number' &&
        (row.provider === undefined || typeof row.provider === 'string'),
    ) &&
    typeof value.changed === 'number' &&
    typeof value.removed === 'number' &&
    strings(value.warnings) &&
    isRecord(value.policies) &&
    (value.idle === undefined || isIdlePolicy(value.idle)) &&
    strings(Object.values(value.policies)) &&
    (value.isolation == null ||
      (isRecord(value.isolation) &&
        strings(value.isolation.tools) &&
        typeof value.isolation.status === 'string'))
  )
}

export function CapabilityPanel({ generation }: { generation: boolean }) {
  const [inventory, setInventory] = React.useState<Inventory | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [open, setOpen] = React.useState(false)
  const [idleOpen, setIdleOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  async function inspect(change = {}) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(BASE + '/capabilities', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-pstack-action': 'capabilities' },
        body: JSON.stringify({ sessionId: HOST_MODE.session, ...change }),
        signal: AbortSignal.timeout(15000),
      })
      const data = await responseBody(response)
      if (!response.ok || data.ok !== true || !isInventory(data))
        throw new Error(data?.reason || '无法读取能力池，请检查 DSH 插件版本')
      if (!data.idle?.enabled) setIdleOpen(false)
      setInventory(data)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  React.useEffect(() => {
    if (open) inspect()
  }, [open, generation])
  const labels: Record<string, string> = {
    'filesystem.read': '文件读取',
    'filesystem.write': '文件修改',
    browser: '浏览器',
    mobile: '移动设备',
    'remote.read': '远程只读',
  }
  const idle = inventory?.idle
  const expanded = !!idle?.enabled && idleOpen
  function idleField(category: string, label: string) {
    if (!idle?.enabled || (category !== 'shell' && inventory?.policies[category] !== 'on-demand')) return null
    const steps: Record<string, number> = idle.steps
    const count = steps[category]
    if (!count) return null
    return (
      <label style={{ ...S.muted, display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
        空闲
        <input
          type="number"
          key={count}
          min={1}
          max={maxIdleSteps}
          step={1}
          disabled={busy}
          aria-label={label + '空闲回收轮数'}
          defaultValue={count}
          style={{ ...S.field, width: 76 }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          onBlur={async (event) => {
            const field = event.currentTarget
            const value = field.valueAsNumber
            field.value = String(count)
            if (!Number.isInteger(value) || value < 1 || value > maxIdleSteps) {
              setError('空闲轮数须为 1 至 ' + maxIdleSteps + ' 的整数')
            } else if (value !== count) {
              await inspect({ idle: { enabled: true, steps: { ...idle.steps, [category]: value } } })
            }
          }}
        />
        轮回收
      </label>
    )
  }
  const rows = inventory?.rows || []
  const counts = (kind: string) => rows.filter((r) => r.kind === kind).length
  const full = { gridColumn: '1 / -1', minWidth: 0 } as const
  const note = { ...full, ...S.muted, overflowWrap: 'anywhere' } as const
  return (
    <details
      style={full}
      onToggle={(e) => {
        setOpen(e.currentTarget.open)
        if (!e.currentTarget.open) setIdleOpen(false)
      }}
    >
      <summary>子会话能力管理</summary>
      <div className="pstack-settings-grid" style={S.grid}>
        <div style={S.intro}>
          本机扫描不调用模型。策略只控制工具展示，不能授予权限。未接入 Full 执行规则的工具仅列入清单。
        </div>
        <div style={{ ...full, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span role="status" style={{ ...S.muted, marginRight: 'auto' }}>
            {inventory &&
              `工具 ${counts('tool')} · 技能 ${counts('skill')} · 提示段 ${counts('prompt')} · 新增或变化 ${inventory.changed} · 移除 ${inventory.removed}`}
          </span>
          <button type="button" style={S.ghost} disabled={busy} onClick={() => inspect()}>
            {busy ? '扫描中…' : '重新扫描'}
          </button>
        </div>
        {error && (
          <div role="alert" style={{ ...note, color: 'var(--dsw-alias-state-error-primary)' }}>
            {error}
          </div>
        )}
        {inventory && (
          <>
            {inventory.isolation && (
              <div role="status" style={note}>
                {inventory.isolation.status === 'filtered'
                  ? '最近一次额外过滤的工具 · '
                  : '最近一次隔离失败的工具 · '}
                {inventory.isolation.tools.join('、')}
              </div>
            )}
            {inventory.warnings.map((warning) => (
              <div key={warning} style={{ ...full, overflowWrap: 'anywhere' }}>
                {warning}
              </div>
            ))}
            {idle && (
              <div style={{ ...full, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    aria-label="自动回收空闲工具"
                    checked={idle.enabled}
                    disabled={busy}
                    onChange={(e) => {
                      if (!e.target.checked) setIdleOpen(false)
                      return inspect({ idle: { ...idle, enabled: e.target.checked } })
                    }}
                  />
                  自动回收空闲工具
                </label>
                <button
                  type="button"
                  aria-label="工具加载与回收设置"
                  aria-expanded={expanded}
                  disabled={!idle.enabled || busy}
                  onClick={() => setIdleOpen(!expanded)}
                  style={{ ...S.ghost, display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}
                >
                  {expanded ? '收起设置' : '展开设置'}
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d={expanded ? 'M4 10L8 6L12 10' : 'M4 6L8 10L12 6'} stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                </button>
              </div>
            )}
            {(!idle || expanded) && (
              <div className="pstack-settings-grid" style={{ ...S.grid, ...full }}>
                {idle && (
                  <div style={note}>
                    每次模型请求计一轮。按需加载的工具组连续未使用时隐藏，再次需要可重新申请。自动加载的工具不回收。
                  </div>
                )}
                {Object.entries(inventory.policies).map(([category, mode]) => {
                  const label = labels[category] ?? category
                  return (
                    <div key={category} className="pstack-settings-grid" style={{ ...S.grid, ...full }}>
                      <span className="pstack-setting-label" style={S.name}>
                        {label}
                        <span style={S.muted}> · {rows.filter((r) => r.kind === 'tool' && r.category === category).length}</span>
                      </span>
                      <div className="pstack-capability-field" style={S.wide}>
                        <select
                          aria-label={label + '加载策略'}
                          style={{ ...S.field, flex: '1 1 156px' }}
                          value={mode}
                          disabled={busy}
                          onChange={(e) => inspect({ category, mode: e.target.value })}
                        >
                          <option value="on-demand">按需申请</option>
                          <option value="automatic">授权后自动加载</option>
                          <option value="disabled">不加载</option>
                        </select>
                        {idleField(category, label)}
                      </div>
                    </div>
                  )
                })}
                {idle?.enabled && (
                  <div className="pstack-settings-grid" style={{ ...S.grid, ...full }}>
                    <span className="pstack-setting-label" style={S.name}>Shell</span>
                    <div className="pstack-capability-field" style={S.wide}>
                      <span style={{ ...S.muted, flex: '1 1 156px' }}>仅适用于原生子会话的 Bash</span>
                      {idleField('shell', 'Shell')}
                    </div>
                  </div>
                )}
                <div style={note}>{idle ? '策略选择后自动保存，轮数按回车或移开焦点保存。' : '策略选择后自动保存。'}</div>
              </div>
            )}
            <input
              type="search"
              value={query}
              placeholder="搜索名称、提供方、分类"
              aria-label="搜索能力"
              onChange={(e) => setQuery(e.target.value)}
              style={{ ...S.field, ...full }}
            />
            <div style={{ ...full, maxHeight: 260, overflow: 'auto', overflowWrap: 'anywhere' }}>
              {rows
                .filter((r) =>
                  [r.name, r.category, r.provider].join(' ').toLowerCase().includes(query.toLowerCase()),
                )
                .map((r, i) => (
                  <div key={i} style={{ padding: '4px 0' }}>
                    {r.name}
                    <div style={S.muted}>
                      {[
                        { tool: '工具', skill: '技能', prompt: '提示段' }[r.kind],
                        r.provider,
                        r.category,
                        r.chars + ' 字符',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                ))}
            </div>
          </>
        )}
      </div>
    </details>
  )
}
