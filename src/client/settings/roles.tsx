import { fetchBody } from '../http'
import { hasModelFields } from './draft'
import { BASE, React, errorMessage } from '../host'
import { S } from '../styles'
import { ROLES, splitRoute as split } from '../../shared/models.mjs'
import type { Editable, Change } from './types'
import type { Catalogue } from './catalogue'
import type { Inventory } from './cli'

interface RoleProps extends Editable {
  catalogue: Catalogue
  inventory: Inventory
  effortsFor(route: string | null): string[]
  suggestion: { controller: AbortController | null }
  suggesting: boolean
  setSuggesting: Change<boolean>
  setSave: Change<string>
}
export function modelRoles({
  draft,
  setDraft,
  inventory,
  catalogue,
  effortsFor,
  suggestion,
  suggesting,
  setSuggesting,
  setSave,
}: RoleProps) {
  const { discoveryErrors, providers, modelsOf } = catalogue
  const { cliOptions } = inventory
  const setRole = (role: string, provider: string, model: string) => {
    const value = provider === '' || model === '' ? 'inherit' : `${provider}/${model}`
    setDraft({ ...draft, models: { ...draft.models, [role]: value } })
  }

  const roleRows = ROLES.filter((role) => role.shape === 'single').map(({ key: role, label: name, hint: why }) => {
    const current = draft.models[role] ?? 'inherit'
    const isCli = current.startsWith('cli:')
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
          disabled={provider === '' || isCli}
          onChange={(event) => setRole(role, provider, event.target.value)}
        >
          {provider === '' || isCli
            ? [
                <option key="" value="">
                  —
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
          disabled={provider === '' || isCli}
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
        title="由当前默认模型综合全部已配置模型与 CLI，填写模型分工、推理等级、模型池和验证 CLI，不保存"
        disabled={suggesting}
        onClick={async () => {
          if (suggestion.controller) return
          const controller = new AbortController()
          suggestion.controller = controller
          setSuggesting(true)
          try {
            const { response, data } = await fetchBody(
              `${BASE}/recommend`,
              {
                method: 'POST',
                credentials: 'same-origin',
                signal: controller.signal,
              },
              120000,
            )
            if (controller.signal.aborted) return
            if (!response.ok || data?.ok !== true || !hasModelFields(data.recommendation)) {
              throw new Error(data?.reason ?? `HTTP ${response.status}`)
            }
            const plan = data.recommendation
            setDraft((previous) =>
              previous !== draft
                ? previous
                : {
                    ...previous,
                    models: { ...previous.models, ...(plan.models ?? {}) },
                    efforts: { ...previous.efforts, ...(plan.efforts ?? {}) },
                    pools: { ...previous.pools, ...(plan.pools ?? {}) },
                    ...(!previous.verificationModel && typeof plan.verificationCli === 'string'
                      ? { verificationCli: plan.verificationCli }
                      : {}),
                  },
            )
            setSave('idle')
          } catch (error) {
            if (!controller.signal.aborted) setSave(`error:评估失败 ${String(errorMessage(error))}`)
          } finally {
            suggestion.controller = null
            setSuggesting(false)
          }
        }}
      >
        {suggesting ? '评估中…' : '推荐'}
      </button>
    </div>,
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
