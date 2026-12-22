import { cliModelLabel, readCliUsage, routeDisabled } from '../shared/models.mjs'
import { providerSettings } from './settings/providers'
import { responseBody, fetchBody } from './http'
import { isRecord } from '../shared/contracts.mjs'
import { BASE, ROUTE, React, h, errorMessage } from './host'
import { S, SETTINGS_CSS } from './styles'
import { writeGate } from './mode'
import { MODEL_NAME_CSS } from './model'
import { CapabilityPanel } from './capabilities'
import type {
  Draft,
  LoadState,
  Operation,
  CliCheck,
  Replacement,
  Pool,
  Picker,
  Baseline,
  Health,
} from './settings/types'
import { modelCatalogue } from './settings/catalogue'
import { cliConfiguration, cliInventory } from './settings/cli'
import { modelRoles, type Recommendation } from './settings/roles'
import { modelPools } from './settings/pools'
import { modelReplacement } from './settings/replacement'
import { independentReview, collaborationSettings } from './settings/workflow'
import { readDraft, isSettings, strings, settingsDraft, SETTINGS_DRAFT_KEY } from './settings/draft'

export function SettingsCard(props: { view?: string }) {
  const view = props?.view === 'summary' ? 'summary' : 'page'
  const [state, setState] = React.useState<LoadState>({ status: 'loading' })
  const [draft, setDraft] = React.useState<Draft>({
    disabledProviders: [],
    disabledClis: [],
    models: {},
    pools: {},
    efforts: {},
    cliModels: {},
    cliPaths: {},
    verificationModel: '',
    verificationCli: '',
    extraClis: '',
    collaboration: 'gated',
    humanConfirmation: false,
    discussionAgents: 3,
    taskConcurrency: 0,
  })
  const [clear, setClear] = React.useState<Operation>({ phase: 'idle' })
  const clearLedger = async () => {
    if (clear.phase !== 'confirm') return
    setClear({ phase: 'pending' })
    try {
      const response = await fetch(BASE + '/runs/clear', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'x-pstack-action': 'clear-all-runs' },
      })
      const result = await responseBody(response)
      if (!response.ok || result.ok !== true || !Number.isSafeInteger(result.removed)) throw Error()
      setClear({
        phase: 'done',
        message:
          '已清除 ' +
          result.removed +
          ' 条记录' +
          (result.failed ? '，有 ' + result.failed + ' 个文件未能清除' : ''),
      })
    } catch {
      setClear({ phase: 'error', message: '清除失败，请重试。' })
    }
  }
  const [replacements, setReplacements] = React.useState<Record<string, Replacement | null>>({})
  const [effortCache, setEffortCache] = React.useState<Record<string, string[]>>({})
  const [save, setSave] = React.useState('idle')
  const [adding, setAdding] = React.useState({ id: '', path: '' })
  const [cliChecks, setCliChecks] = React.useState<Record<string, CliCheck>>({})
  const [cliProbe] = React.useState({ requests: new Map<string, AbortController>() })
  React.useEffect(
    () => () => {
      for (const controller of cliProbe.requests.values()) controller.abort()
      cliProbe.requests.clear()
    },
    [],
  )
  const [picker, setPicker] = React.useState<Record<string, Picker>>({})
  const [optimization, setOptimization] = React.useState<Operation>({ phase: 'idle' })
  async function optimizeWorkers() {
    setOptimization({ phase: 'pending' })
    try {
      const signal = AbortSignal.timeout(120000)
      const post = (base: string) =>
        fetch(base + '/optimize-workers', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'x-pstack-action': 'optimize-workers' },
          signal,
        })
      // Only a missing route is safe to retry. A lost response may already have cost tokens.
      let response = await post(BASE)
      if (response.status === 404) response = await post('/dsh-pstack')
      if (response.status === 404)
        throw new Error('未找到优化接口（HTTP 404）。请完全退出并重新打开 DSH，确保已加载新版 pstack。')
      if (response.status === 401) throw new Error('DSH 登录已失效，请重新登录。')
      if (response.status === 403) throw new Error('DSH 拒绝了请求，请从本机插件设置页操作。')
      const data = await responseBody(response)
      if (data?.ok === false && data.reason) throw new Error(data.reason)
      if (
        !response.ok ||
        data?.ok !== true ||
        typeof data.route !== 'string' ||
        !data.route ||
        !Number.isInteger(data.count)
      ) {
        throw new Error('优化接口响应异常（HTTP ' + response.status + '），无法确认是否已保存。')
      }
      const usage = readCliUsage(data.cliModel)
      setOptimization({
        phase: 'done',
        message:
          (usage ? cliModelLabel(usage) : data.route) +
          ' 已生成优化方案，选中 ' +
          data.count +
          ' 类提示。新子对话首步不加载工具。' +
          (data.classified ? ' 已分类 ' + data.classified + ' 个工具。' : ''),
      })
    } catch (error) {
      setOptimization({
        phase: 'error',
        message:
          '子对话优化失败。' +
          (isRecord(error) && error.name === 'TimeoutError'
            ? '等待响应超时，无法确认是否已保存。'
            : errorMessage(error)),
      })
    }
  }
  const [recommendation, setRecommendation] = React.useState<Recommendation>({ phase: 'idle' })
  const [suggestion] = React.useState<{ controller: AbortController | null }>({ controller: null })
  const [poolDialog, setPoolDialog] = React.useState<Pool | null>(null)
  const [health, setHealth] = React.useState<Health>({ key: '', checking: false, result: null, error: '' })
  const [baseline, setBaseline] = React.useState<Baseline | null>(null)
  const [reload, setReload] = React.useState(0)
  React.useEffect(() => () => suggestion.controller?.abort(), [draft, reload])
  const [recovery, setRecovery] = React.useState('')
  const [pending] = React.useState(() => ({ saving: false }))
  const dirty = baseline !== null && JSON.stringify(draft) !== JSON.stringify(baseline.draft)

  React.useEffect(() => {
    if (view === 'summary' || state.status !== 'ready' || baseline === null) return
    try {
      if (dirty) window.localStorage.setItem(SETTINGS_DRAFT_KEY, JSON.stringify({ draft, baseline }))
      else window.localStorage.removeItem(SETTINGS_DRAFT_KEY)
    } catch {
      /* browser storage may be disabled; the in-memory draft remains */
    }
    if (!dirty) return
    const leave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener?.('beforeunload', leave)
    return () => window.removeEventListener?.('beforeunload', leave)
  }, [view, state.status, draft, baseline, dirty])

  React.useEffect(() => {
    let alive = true
    // Two mounts exist on the host; the shell only forwards some prefixes, so
    // try the api-prefixed one and fall back to the bare one. A timeout turns
    // a hung request into a visible error instead of a card stuck on 读取中.
    const load = async () => {
      const attempts = [ROUTE, '/dsh-pstack/config']
      let lastError
      for (const url of attempts) {
        try {
          const response = await fetch(url, {
            credentials: 'same-origin',
            signal: AbortSignal.timeout(6000),
          })
          if (!response.ok) {
            lastError = new Error(`${url} → HTTP ${response.status}`)
            continue
          }
          const body: unknown = await responseBody(response)
          if (!isSettings(body)) throw new Error('设置响应异常')
          return body
        } catch (error) {
          lastError = new Error(`${url} → ${errorMessage(error)}`)
        }
      }
      throw lastError ?? new Error('unreachable')
    }
    load()
      .then((data) => {
        if (!alive) return
        setState({ ...data, status: 'ready' })
        setReplacements({})
        setEffortCache({})
        writeGate(data.config?.collaboration ?? 'gated')
        const initial = settingsDraft(data.config)
        const restored = readDraft()
        if (view !== 'summary' && restored?.draft && restored.baseline?.revision && restored.baseline?.draft) {
          setDraft(restored.draft)
          setBaseline(restored.baseline)
          setRecovery(
            restored.baseline.revision === data.revision
              ? '已恢复未保存的草稿。'
              : '已恢复草稿；服务器设置已变化，保存将被阻止。请先核对并重新读取。',
          )
        } else {
          setDraft(initial)
          setBaseline({ draft: initial, revision: data.revision })
          setRecovery('')
        }
      })
      .catch((error) => alive && setState({ status: 'error', error: String(error) }))
    return () => {
      alive = false
    }
  }, [reload])

  const picked = poolDialog && picker[poolDialog.key]
  const routes = new Set(Object.values(draft.models).filter(route => !routeDisabled(draft, route)))
  if (picked?.provider && picked.model) routes.add(picked.provider + '/' + picked.model)
  React.useEffect(() => {
    if (view === 'summary' || state.status !== 'ready') return
    const controller = new AbortController()
    for (const route of routes) {
      if (
        !route.includes('/') ||
        route.startsWith('cli:') ||
        state.annotations?.[route]?.efforts?.length ||
        effortCache[route] !== undefined
      )
        continue
      void fetchBody(
        `${BASE}/efforts?route=${encodeURIComponent(route)}`,
        {
          credentials: 'same-origin',
          signal: controller.signal,
        },
        8000,
      )
        .then(({ response, data }) => {
          if (controller.signal.aborted) return
          const efforts = response.ok && data.ok === true && strings(data.efforts) ? data.efforts : []
          setEffortCache((cache) => ({ ...cache, [route]: efforts }))
        })
        .catch(() => {
          /* optional model metadata */
        })
    }
    return () => controller.abort()
  }, [state, view, JSON.stringify([...routes])])

  if (view === 'summary') {
    const mapped = Object.entries(draft.models).filter(([, value]) => value && value !== 'inherit')
    return <span style={S.muted}>{mapped.length === 0 ? '跟随会话模型' : `已配置 ${mapped.length} 个角色`}</span>
  }
  if (state.status === 'loading') return <div style={S.muted}>读取中…</div>
  if (state.status === 'error')
    return <div style={{ ...S.muted, color: 'var(--dsw-alias-state-error-primary)' }}>{state.error}</div>

  const catalogue = modelCatalogue(state, draft)
  const { annotations, nativeRoutes } = catalogue
  const inventory = cliInventory(state, draft, cliChecks, baseline?.draft.disabledClis)
  const { cliLines } = inventory
  const editor = { draft, setDraft }
  const modelProps = { ...editor, catalogue, inventory }
  const channelsChanged = !!baseline && (
    JSON.stringify(baseline.draft.disabledProviders) !== JSON.stringify(draft.disabledProviders) ||
    JSON.stringify(baseline.draft.disabledClis) !== JSON.stringify(draft.disabledClis)
  )
  const effortsFor = (route: string | null) => {
    if (route === null || route === '') return []
    const annotated = annotations[route]?.efforts
    if (Array.isArray(annotated) && annotated.length > 0) return annotated
    return effortCache[route] ?? []
  }

  const healthInput = {
    disabledClis: draft.disabledClis,
    disabledProviders: draft.disabledProviders,
    models: draft.models,
    pools: draft.pools,
    efforts: draft.efforts,
    cliPaths: draft.cliPaths,
    cliModels: draft.cliModels,
    verificationModel: draft.verificationModel,
    verificationCli: draft.verificationCli,
    extraClis: draft.extraClis,
  }
  const healthKey = JSON.stringify(healthInput)
  const healthResult = health.key === healthKey ? health.result : null
  const healthError = health.key === healthKey ? health.error : ''
  const checkHealth = async () => {
    if (health.checking) return
    setHealth({ key: healthKey, checking: true, result: null, error: '' })
    try {
      const response = await fetch(`${BASE}/health`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: healthKey,
        signal: AbortSignal.timeout(20000),
      })
      const data = await responseBody(response)
      if (
        !response.ok ||
        data.ok !== true ||
        typeof data.available !== 'boolean' ||
        typeof data.message !== 'string'
      )
        throw new Error('检查失败，请重试')
      setHealth({
        key: healthKey,
        checking: false,
        result: { available: data.available, message: data.message },
        error: '',
      })
    } catch {
      setHealth({ key: healthKey, checking: false, result: null, error: '检查失败，请重试' })
    }
  }

  const commit = async () => {
    if (pending.saving || !dirty) return
    pending.saving = true
    setSave('saving')
    const submitted = { ...draft, extraClis: cliLines.join('\n') }
    try {
      const response = await fetch(ROUTE, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...submitted, revision: baseline.revision }),
        signal: AbortSignal.timeout(15000),
      })
      const data = await responseBody(response)
      if (!response.ok || data.ok !== true || typeof data.revision !== 'string' || !data.revision)
        throw new Error(data.reason ?? '保存未确认；草稿已保留，请核对服务器设置。')
      writeGate(submitted.collaboration)
      setBaseline({ draft: submitted, revision: data.revision })
      const issues =
        isRecord(data.authorization) && strings(data.authorization.issues) ? data.authorization.issues : []
      setRecovery(issues.length ? `设置已保存；${issues.join('；')}` : '')
      setSave('saved')
    } catch (error) {
      setSave(`error:${String(errorMessage(error) ?? error)}`)
    } finally {
      pending.saving = false
    }
  }

  return (
    <div className="pstack-settings">
      <style>{SETTINGS_CSS}</style>
      {h(
        'div',
        { className: 'pstack-settings-grid', style: S.grid },
        <style>{MODEL_NAME_CSS}</style>,

        ...modelRoles({ ...modelProps, effortsFor, recommendation, setRecommendation, suggestion, channelsChanged }),
        ...modelPools({ ...modelProps, picker, setPicker, poolDialog, setPoolDialog, effortsFor }),
        ...independentReview({ ...editor, inventory, nativeRoutes }),
        ...collaborationSettings(editor),
        <div style={S.divider} />,
        <div style={S.sectionTitle}>模型配置</div>,

        cliConfiguration({ ...editor, inventory, cliProbe, adding, setAdding, setCliChecks }),
        modelReplacement({ ...modelProps, replacements, setReplacements }),
        providerSettings({ ...modelProps, resetChoices: () => {
          setPicker({})
          setReplacements({})
        } }),
        <div style={S.divider} />,
        <div style={S.sectionTitle}>运行账本</div>,
        <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ ...S.muted, marginRight: 'auto' }}>
            仅自动记录 /pstack 任务及其子会话，数据保存在本机。
          </span>
          {clear.phase === 'confirm' ? (
            <div
              role="group"
              aria-label="确认清除账本"
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
            >
              <span style={{ flexBasis: '100%' }}>
                清除所有工作区的账本记录？此操作无法撤销，不会删除会话、任务或导出的副本。
              </span>
              <button type="button" style={S.ghost} onClick={() => setClear({ phase: 'idle' })}>
                取消
              </button>
              <button
                type="button"
                style={{ ...S.ghost, color: 'var(--dsw-alias-state-error-primary)' }}
                onClick={clearLedger}
              >
                确认清除全部记录
              </button>
            </div>
          ) : (
            <button
              type="button"
              style={S.ghost}
              disabled={clear.phase === 'pending'}
              onClick={() => setClear({ phase: 'confirm' })}
            >
              {clear.phase === 'pending' ? '清除中…' : '清除账本'}
            </button>
          )}
          {clear.message && (
            <span role={clear.phase === 'error' ? 'alert' : 'status'} style={S.muted}>
              {clear.message}
            </span>
          )}
        </div>,
        <div style={S.divider} />,
        <CapabilityPanel generation={optimization.phase === 'done'} />,
        <div style={S.actions}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginRight: 'auto' }}>
            <button
              type="button"
              style={S.ghost}
              disabled={health.checking || channelsChanged}
              onClick={checkHealth}
              title="原生模型检查会消耗少量 Token。CLI 只检查能否启动，无法确认模型是否可用。"
            >
              {health.checking ? '检查中…' : '健康度检查'}
            </button>
            <button
              type="button"
              style={S.ghost}
              onClick={optimizeWorkers}
              disabled={optimization.phase === 'pending' || save === 'saving' || channelsChanged}
              title="基础裁剪和首步隐藏工具默认生效。点击后调用已保存强池中的一个 Agent，进一步精简新子对话。"
            >
              {optimization.phase === 'pending' ? '优化中…' : '子对话优化'}
            </button>
            {optimization.message && (
              <span role={optimization.phase === 'error' ? 'alert' : 'status'} style={S.muted}>
                {optimization.message}
              </span>
            )}
            {healthResult || healthError ? (
              <span
                role="status"
                style={{
                  fontSize: 13,
                  overflowWrap: 'anywhere',
                  color: healthResult?.available
                    ? 'var(--dsw-alias-state-success-primary)'
                    : 'var(--dsw-alias-state-error-primary)',
                }}
              >
                {healthError || healthResult?.message}
              </span>
            ) : null}
          </div>
          <span style={{ ...S.muted, flexBasis: '100%', order: 3 }}>
            {channelsChanged ? '渠道设置已修改，请先保存，再使用推荐、健康度检查或子对话优化。'
              : '健康度检查、推荐和子对话优化会消耗模型 Token。子对话优化使用已保存的强池。'}
          </span>
          {save === 'saved' && !dirty ? (
            <div style={{ color: 'var(--dsw-alias-state-success-primary)', fontSize: 12 }}>已保存</div>
          ) : null}
          {save.startsWith('error:') ? (
            <div role="alert" style={{ color: 'var(--dsw-alias-state-error-primary)', fontSize: 12 }}>
              {save.slice(6)}
            </div>
          ) : null}
          {recovery ? (
            <div role="status" style={S.muted}>
              {recovery}
            </div>
          ) : null}
          {dirty ? <span style={S.muted}>有未保存的修改</span> : null}
          <button
            type="button"
            style={S.ghost}
            disabled={save === 'saving'}
            onClick={() => {
              if (dirty && !window.confirm('放弃未保存的草稿并重新读取设置？')) return
              try {
                window.localStorage.removeItem(SETTINGS_DRAFT_KEY)
              } catch {
                /* unavailable storage */
              }
              suggestion.controller?.abort()
              setRecommendation({ phase: 'idle' })
              setState({ status: 'loading' })
              setSave('idle')
              setReload((value) => value + 1)
            }}
          >
            重新读取
          </button>
          <button
            type="button"
            style={{ ...S.primary, height: 36 }}
            onClick={commit}
            disabled={save === 'saving' || !dirty || !baseline?.revision}
          >
            {save === 'saving' ? '保存中…' : '保存设置'}
          </button>
        </div>,
      )}
    </div>
  )
}
