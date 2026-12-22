import { h, React } from '../host'
import { S } from '../styles'
import { ModelName } from '../model'
import { supportsCliModel, validCliModel, routeDisabled, POOLS, splitEffort } from '../../shared/models.mjs'
import type { Editable, Pool, Picker, Change } from './types'
import type { Catalogue } from './catalogue'
import type { Inventory } from './cli'

interface PoolProps extends Editable {
  catalogue: Catalogue
  inventory: Inventory
  poolDialog: Pool | null
  setPoolDialog: Change<Pool | null>
  picker: Record<string, Picker>
  setPicker: Change<Record<string, Picker>>
  effortsFor(route: string | null): string[]
}
export function modelPools({
  draft,
  setDraft,
  catalogue,
  inventory,
  poolDialog,
  setPoolDialog,
  picker,
  setPicker,
  effortsFor,
}: PoolProps) {
  const { providers, modelsOf, modelLabel } = catalogue
  const { cliOptions } = inventory
  // Pool columns share the form grid and one inline picker.
  const poolColumn = ({ key, label }: Pool) => {
    const parts = String(draft.pools?.[key] ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
    const remove = (entry: string) => {
      setDraft({ ...draft, pools: { ...draft.pools, [key]: parts.filter((part) => part !== entry).join(',') } })
    }
    return (
      <div key={`${key}-column`} className="pstack-pool">
        <div>
          <div style={{ fontWeight: 600, fontSize: 13 }}>{label}</div>
        </div>
        {parts.length === 0 ? (
          <div style={{ ...S.muted, fontSize: 13, padding: '4px 0' }}>跟随会话</div>
        ) : (
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
            ...parts.map((entry) => {
              const [route, suffix] = splitEffort(entry)
              const detail = route.startsWith('cli:') && supportsCliModel(route.slice(4))
                ? suffix || inventory.modelHint(route.slice(4)) : suffix
              // Keep model names and removal controls aligned with the selectors.
              return (
                <div
                  key={entry}
                  style={{
                    display: 'flex',
                    alignItems: 'stretch',
                    height: 32,
                    overflow: 'hidden',
                    minWidth: 0,
                    borderRadius: 8,
                    background: 'var(--dsw-alias-bg-layer-2)',
                    border: '1px solid var(--dsw-alias-border-l1)',
                    boxSizing: 'border-box',
                  }}
                >
                  <span
                    style={{
                      flex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      minWidth: 0,
                      padding: '0 8px 0 10px',
                      fontSize: 13,
                    }}
                  >
                    <ModelName label={modelLabel(route)} route={route} />
                    {routeDisabled(draft, route) && <small style={S.muted}>已禁用</small>}
                    {!detail ? null : (
                      <span style={{ ...S.muted, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={detail}>{detail}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    title="从该池移除"
                    style={{
                      border: 0,
                      cursor: 'pointer',
                      font: 'inherit',
                      fontSize: 13,
                      whiteSpace: 'nowrap',
                      padding: '0 10px',
                      flexShrink: 0,
                      color: 'var(--dsw-alias-label-secondary)',
                      background: 'transparent',
                    }}
                    onClick={() => remove(entry)}
                  >
                    移除
                  </button>
                </div>
              )
            }),
          )
        )}
        <button
          type="button"
          style={{ ...S.ghost, height: 32, marginTop: 'auto' }}
          onClick={() => setPoolDialog({ key, label })}
        >
          添加模型
        </button>
      </div>
    )
  }

  const picked = poolDialog ? picker[poolDialog.key] : undefined
  const cliId = picked?.provider?.startsWith('cli:') ? picked.provider.slice(4) : ''
  const cliModel = supportsCliModel(cliId) ? picked?.model?.trim() ?? '' : ''
  const valid = !cliModel || validCliModel(cliModel)
  const poolDialogView =
    poolDialog === null ? null : (
      <div
        key="pool-dialog"
        style={{
          gridColumn: '1 / -1',
          minWidth: 0,
        }}
        role="group"
        aria-label={`添加${poolDialog.label}池模型`}
      >
        <div
          style={{
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            background: 'var(--dsw-alias-bg-layer-1)',
            border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: 12,
            padding: 16,
            color: 'var(--dsw-alias-label-primary)',
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <div style={{ fontWeight: 600 }}>{`向「${poolDialog.label}池」添加模型`}</div>
          <select
            style={{ ...S.field }}
            aria-label="模型池厂商"
            value={(picker[poolDialog.key] ?? {}).provider ?? ''}
            onChange={(event) => {
              const provider = event.target.value
              setPicker({
                ...picker,
                [poolDialog.key]: provider.startsWith('cli:')
                  ? { provider, model: '' }
                  : { provider, model: modelsOf(provider)[0] ?? '' },
              })
            }}
          >
            {[
              <option key="" value="">
                选择厂商
              </option>,
              ...providers.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              )),
              cliOptions(),
            ]}
          </select>
          {cliId ? (
            supportsCliModel(cliId) ? (
              <div>
                <input
                  aria-label="模型池 CLI 模型"
                  style={{ ...S.field, width: '100%' }}
                  value={picked?.model ?? ''}
                  aria-invalid={!valid}
                  placeholder={`模型 ID，留空使用 ${inventory.modelHint(cliId)}`}
                  onChange={event => setPicker({ ...picker, [poolDialog.key]: { ...picked, model: event.target.value } })}
                />
                {!valid && <small role="alert">请填写单个模型 ID。</small>}
              </div>
            ) : <span style={S.muted}>由 CLI 决定模型</span>
          ) : (
            <select
              style={S.field}
              aria-label="模型池模型"
              value={picked?.model ?? ''}
              disabled={!picked?.provider}
              onChange={event => setPicker({ ...picker, [poolDialog.key]: { ...picked, model: event.target.value } })}
            >
              {!picked?.provider ? <option value="">选择模型</option> : modelsOf(picked.provider).map(id => (
                <option key={id} value={id}>{id}</option>
              ))}
            </select>
          )}
          {!cliId && (
            <select
              style={S.field}
              aria-label="模型池推理等级"
              value={picked?.effort ?? ''}
              disabled={!picked?.provider}
              onChange={event => setPicker({ ...picker, [poolDialog.key]: { ...picked, effort: event.target.value } })}
            >
              <option value="">推理强度：默认</option>
              {effortsFor(picked?.provider && picked.model ? `${picked.provider}/${picked.model}` : null).map(id => (
                <option key={id} value={id}>{id}</option>
              ))}
            </select>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={S.ghost} onClick={() => setPoolDialog(null)}>
              取消
            </button>
            <button
              type="button"
              style={S.primary}
              disabled={!valid}
              onClick={() => {
                const picked = picker[poolDialog.key] ?? {}
                const base = (picked.provider ?? '').startsWith('cli:')
                  ? picked.provider
                  : picked.provider === undefined ||
                      picked.model === undefined ||
                      picked.provider === '' ||
                      picked.model === ''
                    ? ''
                    : `${picked.provider}/${picked.model}`
                if (!base || !valid) return
                const suffix = cliId ? cliModel : picked.effort
                const route = suffix ? `${base}@${suffix}` : base
                const parts = String(draft.pools?.[poolDialog.key] ?? '')
                  .split(',')
                  .map((part) => part.trim())
                  .filter(Boolean)
                if (!parts.includes(route)) {
                  setDraft({ ...draft, pools: { ...draft.pools, [poolDialog.key]: [...parts, route].join(',') } })
                }
                setPoolDialog(null)
              }}
            >
              添加
            </button>
          </div>
        </div>
      </div>
    )

  return [
    <div style={S.divider} />,
    <div style={S.sectionTitle}>多模型池</div>,
    <div style={{ ...S.intro, marginBottom: 0 }}>未添加模型时跟随会话。</div>,
    h('div', { className: 'pstack-pools' }, ...POOLS.map(poolColumn)),
    poolDialogView,
  ]
}
