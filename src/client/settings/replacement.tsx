import { responseBody } from '../http'
import { strings } from './draft'
import { BASE, h, React } from '../host'
import { S } from '../styles'
import { ROLES, POOLS, splitEffort, splitRoute as split } from '../../shared/models.mjs'
import type { Catalogue } from './catalogue'
import type { Inventory } from './cli'
import type { Editable, Change, Replacement, CliStatus, Usage } from './types'

// A CLI pool member's model is part of its identity. Only native routes have an effort.
const memberParts = (value: string): [string, string] => value.startsWith('cli:') ? [value, ''] : splitEffort(value)

type Choices = Record<string, Replacement | null>
interface ReplacementProps extends Editable {
  inventory: Inventory
  catalogue: Catalogue
  replacements: Choices
  setReplacements: Change<Choices>
}
export function modelReplacement({
  draft,
  setDraft,
  inventory,
  catalogue,
  replacements,
  setReplacements,
}: ReplacementProps) {
  const { allClis, cliOptions } = inventory
  const { nativeRoutes, providers, modelsOf, annotations } = catalogue
  // Roles and pools store cli:<id>, while the reviewer stores just the CLI id.
  const reviewRoute = draft.verificationModel || (draft.verificationCli ? 'cli:' + draft.verificationCli : '')
  const used = new Map<string, Usage>()
  const track = (route: string | undefined, label: string, effort?: string) => {
    if (!route || route === 'inherit') return
    const usage: Usage = used.get(route) ?? { labels: new Set(), levels: new Set() }
    used.set(route, usage)
    usage.labels.add(label)
    if (effort) usage.levels.add(effort)
  }
  track(reviewRoute, '独立评审')
  for (const { key, label } of ROLES) track(draft.models[key]?.trim(), label, draft.efforts[key])
  for (const { key, label } of POOLS) {
    for (const member of (draft.pools[key] || '').split(',')) {
      const [route, effort] = memberParts(member.trim())
      track(route, label + '池', effort)
    }
  }

  const chooseReplacement = async (source: string, target: string) => {
    const update = (patch: Replacement | null) => setReplacements((prev) => ({ ...prev, [source]: patch }))
    if (!target) return update(null)
    if (target.startsWith('cli:')) return update({ target, efforts: [] })
    const info = annotations[target]
    if (info?.efforts && !info.error) return update({ target, efforts: info.efforts })
    update({ target })
    let result: Replacement
    try {
      const response = await fetch(BASE + '/efforts?route=' + encodeURIComponent(target), {
        credentials: 'same-origin',
        signal: AbortSignal.timeout(8000),
      })
      const data = await responseBody(response)
      if (!response.ok || !data.ok || !strings(data.efforts)) throw Error()
      result = { target, efforts: data.efforts }
    } catch {
      result = { target, error: '无法读取推理等级，请重新选择。' }
    }
    setReplacements((prev) => (prev[source]?.target === target ? { ...prev, [source]: result } : prev))
  }

  const replaceRoute = (source: string, { target, efforts: supported = [] }: Replacement) => {
    const level = (effort = '') => (supported.includes(effort) ? effort : '')
    const models = { ...draft.models },
      efforts = { ...draft.efforts },
      pools = { ...draft.pools }
    for (const { key } of ROLES) {
      if (models[key]?.trim() !== source) continue
      models[key] = target
      efforts[key] = level(efforts[key] || '')
    }
    for (const { key } of POOLS) {
      const members = (pools[key] || '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
      if (!members.some((part) => memberParts(part)[0] === source)) continue
      pools[key] = [
        ...new Set(
          members.map((part) => {
            const [route, effort] = memberParts(part)
            if (route !== source) return part
            const next = level(effort)
            return next ? target + '@' + next : target
          }),
        ),
      ].join(',')
    }
    const review = target.startsWith('cli:')
      ? { verificationModel: '', verificationCli: target.slice(4) }
      : { verificationModel: target, verificationCli: '' }
    setDraft({ ...draft, models, efforts, pools, ...(reviewRoute === source ? review : {}) })
    setReplacements({})
  }
  const replacementRow = ([source, { labels, levels }]: [string, Usage]) => {
    const choice = replacements[source]
    const target = choice?.target || ''
    const isCli = target.startsWith('cli:')
    const [provider, model]: [string, string] = isCli ? [target, ''] : split(target)
    const alternatives = (name: string) => modelsOf(name).filter((id) => name + '/' + id !== source)
    const eligible = (cli: CliStatus) => cli.available && (source !== reviewRoute || cli.reviewSupported)
    const ready =
      !!choice?.efforts &&
      target !== source &&
      (isCli ? allClis.some((cli) => 'cli:' + cli.id === target && eligible(cli)) : nativeRoutes.includes(target))
    const reset = ready ? [...levels].filter((value) => !choice?.efforts?.includes(value)) : []
    return (
      <div key={source} className="pstack-replace-row">
        <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <div>{source}</div>
          <small style={S.muted}>{[...labels].join(' · ')}</small>
        </div>
        {h(
          'select',
          {
            style: S.field,
            'aria-label': '替换厂商 ' + source,
            value: provider,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
              const next = event.target.value
              return chooseReplacement(
                source,
                !next || next.startsWith('cli:') ? next : next + '/' + alternatives(next)[0],
              )
            },
          },
          <option value="">选择厂商</option>,
          ...providers.map((name) => (
            <option key={name} value={name} disabled={!alternatives(name).length}>
              {name}
            </option>
          )),
          cliOptions(source, eligible),
        )}
        <select
          style={S.field}
          aria-label={'替换模型 ' + source}
          value={model}
          disabled={!provider || isCli}
          onChange={(event) => chooseReplacement(source, provider + '/' + event.target.value)}
        >
          {!provider || isCli ? (
            <option value="">{isCli ? '—' : '选择模型'}</option>
          ) : (
            alternatives(provider).map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))
          )}
        </select>
        <button
          type="button"
          style={S.ghost}
          disabled={!ready}
          aria-label={'应用替换 ' + source}
          onClick={() => ready && choice && replaceRoute(source, choice)}
        >
          替换
        </button>
        {target && (!ready || reset.length > 0) && (
          <small style={{ ...S.muted, gridColumn: '1 / -1' }}>
            {choice?.error ||
              (!ready
                ? isCli
                  ? '请选择可用且支持所列用途的 CLI。'
                  : '读取推理等级…'
                : isCli
                  ? '替换为 CLI 后将清除推理等级。'
                  : '目标模型不支持 ' + reset.join('、') + '，替换后这些等级将使用默认值。')}
          </small>
        )}
      </div>
    )
  }

  return (
    <details style={{ gridColumn: '1 / -1' }}>
      <summary>模型替换</summary>
      {h(
        'div',
        { className: 'pstack-settings-grid', style: S.grid },
        <div style={S.intro}>
          {used.size
            ? '选择厂商和模型，或直接选择本地 CLI。替换会更新所列全部用途，保存后生效。'
            : '独立评审、模型池和模型分工暂未指定模型或 CLI。'}
        </div>,
        ...[...used].map(replacementRow),
      )}
    </details>
  )
}
