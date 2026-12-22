import { fetchBody } from '../http'
import { isRecord } from '../../shared/contracts.mjs'
import { BASE, React, errorMessage } from '../host'
import { S } from '../styles'
import { routeDisabled, POOLS, ROLES, splitRoute as split } from '../../shared/models.mjs'
import type { Editable, Change, Operation } from './types'
import type { Catalogue } from './catalogue'
import type { Inventory } from './cli'

export type Recommendation = Operation & { pools?: Record<string, string> }

interface RoleProps extends Editable {
  catalogue: Catalogue
  inventory: Inventory
  effortsFor(route: string | null): string[]
  suggestion: { controller: AbortController | null }
  channelsChanged: boolean
  recommendation: Recommendation
  setRecommendation: Change<Recommendation>
}
export function modelRoles({
  draft,
  setDraft,
  inventory,
  catalogue,
  effortsFor,
  suggestion,
  channelsChanged,
  recommendation,
  setRecommendation,
}: RoleProps) {
  const suggesting = recommendation.phase === 'pending'
  const { discoveryErrors, providers, modelsOf } = catalogue
  const { cliOptions } = inventory
  const setRole = (role: string, provider: string, model: string) => {
    const value = provider === '' || model === '' ? 'inherit' : `${provider}/${model}`
    setDraft({ ...draft, models: { ...draft.models, [role]: value } })
  }

  const roleRows = ROLES.filter((role) => role.shape === 'single').map(({ key: role, label: name, hint: why }) => {
    const current = draft.models[role] ?? 'inherit'
    const isCli = current.startsWith('cli:')
    const disabled = routeDisabled(draft, current)
    const [provider, model]: [string, string] =
      current === 'inherit' ? ['', ''] : isCli ? [current, ''] : split(current)
    return (
      <div key={role} className="pstack-role-row">
        <div key={`${role}-label`} style={S.name} title={why}>
          {name}
        </div>
        <select
          key={`${role}-provider`}
          aria-label={`${name}厂商`}
          style={{ ...S.field, ...S.provider }}
          value={provider}
          onChange={(event) => {
            const next = event.target.value
            if (next.startsWith('cli:')) {
              setDraft({ ...draft, models: { ...draft.models, [role]: next } })
              return
            }
            setRole(role, next, modelsOf(next)[0] ?? '')
          }}
        >
          {[
            <option key="" value="">
              跟随会话
            </option>,
            disabled && !isCli ? <option key={provider} value={provider} disabled>{provider}（已禁用）</option> : null,
            ...providers.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            )),
            cliOptions(),
          ]}
        </select>
        <select
          key={`${role}-model`}
          aria-label={`${name}模型`}
          style={{ ...S.field, ...S.model }}
          value={model}
          disabled={provider === '' || isCli || disabled}
          onChange={(event) => setRole(role, provider, event.target.value)}
        >
          {provider === '' || isCli
            ? [
                <option key="" value="">
                  {isCli ? inventory.modelHint(provider.slice(4)) : '—'}
                </option>,
              ]
            : modelsOf(provider).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
        </select>
        <select
          key={`${role}-effort`}
          aria-label={`${name}推理等级`}
          style={{ ...S.field, ...S.effort }}
          value={draft.efforts?.[role] ?? ''}
          disabled={provider === '' || isCli || disabled}
          title="推理等级"
          onChange={(event) => setDraft({ ...draft, efforts: { ...draft.efforts, [role]: event.target.value } })}
        >
          {[
            <option key="" value="">
              {provider === '' || isCli ? '—' : '默认等级'}
            </option>,
            ...(provider === '' || isCli
              ? []
              : effortsFor(`${provider}/${model}`).map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))),
          ]}
        </select>
      </div>
    )
  })

  return [
    <div
      style={{
        ...S.sectionTitle,
        gridColumn: '1 / -1',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <span>模型分工</span>
      <button
        type="button"
        style={{
          ...S.ghost,
          height: 32,
          padding: '0 12px',
          fontSize: 13,
          textTransform: 'none',
          letterSpacing: 0,
        }}
        title="使用 DeepSeek Harness Account 的 Flash 将全部可用模型分入强、中、弱池，仅更新草稿"
        disabled={suggesting || channelsChanged}
        onClick={async () => {
          if (suggestion.controller) return
          const controller = new AbortController()
          suggestion.controller = controller
          setRecommendation({ phase: 'pending' })
          try {
            const { response, data } = await fetchBody(
              `${BASE}/recommend`,
              {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'x-pstack-action': 'recommend' },
                signal: controller.signal,
              },
              120000,
            )
            if (controller.signal.aborted) return
            if (!response.ok || data.ok !== true) throw new Error(data.reason ?? `HTTP ${response.status}`)
            const pools = isRecord(data.recommendation) ? data.recommendation.pools : undefined
            const { strong, medium, weak } = isRecord(pools) ? pools : {}
            if (typeof strong !== 'string' || typeof medium !== 'string' || typeof weak !== 'string') {
              throw new Error('未收到完整的强、中、弱池分类。')
            }
            const next = { ...draft.pools, strong, medium, weak }
            // Flash only classifies native routes. Preserve CLI models and disabled bindings.
            for (const { key } of POOLS) {
              const dormant = (draft.pools[key] ?? '').split(',').filter(route => route.trim().startsWith('cli:') || routeDisabled(draft, route))
              next[key] = [next[key], ...dormant].filter(Boolean).join(',')
            }
            setDraft((previous) => previous !== draft ? previous : { ...previous, pools: next })
            const summary = POOLS.map(({ key, label }) => `${label} ${next[key].split(',').filter(route => route && !route.trim().startsWith('cli:') && !routeDisabled(draft, route)).length}`).join(' · ')
            setRecommendation({ phase: 'done', pools: next, message: `Flash 已填入模型池（${summary}）` })
          } catch (error) {
            if (!controller.signal.aborted) setRecommendation({ phase: 'error', message: `推荐失败。${errorMessage(error)}` })
          } finally {
            suggestion.controller = null
            if (controller.signal.aborted) setRecommendation({ phase: 'idle' })
          }
        }}
      >
        {suggesting ? '分类中…' : '推荐'}
      </button>
    </div>,
    recommendation.message && (!recommendation.pools || recommendation.pools === draft.pools) ? (
      <div
        role={recommendation.phase === 'error' ? 'alert' : 'status'}
        style={{
          ...S.muted,
          gridColumn: '1 / -1',
          ...(recommendation.phase === 'error' ? { color: 'var(--dsw-alias-state-error-primary)' } : {}),
        }}
      >
        {recommendation.message}
      </div>
    ) : null,
    discoveryErrors.length === 0 ? null : (
      <div
        style={{ gridColumn: '1 / -1', color: 'var(--dsw-alias-state-error-primary)', fontSize: 12 }}
      >{`发现失败：${discoveryErrors.map((e) => `${e.provider}（${e.message}）`).join('；')}`}</div>
    ),
    <div className="pstack-role-row pstack-role-head" style={S.muted}>
      <span style={S.name}>角色</span>
      <span style={S.provider}>厂商</span>
      <span style={S.model}>模型</span>
      <span style={S.effort}>推理等级</span>
    </div>,
    ...roleRows,
  ]
}
