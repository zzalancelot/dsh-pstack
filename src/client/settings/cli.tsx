import { supportsCliModel, validCliModel } from '../../shared/models.mjs'
import { isRecord } from '../../shared/contracts.mjs'
import { fetchBody } from '../http'
import { BASE, h, React } from '../host'
import { S } from '../styles'
import type { Settings, Draft, CliCheck, CliStatus, Cli, Editable, Change } from './types'

type CliProbe = { requests: Map<string, AbortController> }
export function cliInventory(state: Settings, draft: Draft, cliChecks: Record<string, CliCheck>, savedDisabled: string[] = []) {
  const cliLines = draft.extraClis
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const extraIds = new Set(cliLines.map((line) => line.split('=')[0]))
  const candidates = new Map(
    (state.acp ?? []).filter((cli) => cli.source !== 'extra' || extraIds.has(cli.id)).map((cli) => [cli.id, cli]),
  )
  for (const line of cliLines) {
    const [id = '', ...path] = line.split('=')
    candidates.set(id, { ...candidates.get(id), id, path: path.join('='), source: 'extra' })
  }
  // Keep switches for offline and previously bound CLIs, even after a PATH change.
  const ids = new Set([...candidates.keys(), ...draft.disabledClis, ...savedDisabled])
  if (draft.verificationCli) ids.add(draft.verificationCli)
  for (const value of [...Object.values(draft.models), ...Object.values(draft.pools), ...Object.values(state.config?.additionalModels ?? {})]) {
    for (const part of value.split(',')) {
      const match = /^cli:([\w.-]+)(?:@.*)?$/.exec(part.trim())
      if (match?.[1]) ids.add(match[1])
    }
  }
  function modelHint(id: string) {
    const configured = candidates.get(id)?.defaultModel
    return draft.cliModels[id]?.trim() || (configured ? `CLI 默认（${configured}）` : 'CLI 默认')
  }
  const canCheck = (id: string) => !draft.disabledClis.includes(id) && !savedDisabled.includes(id)
  const cliStatus = (cli: Cli) => {
    const path = draft.cliPaths?.[cli.id]?.trim() || cli.path
    const check = cliChecks[cli.id]?.path === path ? cliChecks[cli.id] : null
    const initial = (state.acp ?? []).find((item) => item.id === cli.id && item.path === path)
    const disabled = draft.disabledClis.includes(cli.id)
    const available = check ? check.status === 'ready' && check.available === true : initial?.available === true
    return {
      ...cli,
      path,
      disabled,
      available: !disabled && available,
      checking: check?.status === 'checking',
      checked: !!check || initial?.checked === true,
      reviewSupported:
        check?.reviewSupported ?? cli.reviewSupported ?? (cli.id === 'codex' || cli.id === 'cursor'),
    }
  }
  const allClis = [...candidates.values()].map(cliStatus)
  const visibleClis = allClis.filter((cli) => !extraIds.has(cli.id))
  const cliOptions = (exclude = '', eligible = (cli: CliStatus) => cli.available) => {
    const choices = allClis.filter((cli) => 'cli:' + cli.id !== exclude)
    return choices.length ? (
      <optgroup key="cli" label="本地 CLI">
        {choices.map((cli) => (
          <option key={cli.id} value={'cli:' + cli.id} disabled={!eligible(cli)}>
            {cli.id + (cli.disabled ? '（已禁用）' : !cli.available ? '（不可用）' : !eligible(cli) ? '（不支持独立评审）' : '')}
          </option>
        ))}
      </optgroup>
    ) : null
  }

  return { cliLines, visibleClis, allClis, cliOptions, candidates, modelHint, ids: [...ids].sort(), canCheck }
}
export type Inventory = ReturnType<typeof cliInventory>
interface CliProps extends Editable {
  inventory: Inventory
  cliProbe: CliProbe
  adding: { id: string; path: string }
  setAdding: Change<CliProps['adding']>
  setCliChecks: Change<Record<string, CliCheck>>
}
export function cliConfiguration({
  draft,
  setDraft,
  inventory,
  cliProbe,
  adding,
  setAdding,
  setCliChecks,
}: CliProps) {
  const { cliLines, visibleClis, allClis, canCheck } = inventory
  const checkCli = async (id: string, path: string | undefined) => {
    if (!canCheck(id)) return
    cliProbe.requests.get(id)?.abort()
    const controller = new AbortController()
    cliProbe.requests.set(id, controller)
    setCliChecks((previous) => ({ ...previous, [id]: { path, status: 'checking' } }))
    try {
      const { response, data } = await fetchBody(
        `${BASE}/cli-check`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, path }),
          signal: controller.signal,
        },
        8000,
      )
      if (
        !response.ok ||
        data.ok !== true ||
        !isRecord(data.cli) ||
        data.cli.id !== id ||
        data.cli?.path !== path ||
        typeof data.cli.available !== 'boolean'
      )
        throw new Error('CLI check failed')
      const { available, reviewSupported } = data.cli
      if (!controller.signal.aborted)
        setCliChecks((previous) => ({
          ...previous,
          [id]: { path, available, reviewSupported: reviewSupported === true, status: 'ready' },
        }))
    } catch {
      if (!controller.signal.aborted)
        setCliChecks((previous) => ({ ...previous, [id]: { path, status: 'error', available: false } }))
    } finally {
      if (cliProbe.requests.get(id) === controller) cliProbe.requests.delete(id)
    }
  }

  return (
    <details style={{ gridColumn: '1 / -1' }}>
      <summary>CLI 配置</summary>
      {h(
        'div',
        { className: 'pstack-settings-grid', style: S.grid },
        ...visibleClis.flatMap((cli) => [
          <div key={`${cli.id}-name`} className="pstack-setting-label" style={S.cliName}>
            <span
              style={S.dot(cli.available)}
              title={cli.disabled ? '已禁用' : cli.checking ? '检查中' : cli.available ? '可用' : '待检查或不可用'}
              aria-label={`${cli.id}${cli.disabled ? '已禁用' : cli.checking ? '检查中' : cli.available ? '可用' : '不可用'}`}
            />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cli.id}</span>
            <span style={S.badge}>
              {{ acp: 'ACP', extra: '自定义', scan: '扫描', override: 'override' }[cli.source] ?? cli.source}
            </span>
          </div>,
          cli.source === 'scan' ? (
            <div
              key={`${cli.id}-path`}
              className="pstack-setting-label"
              style={{
                ...S.cliPath,
                ...S.muted,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {cli.path}
            </div>
          ) : (
            <input
              key={`${cli.id}-input`}
              aria-label={`${cli.id}路径`}
              style={{ ...S.field, ...S.cliPath }}
              placeholder={cli.available ? (cli.path ?? '') : '可执行文件绝对路径'}
              value={draft.cliPaths?.[cli.id] ?? ''}
              onChange={(event) =>
                setDraft({ ...draft, cliPaths: { ...draft.cliPaths, [cli.id]: event.target.value } })
              }
            />
          ),
          <div key={`${cli.id}-action`} style={S.cliAction}>
            <button
              type="button"
              style={S.ghost}
              disabled={cli.checking || !canCheck(cli.id)}
              aria-label={`检查 ${cli.id}`}
              onClick={() => checkCli(cli.id, cli.path)}
            >
              {cli.disabled ? '已禁用' : !canCheck(cli.id) ? '待保存' : cli.checking ? '检查中…' : '检查'}
            </button>
          </div>,
        ]),
        ...cliLines.flatMap((line) => {
          const id = line.split('=')[0] ?? '',
            cli = allClis.find((item) => item.id === id)
          if (!cli) return []
          return [
            <div key={`${id}-extra-name`} className="pstack-setting-label" style={S.cliName}>
              <span
                style={S.dot(cli.available)}
                aria-label={`${id}${cli.disabled ? '已禁用' : cli.checking ? '检查中' : cli.available ? '可用' : '不可用'}`}
              />
              <span style={S.badge}>自定义</span>
              <span>{id}</span>
            </div>,
            <div
              key={`${id}-extra-path`}
              className="pstack-setting-label"
              style={{
                ...S.cliPath,
                ...S.muted,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {cli.path}
            </div>,
            <div key={`${id}-extra-action`} style={{ ...S.cliAction, display: 'flex', gap: 8 }}>
              <button
                type="button"
                style={S.ghost}
                disabled={cli.checking || !canCheck(cli.id)}
                aria-label={`检查 ${id}`}
                onClick={() => checkCli(id, cli.path)}
              >
                {cli.disabled ? '已禁用' : !canCheck(cli.id) ? '待保存' : cli.checking ? '检查中…' : '检查'}
              </button>
              <button
                type="button"
                style={S.ghost}
                aria-label={`移除 ${id}`}
                onClick={() => {
                  cliProbe.requests.get(id)?.abort()
                  setDraft((previous) => ({
                    ...previous,
                    extraClis: previous.extraClis
                      .split('\n')
                      .filter((item) => item.split('=')[0] !== id)
                      .join('\n'),
                    cliPaths: { ...previous.cliPaths, [id]: '' },
                    cliModels: supportsCliModel(id) ? { ...previous.cliModels, [id]: '' } : previous.cliModels,
                    verificationCli: previous.verificationCli === id ? '' : previous.verificationCli,
                  }))
                }}
              >
                移除
              </button>
            </div>,
          ]
        }),
        ...allClis.filter(cli => supportsCliModel(cli.id)).flatMap(cli => {
          const model = draft.cliModels[cli.id] ?? ''
          const invalid = !!model.trim() && !validCliModel(model.trim())
          return [
            <div key={cli.id + '-model-name'} className="pstack-setting-label" style={S.cliName}>
              {cli.id} 模型
            </div>,
            <div key={cli.id + '-model'} style={S.wide}>
              <input
                aria-label={cli.id + ' 指定模型'}
                aria-invalid={invalid}
                style={{ ...S.field, width: '100%' }}
                value={model}
                disabled={cli.disabled}
                placeholder="填写模型 ID，留空跟随 CLI"
                onChange={event => setDraft({ ...draft, cliModels: { ...draft.cliModels, [cli.id]: event.target.value } })}
              />
              <small style={S.muted}>
                {invalid ? '请填写单个模型 ID。' : `CLI 默认模型 · ${cli.defaultModel || '未识别'}`}
              </small>
            </div>,
          ]
        }),
        <input
          style={{ ...S.field, ...S.addName }}
          placeholder="CLI 名称"
          aria-label="CLI 名称"
          value={adding.id}
          onChange={(event) => setAdding({ ...adding, id: event.target.value })}
        />,
        <input
          style={{ ...S.field, ...S.addPath }}
          placeholder="可执行文件绝对路径"
          aria-label="CLI 路径"
          value={adding.path}
          onChange={(event) => setAdding({ ...adding, path: event.target.value })}
        />,
        <div style={S.cliAction}>
          <button
            type="button"
            style={S.ghost}
            onClick={() => {
              const id = adding.id.trim()
              const path = adding.path.trim()
              if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || path === '') return
              setDraft((previous) => ({
                ...previous,
                extraClis: [
                  ...previous.extraClis.split('\n').filter((line) => line.trim() && line.split('=')[0] !== id),
                  `${id}=${path}`,
                ].join('\n'),
                cliPaths: { ...previous.cliPaths, [id]: path },
              }))
              setAdding({ id: '', path: '' })
              checkCli(id, path)
            }}
          >
            添加
          </button>
        </div>,
      )}
    </details>
  )
}
