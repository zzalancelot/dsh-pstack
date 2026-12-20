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
  firstInstruction: string
  continueInstruction: string
  preview?: { name: string; chars: number }[]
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
    strings(Object.values(value.policies)) &&
    typeof value.firstInstruction === 'string' &&
    typeof value.continueInstruction === 'string' &&
    (value.isolation == null ||
      (isRecord(value.isolation) &&
        strings(value.isolation.tools) &&
        typeof value.isolation.status === 'string')) &&
    (value.preview === undefined ||
      (Array.isArray(value.preview) &&
        value.preview.every(
          (row: unknown) => isRecord(row) && typeof row.name === 'string' && typeof row.chars === 'number',
        )))
  )
}

export function CapabilityPanel({ generation }: { generation: boolean }) {
  const [inventory, setInventory] = React.useState<Inventory | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [preview, setPreview] = React.useState(false)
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
  const rows = inventory?.rows || []
  const counts = (kind: string) => rows.filter((r) => r.kind === kind).length
  const full = { gridColumn: '1 / -1', minWidth: 0 } as const
  const note = { ...full, ...S.muted, overflowWrap: 'anywhere' } as const
  return (
    <details style={full} onToggle={(e) => setOpen(e.currentTarget.open)}>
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
            {Object.entries(inventory.policies).map(([category, mode]) => (
              <label key={category} className="pstack-settings-grid" style={{ ...S.grid, ...full }}>
                <span className="pstack-setting-label" style={S.name}>
                  {labels[category] ?? category}
                  <span style={S.muted}> · {rows.filter((r) => r.kind === 'tool' && r.category === category).length}</span>
                </span>
                <select
                  style={{ ...S.field, ...S.wide }}
                  value={mode}
                  disabled={busy}
                  onChange={(e) => inspect({ category, mode: e.target.value })}
                >
                  <option value="on-demand">按需申请</option>
                  <option value="automatic">授权后自动加载</option>
                  <option value="disabled">不加载</option>
                </select>
              </label>
            ))}
            <div style={note}>选择后自动保存，从下一次工具捕获开始生效。</div>
            <div style={full}>
              <button type="button" style={S.ghost} aria-expanded={preview} onClick={() => setPreview(!preview)}>
                {preview ? '收起启动提示词' : '查看启动提示词'}
              </button>
            </div>
            {preview && (
              <>
                <pre style={{ ...full, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>
                  {inventory.firstInstruction + '\n\n' + inventory.continueInstruction}
                </pre>
                <div style={note}>
                  {inventory.preview
                    ? '最近首轮系统提示段（不含任务正文） ' +
                      (inventory.preview.map((s) => s.name + ' (' + s.chars + ')').join('、') || '无')
                    : '尚无本次运行的启动记录'}
                </div>
              </>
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
