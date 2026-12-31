import type { Agent, Goal, Message, Session, Task } from './workspace-domain.mjs'
import type { Job, Tool } from './capability-services.mjs'
import type { Assembly, Section, WorkspaceContext, Decision } from './workspace-services.mjs'
import { isRecord } from '../shared/contracts.mjs'
import { cliModelArgs, cliUsage, cursorReportedModel } from './cli-models.mjs'
import { cliSelection, isNativeRoute, routeDisabled, type CliModelUsage, type CliSettings } from '../shared/models.mjs'

interface Candidate {hash: string, signals: string[]}
interface Profile {route: string, omit: string[], labels: Record<string, string>, at: number}
type Settings = CliSettings & {pools?: {strong?: string}}
interface View {
  task: Pick<Task, 'id' | 'role' | 'criteria' | 'granted' | 'park' | 'paused' | 'resourcePools' | 'resourceLease'> &
    {title?: string, prompt?: string | undefined, status?: string, writeScopes?: string[]}
  goal?: Goal
  readOnly?: boolean | undefined
}
interface Worker {
  agent: Agent
  native: boolean | undefined
  nativeLite: boolean | undefined
  routing: boolean | undefined
  clarifying: boolean | undefined
  omit: Set<string>
  allowPurge: boolean
  current(): View | undefined
  known(name: string): boolean
}
type AssemblyContext = {session?: Session, toolStep?: {declarations?: Tool[]}}
import { createCapabilityPool, advisory } from './capability-pool.mjs'
import { randomUUID } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { resolveCli } from './detect-models.mjs'
import { routeEfforts } from './model-catalog.mjs'
import { runReviewer } from './verification.mjs'
import { reviewEnvironment } from './review-sandbox.mjs'
import { retireToolHints, type HistoryTask } from './worker-history.mjs'
import { workerProtocol } from './workspace-goals.mjs'

// A model selects omissions, never executable code, permissions, or new system
// instructions. Host policies, unknown sections and task content are immutable.
const optional = {
  'dsh-purge': '外部通用角色、工作流及沙箱角色描述，与 pstack 工作会话身份冲突',
  'dsh-purge:capabilities': '通用技能选择及工具探查流程',
  'deployment:persona-prefix': '默认的 DSH 定制助手身份',
  'tool:goal': '创建独立目标，工作会话不可用',
  'tool:schedule': '定时任务，工作会话不可用',
  'tool:workflow': '通用多代理工作流，工作会话不可用',
  'tool:subagent': '原生委派入口，pstack 使用绑定的委派工具',
  'tool:jobs': '通用后台作业管理，工作会话不可用',
  'tool:web_search': '网络搜索，工作会话不可用',
  'tool:web_fetch': '网络读取，工作会话不可用',
  'tool:bridge-browser': '浏览器桥接指引，首步无工具',
  'computer-use:dsh-cua': '桌面操作指引，工作会话不可用',
  'ui:deliverable-file-references': '面向用户的交付文件展示样式',
  'app:web-surface': '面向 Web 界面的展示方式',
  'harness:source': '宿主源码导航',
}
// v1 profiles can contain entries now covered by defaults or live grants.
// Keep reading them, but never ask the strong model to decide these again.
const manual = { 'app:web-surface':optional['app:web-surface'], 'harness:source':optional['harness:source'] }
const schema = { type: 'object', additionalProperties: false, required: ['omit'], properties: {
  omit: { type: 'array', items: { type: 'string', enum: Object.keys(manual) } },
} }
const instructions = [
  '你是 pstack 子会话启动提示词优化 Agent。只做抽取式压缩，不调用工具、不读文件、不委派。',
  '从下列可选提示段选择要移除的名称。删除冗余、无关或互相矛盾的指令。工作流冲突一律以 pstack 为准，保留宿主权限和安全要求。',
  '新需求可直接回答，只有需要工具、证据或澄清时才调用 pstack_route。之后仅按授权执行。父会话负责任务调度、用户审批和最终展示。可返回空数组。默认过滤和权限已由宿主决定。',
  '工作协议：' + JSON.stringify([
    workerProtocol({ routing: 'pending' }, {}),
    ...(['lite', 'standard'] as const).flatMap(mode => (['development', 'research'] as const).map(taskType =>
      workerProtocol({ role: 'worker', mode, taskType }, {}))),
    workerProtocol({ role: 'acceptance' }, {}),
  ]),
  '候选段：' + JSON.stringify(manual),
].join('\n')

async function optimizationPrompt(ctx: WorkspaceContext, signal: AbortSignal) {
  // Inspect a sessionless assembly locally. External routes receive only
  // known labels, sizes and topic flags, never raw host or project text.
  const inventory = []
  const topics = {
    delegation: /delegat|subagent|委派|子代理/i, scheduling: /schedul|调度|定时/i,
    approval: /approv|审批|授权/i, workflow: /workflow|工作流/i,
    shell: /bash|shell|终端/i, browser: /browser|浏览器/i,
  }
  const assembly = await ctx.get('systemPrompt')?.assemble?.({ signal })
  for (const { name, text, complete, retire } of assembly?.sections ?? []) {
    if (!Object.hasOwn(manual, name) || complete || retire || !text?.trim()) continue
    inventory.push({ name, chars: text.length, topics: Object.entries(topics).filter(([,pattern]) => pattern.test(text)).map(([key]) => key) })
  }
  return [instructions, '本机无会话样本（子会话可能另有候选段）：' + JSON.stringify(inventory),
    '只返回 JSON，格式 {"omit":["段名"]}。不得返回解释或其他字段。'].join('\n')
}

function validate(value: unknown): string[] {
  if (!isRecord(value) || !Array.isArray(value.omit) || Object.keys(value).length !== 1 ||
      value.omit.some(name => typeof name !== 'string' || !Object.hasOwn(optional, name)))
    throw new Error('强池返回的优化方案无效')
  return [...new Set<string>(value.omit)].filter(name=>Object.hasOwn(manual,name))
}

async function cliPlan(cli: {id: string, path?: string}, usage: CliModelUsage, signal: AbortSignal, prompt: string, specSchema: object): Promise<unknown> {
  const dir = await mkdtemp(join(tmpdir(), 'pstack-optimize-'))
  try {
    const codex = cli.id === 'codex'
    const output = join(dir, 'result.json'), spec = join(dir, 'schema.json')
    if (codex) await writeFile(spec, JSON.stringify(specSchema))
    const args = codex
      ? ['exec', ...cliModelArgs(usage.requested), '--json', '--ephemeral', '--sandbox', 'read-only', '-c', 'approval_policy="never"', '--skip-git-repo-check',
        '--output-schema', spec, '--output-last-message', output, '-']
      : ['-p', ...cliModelArgs(usage.requested), '--mode', 'ask', '--sandbox', 'enabled', '--trust', '--output-format', 'json', '--workspace', dir, prompt]
    if (!cli.path) throw new Error('CLI unavailable')
    const run = await runReviewer(cli.path, args, prompt, dir, signal, 110000,
      { env: reviewEnvironment(dir), promptOverStdin: codex, captureStdout: !codex })
    if (run.code !== 0 || run.cancelled || run.timedOut) throw new Error('强池 CLI 执行失败或超时')
    usage.reported = codex ? run.diagnostics.reportedModel ?? '' : cursorReportedModel(run.stdout)
    if (codex) return JSON.parse(await readFile(output, 'utf8'))
    const body: unknown = JSON.parse(run.stdout ?? '')
    if (!isRecord(body) || typeof body.result !== 'string' || body.type !== 'result' || body.subtype !== 'success' || body.is_error !== false) throw new Error('Cursor 未正常结束')
    return JSON.parse(body.result)
  } finally { await rm(dir, { recursive: true, force: true }) }
}

async function generate(ctx: WorkspaceContext, settings: Settings, signal: AbortSignal, candidates: Candidate[]) {
  let prompt = await optimizationPrompt(ctx, signal)
  const spec: {required: string[], properties: Record<string,unknown>} = structuredClone(schema)
  if (candidates.length) {
    const hints = candidates.map(({ signals }, id) => ({ id, signals }))
    spec.required.push('categories')
    spec.properties.categories = { type: 'array', items: { type: 'string', enum: advisory } }
    prompt = prompt.replace('只返回 JSON，格式 {"omit":["段名"]}。不得返回解释或其他字段。', '') +
      '\n按编号顺序给工具分类，未知用 other。仅用于清单展示。类别 ' + JSON.stringify(advisory) +
      '\n匿名特征 ' + JSON.stringify(hints) + '\n只返回 {"omit":["段名"],"categories":["类别"]}，分类数与工具数一致。'
  }
  function plan(route: string, data: unknown, cliModel?: CliModelUsage) {
    if (!isRecord(data)) throw new Error('强池返回的优化方案无效')
    const { categories = [], ...rest } = data ?? {}
    const omit = validate(rest)
    if (!Array.isArray(categories) || categories.length !== candidates.length || categories.some(v => !advisory.includes(v)))
      throw new Error('强池返回的工具分类无效')
    return { route, ...(cliModel ? { cliModel } : {}), omit, labels: Object.fromEntries(candidates.map(({ hash }, i) => [hash, categories[i]])) }
  }
  const llm = ctx.get('llm')
  for (const candidate of (settings.pools?.strong ?? '').split(',').map(s => s.trim())) {
    signal.throwIfAborted()
    const [route = '', effort] = candidate.split('@')
    if (routeDisabled(settings, route)) continue
    if (['cli:codex','cli:cursor'].includes(route)) {
      const { id, model } = cliSelection(candidate, settings)
      const cli = resolveCli(settings, id)
      if (cli.available) {
        const usage = await cliUsage(id, model)
        const result = await cliPlan(cli, usage, signal, prompt, spec)
        return plan(candidate, result, usage)
      }
      continue
    }
    if (route.startsWith('cli:')) continue
    const cut = route.indexOf('/')
    if (cut < 1 || !llm?.stream) continue
    const allowed = ctx.get('subagentModelSelection')?.allowedRoutes?.()
    if (!Array.isArray(allowed) || !allowed.some((r: unknown) => isNativeRoute(r) && r.provider + '/' + r.model === route)) continue
    const health = await routeEfforts(ctx, route)
    if (health.error || (effort && !health.efforts.includes(effort))) continue
    let text = '', finish
    for await (const chunk of llm.stream({
      provider: route.slice(0, cut), model: route.slice(cut + 1), signal, maxTokens: 2048,
      ...(effort && { reasoningEffort: effort }), messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    })) {
      signal.throwIfAborted()
      if (chunk.type === 'text-delta') text += chunk.text
      if (chunk.type === 'finish') finish = chunk.reason?.kind
    }
    if (finish !== 'stop') throw new Error('强池模型未正常结束')
    return plan(route, JSON.parse(text))
  }
  throw new Error('请先在强池保存可用的 Codex、Cursor 或已授权的原生模型。')
}

// A mention in evidence, a tool response or a pasted prompt is not an opt-in.
export function purgeRequested(text?: string) {
  return /^(?:请?(?:启用|加载|注入)\s*dsh-purge(?:\s*提示词)?|enable dsh-purge)(?=[。.!！,，：:\n]|$)/i.test(text?.trim() ?? '')
}

// Assembly precedes the first user/message event. Only consider the input
// claimed for this turn, never the last request from a completed turn.
export function coordinatorOptIn(session: Session) {
  const events = session.snapshotEvents()
  const start = events.findLastIndex(e => e.type === 'turn/start')
  if (start < 0) return false
  const user = (m?: Pick<Message, 'source'>) => m?.source?.kind === 'user'
  const requested = (m?: Partial<Message>) => purgeRequested(m?.content?.filter(p => p.type === 'text').map(p => p.text).join('\n'))
  for (let i = events.length - 1; i > start; i--) {
    const e = events[i]
    if (!e) continue
    if (e.type === 'turn/end') return false
    if (e.type === 'user/message' && user(e.data)) return requested(e.data)
  }
  for (let i = start - 1; i >= 0; i--) {
    const e = events[i]
    if (!e) continue
    if (e.type === 'turn/end' || e.type === 'turn/start') break
    if (e.type === 'agent/inbox/spliced' && e.data.target === 'next-turn')
      return requested(e.data.inserted?.findLast(user))
  }
  return false
}

const defaults = new Set(['computer-use:dsh-cua', 'deployment:persona-prefix', 'tool:goal', 'tool:schedule',
  'tool:workflow', 'tool:jobs', 'tool:web_search', 'tool:web_fetch', 'tool:subagent', 'tool:bash',
  'tool:apply_patch', 'ui:deliverable-file-references'])
const purgeSection = (name: string) => name === 'dsh-purge' || name?.startsWith('dsh-purge:')

// Use the same per-step declarations DSH uses for the model request. A tool
// can be registered for internal use even when the worker cannot call it.
const fileHints = new Map([
  ['tool:glob', 'glob for paths'], ['tool:grep', 'grep for content'], ['tool:read', 'read for files'],
])
type PromptReason = {name:string, action:'omit'|'compact'|'keep', reason:string}
function filterPrompt(result: Assembly, worker: Worker|undefined, first: boolean, declarations: Tool[]|undefined,
  full: boolean, purge: boolean, reasons: PromptReason[]) {
  const tools = new Set(declarations?.map(t => t.name))
  const { task, goal, readOnly } = worker?.current() ?? {}
  // Never infer capabilities from another worker's evidence or reports.
  const objective = [task?.title, task?.role === 'worker' ? task.prompt : goal?.objective,
    ...(task?.criteria ?? [])].join(' ')
  const dsh = /(?:\bDSH\b|DeepSeek[ -]?Harness|dsh[-_](?:plugin|pstack|purge)|宿主源码|宿主插件)/i.test(objective)
  const web = dsh && /web|GUI|前端|网页|界面|设置页|热更新|client\.js/i.test(objective)
  const granted = task?.granted && !task.park && !task.paused && task.role !== 'acceptance'
  const writable = granted && !readOnly && task.writeScopes?.length
  const browser = granted && [...tools].some(name => {
    if (!name.startsWith('browser_')) return false
    const pools = task.resourcePools?.filter(pool => pool.guardTools?.includes(name))
    return pools?.length && pools.every(pool => task.resourceLease?.resources.some(r => r.name === pool.name))
  })
  const decision = ({name,complete,retire}:Section):[boolean,string] => {
    if (complete || retire) return [true,'host-lifecycle']
    if (purgeSection(name)) return [purge,purge?'user-opt-in':'no-opt-in']
    const tool = name.startsWith('tool:') ? name.slice(5) : undefined
    const declared = name==='tool:bridge-browser' ? [...tools].some(t=>t.startsWith('browser_')) :
      name==='computer-use:dsh-cua' ? tools.has('cua_run_code') : !!tool && tools.has(tool)
    const generic = fileHints.has(name) || defaults.has(name) || Object.hasOwn(optional,name)
      || name==='tool:write' || name==='tool:edit'
    if (!worker) {
      if (full && (name==='context:file-reference'||name==='harness:source'||name==='computer-use:dsh-cua'||(tool&&generic)))
        return [false,'coordinator-only']
      if (declarations && ((tool && generic) || name==='computer-use:dsh-cua')) return [declared,'step-tools']
      return [true,'parent-context']
    }
    if (name==='subagent:identity') return [false,'worker-role']
    if ((name==='harness:source'||name==='app:web-surface') && (first || !(name==='harness:source'?dsh:web)))
      return [false,'task-relevance']
    if (first && (tool || name==='context:file-reference')) return [false,'tool-free-start']
    if (name==='tool:bridge-browser') return [!!browser,'resource-lease']
    if (name==='tool:write'||name==='tool:edit') {
      const create = name==='tool:write' && task?.role==='worker' && !task.writeScopes?.length && !task.park && !task.paused
      return [!!(declared && !readOnly && (worker.native || worker.nativeLite || writable || create)),'write-surface']
    }
    if (declared) return [true,'declared-tool']
    if (tool && (worker.known(tool)||fileHints.has(name))) return [false,'inactive-tool']
    if (defaults.has(name)) return [false,'worker-default']
    if (worker.omit.has(name)) return [false,'manual-profile']
    return [true,'preserved']
  }
  const keep = (section:Section, compact=false) => {
    const [allowed,reason]=decision(section)
    const merge=allowed && compact && !section.complete && !section.retire
    reasons.push({name:section.name,action:merge?'compact':allowed?'keep':'omit',reason:merge?'file-hints':reason})
    return allowed
  }
  const sections = []
  const hints = []
  let anchor: Section | undefined
  for (const section of result.sections) {
    const { name } = section
    const compact = !!worker && (fileHints.has(name) || name === 'context:file-reference')
    if (!keep(section,compact)) continue
    if (compact && !section.complete && !section.retire) {
      if (!anchor) {
        anchor = { ...section }
        sections.push(anchor)
      }
      if (fileHints.has(name)) hints.push(fileHints.get(name))
    } else sections.push(section)
  }
  if (anchor) anchor.text = ['Resolve relative @paths from workspace root.',
    hints.length && 'Use ' + hints.join(', ') + '.', 'Read before claiming inspection.'].filter(Boolean).join(' ')
  const filtered = { ...result, sections }
  if (result.contexts) filtered.contexts = result.contexts.filter(c => keep(c))
  return filtered
}

export function createWorkerOptimizer(ctx: WorkspaceContext, signal: AbortSignal, home = process.env.DSH_HOME || join(homedir(), '.dsh'), coordinator: (session: Session) => boolean | 'full' = () => false, trace?: import('./native-trace.mjs').NativeTrace) {
  const path = join(home, 'pstack', 'worker-optimization.json')
  let profile: Profile | undefined
  let running: Promise<{route: string, cliModel?: CliModelUsage, count: number, classified: number}> | undefined
  const pool = createCapabilityPool(ctx, dirname(path), signal, () => profile?.labels ?? {})
  try {
    const saved: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (isRecord(saved) && saved.version === 1) {
      const labels = isRecord(saved.labels) ? Object.fromEntries(Object.entries(saved.labels)
        .filter((entry): entry is [string,string] => typeof entry[1] === 'string')) : {}
      profile = { route: typeof saved.route === 'string' ? saved.route : '', at: typeof saved.at === 'number' ? saved.at : 0,
        labels, omit: validate({ omit: saved.omit }) }
    }
  } catch { /* No successful run yet. */ }

  function optimize(settings: Settings) {
    if (running) return running
    running = (async () => {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(115000)])
      const candidates = await pool.scan({ candidates: true })
      if (!Array.isArray(candidates)) throw new Error('Invalid optimization candidates')
      const result = await generate(ctx, settings, deadline, candidates)
      const labels = Object.fromEntries(Object.entries({ ...profile?.labels, ...result.labels }).slice(-4096))
      const next = { version: 1, ...result, labels, at: Date.now() }
      const temp = path + '.' + randomUUID()
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      try {
        await writeFile(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
        deadline.throwIfAborted()
        await rename(temp, path)
      } finally { await rm(temp, { force: true }) }
      profile = next
      return { route: next.route, ...(next.cliModel ? { cliModel: next.cliModel } : {}), count: next.omit.length, classified: candidates.length }
    })().finally(() => { running = undefined })
    return running
  }

  // Capture one profile per worker, even if another optimization finishes
  // halfway through a turn. Never change an unrelated agent's tool registry.
  const workers = new WeakMap<Session, Worker>()
  const explanations = new WeakMap<Session, PromptReason[]>()
  const pending = new Map<Session, () => void>()
  const identities = new Map<Session, () => void>()
  function dispose(session: Session) {
    release(session)
    identities.get(session)?.()
    identities.delete(session)
    workers.delete(session)
    explanations.delete(session)
  }
  function release(session: Session) {
    const dispose = pending.get(session)
    pending.delete(session)
    dispose?.()
  }
  signal.addEventListener('abort', () => { for (const session of new Set([...pending.keys(), ...identities.keys()])) dispose(session) }, { once: true })
  // Other plugins can prepend their own contributors during startup. Register
  // the outer filter after they have mounted, before the first worker prompt.
  const install = () => ctx.on?.('system-prompt/assemble', filterSections, { global: true, prepend: true })
  let initial = install()
  function afterMount() {
    if (typeof initial === 'function') {
      initial()
      initial = undefined
      install()
    }
  }
  ctx.on?.('agent/created', afterMount)
  function prepare(agent: Agent, selected?: {omit: string[]}, allowPurge = false, current: Worker['current'] = () => undefined, job?: Job) {
    afterMount()
    const session = agent.session
    const omit = new Set(selected ? validate({ omit: selected.omit }) : [])
    explanations.delete(session)
    if (job?.nativeLite) release(session)
    workers.set(session, { agent, routing: job?.routing, clarifying: job?.clarifying, native: job?.native,
      nativeLite: job?.nativeLite, omit, allowPurge, current, known: name => !!pool.known(session, name) })
    if (job) pool.bind(agent, job, current)
    // DSH refreshes required contexts after pre-step. Use its scoped provider
    // so the host's root-agent routing instructions never reappear on refresh.
    const prompt = agent.ctx !== ctx ? agent.ctx?.get?.('systemPrompt') : undefined
    if (job && !identities.has(session) && prompt?.context && prompt !== ctx.get('systemPrompt') && prompt.getContextOrder) {
      const order = prompt.getContextOrder('SUBAGENT_DELEGATION')
      if (Number.isFinite(order)) identities.set(session, prompt.context({
        name: 'subagent:identity', order, required: true, interpolate: false,
        text: () => workers.get(session)?.nativeLite ? '' :
          workers.get(session)?.routing ? 'Independent worker. Answer directly or request a workflow.' :
          workers.get(session)?.clarifying ? 'Requirements analyst. Use pstack_clarify only.' : workers.get(session)?.native ? 'pstack delegate. Return evidence in the final reply.' : 'pstack worker. Report via pstack_work.',
      }))
    }
    // A direct assignment already has a workflow. Its first tool view
    // is scoped by capture() at turn/start, just like a routed worker.
    if (job?.nativeLite || job?.directWorker || job?.routing || job?.clarifying || pending.has(session) || session.snapshotEvents().some(e => e.type === 'turn/start')) return
    const scoped = agent.ctx !== ctx ? agent.ctx?.get?.('tools') : undefined
    if (!scoped?.restrict) throw new Error('宿主不支持子会话首步工具隔离')
    if (typeof agent.inject !== 'function' && job) {
      pool.capture(session, true)
      return
    }
    pending.set(session, pool.mask(agent, new Set(), true))
    pool.start(session)
  }
  async function filterSections(_assembly: unknown, context: AssemblyContext, next: () => Promise<Assembly>) {
    const result = await next()
    const session = context?.session
    if (!session || signal.aborted) return result
    const worker = workers.get(session)
    const mode = worker ? false : coordinator(session)
    if (!worker && !mode) { explanations.delete(session); return result }
    const first = !!worker && pending.has(session)
    const declarations = context.toolStep?.declarations
    if (worker) pool.verify(worker.agent, declarations, first)
    const reasons:PromptReason[]=[]
    const filtered=filterPrompt(result,worker,first,declarations,mode==='full',
      worker?.allowPurge ?? coordinatorOptIn(session),reasons)
    explanations.set(session,reasons)
    trace?.context(session.id,result,filtered,declarations,reasons)
    if(worker) pool.observe(filtered,first)
    return filtered
  }
  async function preStep(payload: {agent: Agent, signal?: AbortSignal, turn: number, step: number},
    next: () => Promise<Decision>, task?: HistoryTask) {
    const { agent } = payload
    const session = agent.session
    const expired = pool.takeExpired(session)
    if (task) retireToolHints(ctx, session, expired)
    const clean = async () => {
      const decision = await next()
      if (decision.kind !== 'enter') return decision
      const messages = decision.messages.flatMap(m => {
        const source = m.source
        if (['ptc-mode','time-context'].includes(source?.kind ?? '') || (source?.kind === 'skill-catalog' && (fallback || first || workers.get(session)?.routing))) return []
        if (source?.kind !== 'runtime-context' || !Array.isArray(source.sections)) return [m]
        const sections = source.sections.filter(s => s.name !== 'subagent:identity')
        if (sections.length === source.sections.length) return [m]
        const content = m.content.map(part => {
          if (part.type !== 'text') return part
          let text = part.text ?? ''
          for (const s of source.sections ?? []) if (!sections.includes(s) && s.text) text = text.replace(s.text, '')
          return { ...part, text: text.trimEnd() }
        })
        return [{ ...m, source: { ...source, sections }, content }]
      })
      return { ...decision, messages }
    }
    const fallback = pool.entered(session)
    const first = pending.has(session)
    if (!first && !fallback) return clean()
    // ToolStep and prompt assembly have captured the empty set. Restore the
    // normal scoped permissions before capture of the next model step.
    release(session)
    const decision = await clean()
    if (decision.kind !== 'enter' || payload.signal?.aborted) return decision
    const note = (text: string) => ({ id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice',
      summary: '子会话启动' }, content: [{ type: 'text', text }] })
    if (!fallback && !agent.inject) throw new Error('Worker injection unavailable')
    if (workers.get(session)?.native) {
      const execute = 'Execute now. pstack_worker actions: capabilities (filesystem.read, filesystem.write or shell within preset), skills. Request idle tools again if needed. Return final evidence to parent.'
      if (!fallback) agent.inject?.(note(execute))
      return { ...decision, messages: [...decision.messages, note(fallback ? execute :
        'Reply only with JSON {"needs":["filesystem.read"]}. Include shell or filesystem.write only if required and allowed. No actions yet.')] }
    }
    if (fallback) return { ...decision, messages: [...decision.messages,
      note('Use pstack_work(action="capabilities", capability="filesystem.read") with the group you need to begin.')] }
    agent.inject?.(note(pool.continueInstruction))
    return { ...decision, messages: [...decision.messages,
      note(pool.firstInstruction)] }
  }
  function refreshOptIn(session:Session,parent:Session) {
    const worker=workers.get(session)
    if(worker?.native)worker.allowPurge=coordinatorOptIn(parent)
  }
  return { pool, optimize, prepare, refreshOptIn, preStep, release, dispose, explain: (session:Session)=>structuredClone(explanations.get(session)??[]), profile: () => profile && { version: 1, route: profile.route, omit: profile.omit, at: profile.at } }
}
