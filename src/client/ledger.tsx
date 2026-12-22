import { isRuns } from './usage-response'
import { responseBody } from './http'
import { cliModelLabel } from '../shared/models.mjs'
import type { Metric, Tokens, ModelUsage, RunSession, Run } from '../shared/ledger.mjs'
import { BASE, React, Modal } from './host'

type Select = (id: string) => void
type Title = (run: { rootSession: string }) => string
type SessionAggregate = Omit<RunSession, 'skills'> & { skills: Set<string> }
interface Group {
  key: string
  rootSession: string
  started: number | string
  complete: boolean
  tokens: Tokens | null
  issues: Set<string>
  sessions: Map<string, SessionAggregate>
  models: Map<string, ModelUsage>
  history: Run[]
}
type RunGroup = ReturnType<typeof groupLedgerRuns>[number]
interface Total {
  total: number | null
  calls: number
}
interface ModelAggregate extends Total {
  key: string
  hinted: number
  complete: boolean
  sessions: Map<string, Total & { rootSession: string }>
}
interface LedgerProps {
  sessionId: string
  useWorkspaces?<T>(select: (state: { archivedSessionIds?: readonly string[] }) => T): T
  useSessions?<T>(select: (state: { byId: Record<string, { title?: string }> }) => T): T
}
type LedgerData =
  | { error: true; runs?: never; unreadable?: never }
  | { error?: false; runs: RunGroup[]; models: ReturnType<typeof groupLedgerModels>; unreadable: number }

const ledgerCss = `
  .ps-run-modal.ps-run-modal{width:min(880px,100%);max-height:100%}
  .ps-run-modal .ps-run-content{min-height:0;overflow:auto}
  .ps-runs{font-size:13px;line-height:1.55;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;
    --line:color-mix(in srgb,currentColor 12%,transparent);--quiet:var(--dsw-alias-label-secondary);--tint:rgba(22,169,131,.12)}
  .ps-runs button{cursor:pointer;color:inherit;font:inherit;border-radius:8px;padding:5px 10px;border:1px solid var(--line);background:transparent}
  .ps-runs button:hover,.ps-runs summary:hover{background:var(--line)}
  .ps-runs button[aria-pressed=true]{background:var(--tint);border-color:#22a78680}
  .ps-runs .row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
  .ps-runs small{font-size:12px;color:var(--quiet)}
  .ps-runs .warn{color:light-dark(#985400,#f4bc71)}
  .ps-runs .split{display:grid;grid-template-columns:32% minmax(0,1fr);gap:18px;margin-top:14px;border-top:1px solid var(--line);padding-top:14px}
  .ps-runs .pane{min-width:0;max-height:min(54vh,520px);overflow:auto;padding-right:5px}
  .ps-runs .entry{width:100%;text-align:left;margin:0 0 5px;padding:9px 10px;border-color:transparent}
  .ps-runs .track{display:flex;height:7px;background:var(--line);border-radius:6px;overflow:hidden;margin:5px 0}
  .ps-runs .section{margin-top:18px;font-weight:600;margin-bottom:6px}
  .ps-runs details{border-top:1px solid var(--line);padding:8px 0}
  .ps-runs summary{cursor:pointer;border-radius:4px}
  @media(max-width:720px){.ps-runs .split{display:block}.ps-runs nav.pane{display:flex;gap:5px;margin-bottom:12px}.ps-runs .entry{flex:0 0 180px}.ps-runs article.pane{max-height:none}}
`
export const runCount = (n?: number | null) => (n == null ? '—' : n.toLocaleString('en-US'))
const runDate = (n: number | string) =>
  new Date(n).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
const runBuckets = [
  ['input', '未缓存输入', '#508dea'],
  ['cacheRead', '缓存读取', '#1eac89'],
  ['cacheWrite', '缓存写入', '#a68ae8'],
  ['output', '输出', '#eaa050'],
] as const
const runIssue: Record<string, string> = {
  'missing-usage': '用量缺失',
  'unconfirmed-route': '模型未确认',
  'missing-child': '子会话缺失',
  'missing-dispatch': '缺少原始派发记录',
  'missing-result': '工具结果缺失',
  'unfinished-session': '会话未结束',
  'unfinished-worker': '工作任务未结束',
  'sequence-gap': '事件不连续',
  'missing-sequence': '缺少事件序号',
  'missing-log': '日志缺失',
  'storage-error': '写入失败',
  'invalid-event': '事件异常',
  disposed: '会话已释放',
  superseded: '任务已替换',
  'unmatched-result': '工具结果未匹配',
}

// The API returns newest first. Each run total already includes its
// descendants. Aggregate session rows separately for the breakdown.
function groupLedgerRuns(runs: Run[]) {
  const groups = new Map<string, Group>()
  const add = (a: number | null, b: number | null) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0))
  for (const run of runs) {
    const key = run.rootSession
    const group: Group = groups.get(key) ?? {
      key,
      rootSession: key,
      started: run.started,
      history: [],
      sessions: new Map(),
      models: new Map(),
      issues: new Set(),
      complete: true,
      tokens: null,
    }
    groups.set(key, group)
    group.history.push(run)
    group.complete &&= run.complete
    for (const issue of run.issues) group.issues.add(issue)
    if (run.tokens) {
      group.tokens ??= { total: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      for (const bucket of ['total', 'input', 'output', 'cacheRead', 'cacheWrite'] as const)
        group.tokens[bucket] += run.tokens[bucket]
    }
    for (const model of run.models) {
      const item = group.models.get(model.name) ?? { name: model.name, calls: 0, tokens: null }
      item.calls += model.calls
      item.tokens = add(item.tokens, model.tokens)
      group.models.set(model.name, item)
    }
    for (const row of run.sessions) {
      const item: SessionAggregate = group.sessions.get(row.id) ?? {
        ...row,
        calls: 0,
        retries: 0,
        tokens: null,
        tools: [],
        skills: new Set(),
        verification: [],
        cliReviews: [],
        closeout: [],
      }
      item.calls += row.calls ?? 0
      item.retries += row.retries
      item.tokens = add(item.tokens, row.tokens)
      for (const skill of row.skills) item.skills.add(skill)
      for (const field of ['verification', 'closeout'] as const) item[field].push(...row[field])
      item.cliReviews?.push(...(row.cliReviews ?? []))
      item.tools.push(...row.tools)
      group.sessions.set(row.id, item)
    }
  }
  return Array.from(groups.values(), (group) => ({
    ...group,
    issues: [...group.issues],
    models: [...group.models.values()].sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0)),
    sessions: Array.from(group.sessions.values(), (row) => ({ ...row, skills: [...row.skills] })),
  }))
}

function runDetail(group: RunGroup, selectedRun: string, selectRun: Select) {
  const run = group.history.find((item) => item.key === selectedRun) ?? group
  const total = run.tokens?.total
  const billable = (total ?? 0) - (run.tokens?.output ?? 0)
  const hit = billable > 0 && run.tokens ? ((100 * run.tokens.cacheRead) / billable).toFixed(1) + '%' : '—'
  return (
    <article key={run.key} className="pane" aria-label="运行详情">
      <div className="row">
        <select
          aria-label="查看运行"
          value={run === group ? '' : run.key}
          onChange={(event) => selectRun(event.target.value)}
          style={{
            maxWidth: '100%',
            font: 'inherit',
            color: 'inherit',
            padding: '5px 8px',
            background: 'var(--dsw-alias-bg-layer-2)',
            border: '1px solid var(--line)',
            borderRadius: 6,
          }}
        >
          <option value="">
            {'会话合计 · '}
            {group.history.length}
            {' 次运行'}
          </option>
          {group.history.map((item) => (
            <option key={item.key} value={item.key}>
              {runDate(item.started)}
              {' · '}
              {runCount(item.tokens?.total)}
              {' Tokens'}
            </option>
          ))}
        </select>
        <small>
          {'缓存命中率 '}
          {hit}
        </small>
      </div>
      <div>
        <strong style={{ fontSize: 26, letterSpacing: '-.5px' }}>{runCount(total)}</strong>
        <small>{run.complete ? '  Tokens' : '  Tokens · 已观测'}</small>
      </div>
      {!run.complete && (
        <div className="warn">
          {'记录不完整 · '}
          {run.issues.map((k) => (Object.hasOwn(runIssue, k) ? runIssue[k] : k)).join('、')}
        </div>
      )}
      <div className="track" style={{ height: 12, margin: '12px 0' }}>
        {runBuckets.map(([key, label, color]) => (
          <span
            key={key}
            title={label + ' ' + runCount(run.tokens?.[key])}
            style={{ background: color, width: (total && run.tokens ? (run.tokens[key] / total) * 100 : 0) + '%' }}
          />
        ))}
      </div>
      <div className="row">
        {runBuckets.map(([key, label, color]) => (
          <div key={key}>
            <small>
              <span style={{ color }}>{'● '}</span>
              {label}
            </small>
            <div>{runCount(run.tokens?.[key])}</div>
          </div>
        ))}
      </div>
      {(() => {
        const metrics = ('history' in run ? run.history : [run]).flatMap((item) => item.efficiency ?? [])
        if (!metrics.length) return null
        const sum = (key: keyof Metric) => metrics.reduce((n, item) => n + item[key], 0)
        return (
          <div className="section">
            {'检查通过 '}
            {sum('passed')}/{sum('checks')}
            {' · 累计 '}
            {(sum('checkMs') / 1000).toFixed(1)}
            {' 秒 · 重试 '}
            {sum('retries')}
            {' · 阻塞 '}
            {sum('blocked')}
          </div>
        )
      })()}
      <div className="section">模型用量</div>
      {run.models.length ? (
        run.models.map((m) => (
          <div key={m.name} style={{ marginBottom: 10 }}>
            <div className="row">
              <span>{m.name}</span>
              <small>
                {m.calls}
                {' 次 · '}
                {runCount(m.tokens)}
              </small>
            </div>
            <div className="track">
              <span
                style={{ background: '#508dea', width: (total ? (100 * (m.tokens ?? 0)) / total : 0) + '%' }}
              />
            </div>
          </div>
        ))
      ) : (
        <small>暂无模型记录</small>
      )}
      <div className="section">
        {'会话明细 · '}
        {run.sessions.length}
      </div>
      {run.sessions.map((s, i) => (
        <details key={i}>
          <summary>
            {s.role === 'root' ? '主会话' : s.role === 'worker' ? '工作会话' : '子代理'}
            {' · '}
            {s.role === 'worker' ? s.task : s.preset}
            {' · '}
            {s.status}
            {' · '}
            {runCount(s.tokens)}
            {' Tokens'}
          </summary>
          <small>{s.id}</small>
          <div>
            {s.calls}
            {' 次模型调用 · '}
            {s.retries}
            {' 次重试 · '}
            {s.tools.length}
            {' 次工具调用'}
          </div>
          {s.skills.length > 0 && (
            <div>
              {'技能 · '}
              {s.skills.join('、')}
            </div>
          )}
          {s.tools.length > 0 && (
            <div>
              {'工具 · '}
              {s.tools.map((tool, j) => (
                <span key={j} className={tool.outcome === 'ok' ? '' : 'warn'}>
                  {j ? '、' : ''}
                  {tool.name}
                  {tool.outcome === 'ok' ? '' : tool.outcome === 'failed' ? '（失败）' : '（未知）'}
                </span>
              ))}
            </div>
          )}
          {s.verification.length > 0 && (
            <div>
              {'验证 · '}
              {s.verification.join(' / ')}
            </div>
          )}
          {s.cliReviews?.map((review, index) => (
            <div key={index}>{review.reused ? '复用评审 · ' : 'CLI 评审 · '}{cliModelLabel(review)}</div>
          ))}
          {s.closeout.length > 0 && (
            <div>
              {'收尾 · '}
              {s.closeout.join(' / ')}
            </div>
          )}
        </details>
      ))}
      <small>
        {run === group ? '主会话 ID · ' : '运行 ID · '}
        {run === group ? group.rootSession : 'taskId' in run ? run.taskId : undefined}
      </small>
    </article>
  )
}

function groupLedgerModels(groups: RunGroup[]) {
  const models = new Map<string, ModelAggregate>()
  for (const group of groups) {
    for (const model of group.models) {
      // A hinted route and a confirmed route can refer to the same model.
      const key = model.name.replace(/ \(推测\)$/, '')
      const item: ModelAggregate = models.get(key) ?? {
        key,
        calls: 0,
        hinted: 0,
        total: null,
        sessions: new Map(),
        complete: true,
      }
      models.set(key, item)
      const session = item.sessions.get(group.key) ?? { rootSession: group.rootSession, calls: 0, total: null }
      if (key !== model.name) item.hinted += model.calls
      if (!group.complete || model.tokens == null) item.complete = false
      for (const target of [item, session]) {
        target.calls += model.calls
        if (model.tokens != null) target.total = (target.total ?? 0) + model.tokens
      }
      item.sessions.set(group.key, session)
    }
  }
  const descending = (a: Total, b: Total) => (b.total ?? -1) - (a.total ?? -1)
  return Array.from(models.values(), (item) => ({
    ...item,
    sessions: [...item.sessions.values()].sort(descending),
  })).sort(descending)
}

function modelLedger(
  models: ReturnType<typeof groupLedgerModels>,
  selected: string,
  select: Select,
  runTitle: Title,
  openSession: Select,
) {
  if (!models[0]) return <p>暂无模型用量记录。</p>
  const current = models.find((m) => m.key === selected) ?? models[0]
  const sum = models.reduce((n, m) => n + (m.total ?? 0), 0)
  const share = (n: number | null, total: number | null) =>
    n == null || !total ? '—' : ((n * 100) / total).toFixed(1) + '%'
  const bar = (n: number | null, total: number | null) => (
    <div className="track">
      <span style={{ background: '#508dea', width: (total ? ((n ?? 0) * 100) / total : 0) + '%' }} />
    </div>
  )
  return (
    <div className="split">
      <nav className="pane" aria-label="模型用量排名">
        {models.map((m) => (
          <button
            key={m.key}
            type="button"
            className="entry"
            title={m.key}
            aria-pressed={m === current}
            onClick={() => select(m.key)}
          >
            <div className="row">
              <small>{m.key.split('/')[0]}</small>
              <small>{share(m.total, sum)}</small>
            </div>
            <strong>{m.key.slice(m.key.indexOf('/') + 1)}</strong>
            {bar(m.total, sum)}
            <small>
              {runCount(m.total)}
              {' Tokens · '}
              {runCount(m.calls)}
              {' 次调用'}
            </small>
          </button>
        ))}
      </nav>
      <article key={current.key} className="pane" aria-label="模型用量详情">
        <div className="row">
          <strong>{current.key}</strong>
          <small>
            {'占已观测用量 '}
            {share(current.total, sum)}
          </small>
        </div>
        <div>
          <strong style={{ fontSize: 26 }}>{runCount(current.total)}</strong>
          <small>{' Tokens'}</small>
        </div>
        <small>
          {runCount(current.calls)}
          {' 次调用 · '}
          {current.sessions.length}
          {' 个主会话'}
        </small>
        {!current.complete && <div className="warn">部分会话记录不完整，仅统计已观测用量。</div>}
        {current.hinted > 0 && (
          <div className="warn">
            {current.hinted}
            {' 次调用的模型名称来自推测。'}
          </div>
        )}
        <div className="section">主会话用量</div>
        {current.sessions.map((s) => (
          <button
            key={s.rootSession}
            type="button"
            className="entry"
            title={'查看会话 · ' + runTitle(s)}
            onClick={() => openSession(s.rootSession)}
          >
            <div className="row">
              <strong>{runTitle(s)}</strong>
              <small>{share(s.total, current.total)}</small>
            </div>
            {bar(s.total, current.total)}
            <small>
              {runCount(s.total)}
              {' Tokens · '}
              {runCount(s.calls)}
              {' 次调用'}
            </small>
          </button>
        ))}
      </article>
    </div>
  )
}

export function RunLedger({ sessionId, useSessions, useWorkspaces }: LedgerProps) {
  const [opened, setOpened] = React.useState<string | null>(null)
  const [selected, select] = React.useState('')
  const [selectedRun, selectRun] = React.useState('')
  const [byModel, setByModel] = React.useState(false)
  const [version, refresh] = React.useState(0)
  const [data, setData] = React.useState<LedgerData | null>(null)
  const open = !!sessionId && opened === sessionId
  // Resolve titles from DSH so renames apply to historical runs without
  // copying conversation titles into ledger files or exported snapshots.
  const byId = useSessions?.((state) => (open ? state.byId : undefined))
  const archiveVersion = useWorkspaces?.(state => open ? state.archivedSessionIds?.join('\n') : undefined)
  const runTitle: Title = (run) => byId?.[run.rootSession]?.title?.trim() || '未命名会话'
  React.useEffect(() => {
    if (!open) {
      setOpened(null)
      return
    }
    let alive = true
    setData(null)
    fetch(BASE + '/runs?session=' + encodeURIComponent(sessionId), {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    })
      .then(async (response) => {
        const payload = await responseBody(response)
        if (!response.ok || !isRuns(payload.runs)) throw Error(payload.reason || '读取失败')
        if (alive) {
          const runs = groupLedgerRuns(payload.runs)
          setData({
            unreadable: typeof payload.unreadable === 'number' ? payload.unreadable : 0,
            runs,
            models: groupLedgerModels(runs),
          })
        }
      })
      .catch(() => {
        if (alive) setData({ error: true })
      })
    return () => {
      alive = false
    }
  }, [sessionId, open, version, archiveVersion])
  if (!sessionId) return null
  const trigger = (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => {
        select('')
        selectRun('')
        setByModel(false)
        setData(null)
        setOpened(sessionId)
      }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        whiteSpace: 'nowrap',
        cursor: 'pointer',
        color: 'var(--dsw-alias-label-tertiary)',
        background: 'transparent',
        border: 0,
        padding: '0 3px',
        fontSize: 12,
        height: 22,
      }}
    >
      <svg
        width={14}
        height={14}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
        aria-hidden={true}
      >
        <rect x={1.5} y={1.5} width={13} height={13} rx={3} />
        <path d="M5 11V8m3 3V5m3 6V7" />
      </svg>
      运行账本
    </button>
  )
  if (!open) return trigger
  const runs = data?.runs || []
  const current = runs.find((r) => r.key === selected) || runs[0]
  const max = runs.reduce((n, r) => Math.max(n, r.tokens?.total || 0), 1)
  const viewButton = (value: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={value === byModel}
      onClick={() => {
        setByModel(value)
        select('')
        selectRun('')
      }}
    >
      {label}
    </button>
  )
  return (
    <React.Fragment>
      {trigger}
      <Modal
        open={true}
        title="运行账本"
        closeLabel="关闭"
        className="ps-run-modal"
        contentClassName="ps-run-content"
        onClose={() => setOpened(null)}
      >
        <div className="ps-runs">
          <style>{ledgerCss}</style>
          <div className="row">
            <div className="row">
              {viewButton(false, '按会话')}
              {viewButton(true, '按模型')}
              {data?.runs && <small>{byModel ? data.models.length + ' 个模型' : runs.length + ' 个主会话'}</small>}
            </div>
            <button type="button" onClick={() => refresh((v) => v + 1)}>
              刷新
            </button>
          </div>
          {data && data.unreadable !== undefined && data.unreadable > 0 && (
            <p className="warn">
              {'已跳过 '}
              {data.unreadable}
              {' 条无法读取的记录'}
            </p>
          )}
          {!data ? (
            <p role="status">正在读取运行账本…</p>
          ) : data.error ? (
            <p role="alert">读取失败，请刷新重试。</p>
          ) : byModel ? (
            modelLedger(data.models, selected, select, runTitle, (id) => {
              setByModel(false)
              select(id)
              selectRun('')
            })
          ) : !current ? (
            <p>暂无运行记录。使用 /pstack 后将自动记录。</p>
          ) : (
            <div className="split">
              <nav className="pane" aria-label="运行历史">
                {runs.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    className="entry"
                    title={runTitle(r)}
                    aria-pressed={r === current}
                    onClick={() => {
                      select(r.key)
                      selectRun('')
                    }}
                  >
                    <div className="row">
                      <small>{runDate(r.started)}</small>
                      {!r.complete && <small className="warn">不完整</small>}
                    </div>
                    <strong
                      style={{
                        display: 'block',
                        overflow: 'hidden',
                        whiteSpace: 'nowrap',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {runTitle(r)}
                    </strong>
                    <div className="track">
                      <span style={{ background: '#1eac89', width: (100 * (r.tokens?.total || 0)) / max + '%' }} />
                    </div>
                    <small>
                      {runCount(r.tokens?.total)}
                      {' Tokens · '}
                      {r.history.length}
                      {' 次运行 · '}
                      {r.sessions.length}
                      {' 个会话'}
                    </small>
                  </button>
                ))}
              </nav>
              {runDetail(current, selectedRun, selectRun)}
            </div>
          )}
        </div>
      </Modal>
    </React.Fragment>
  )
}
