import { React } from '../host'
import { S } from '../styles'
import type { Catalogue } from './catalogue'
import type { Inventory } from './cli'
import type { Editable } from './types'

function channelName(provider: string) {
  if (provider === 'deepseek-account') return 'DeepSeek Harness Account'
  if (provider === 'deepseek-official') return 'DeepSeek Harness API'
  return provider
}

export function providerSettings({
  draft,
  setDraft,
  catalogue: { channels },
  inventory: { ids },
  resetChoices,
}: Editable & { catalogue: Catalogue; inventory: Inventory; resetChoices(): void }) {
  const row = (id: string, field: 'disabledProviders' | 'disabledClis') => {
    const cli = field === 'disabledClis'
    const enabled = !draft[field].includes(id)
    const name = cli ? id : channelName(id)
    return (
      <label
        key={field + ':' + id}
        style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 36, cursor: 'pointer' }}
      >
        <input
          type="checkbox"
          aria-label={`启用${cli ? ' CLI' : '渠道'} ${id}`}
          checked={enabled}
          onChange={(event) => {
            const next = new Set(draft[field])
            if (event.target.checked) next.delete(id)
            else next.add(id)
            setDraft({ ...draft, [field]: [...next].sort() })
            resetChoices()
          }}
        />
        <span style={{ overflowWrap: 'anywhere' }}>
          {name}
          {name !== id && <small style={S.muted}>&nbsp; · {id}</small>}
        </span>
        <span style={{ ...S.muted, marginLeft: 'auto', flexShrink: 0 }}>{enabled ? '已启用' : '已禁用'}</span>
      </label>
    )
  }
  return (
    <details style={{ gridColumn: '1 / -1' }}>
      <summary>渠道管理</summary>
      <div style={{ ...S.intro, margin: '8px 0' }}>
        勾选启用，取消勾选禁用。保存后仅在 pStack 中生效，保留路径和已有绑定。
      </div>
      <div style={S.muted}>模型渠道</div>
      {!channels.length && <div style={S.muted}>未发现已配置的渠道。</div>}
      {channels.map(id => row(id, 'disabledProviders'))}
      <div style={{ ...S.muted, marginTop: 10 }}>本地 CLI</div>
      {!ids.length && <div style={S.muted}>未发现本地 CLI。</div>}
      {ids.map(id => row(id, 'disabledClis'))}
    </details>
  )
}
