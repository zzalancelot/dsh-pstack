import { randomUUID } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { resolveCli } from './detect-models.mjs'
import { routeEfforts } from './model-catalog.mjs'
import { runReviewer } from './verification.mjs'
import { reviewEnvironment } from './review-sandbox.mjs'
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
const schema = { type: 'object', additionalProperties: false, required: ['omit'], properties: {
  omit: { type: 'array', items: { type: 'string', enum: Object.keys(optional) } },
} }
const instructions = [
  '你是 pstack 子会话启动提示词优化 Agent。只做抽取式压缩，不调用工具、不读文件、不委派。',
  '从下列可选提示段选择要移除的名称。删除冗余、无关或互相矛盾的指令。工作流冲突一律以 pstack 为准，保留宿主权限和安全要求。',
  '首步只理解任务，无工具。之后仅按授权执行。父会话负责任务调度、用户审批和最终展示。浏览器指引只允许在没有浏览器权限时移除。',
  '工作协议：' + JSON.stringify([
    ...['lite', 'standard'].flatMap(mode => ['development', 'research'].map(taskType =>
      workerProtocol({ role: 'worker', mode, taskType }, {}))),
    workerProtocol({ role: 'acceptance' }, {}),
  ]),
  '候选段：' + JSON.stringify(optional),
].join('\n')

async function optimizationPrompt(ctx, signal) {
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
    if (!Object.hasOwn(optional, name) || complete || retire || !text?.trim()) continue
    inventory.push({ name, chars: text.length, topics: Object.keys(topics).filter(key => topics[key].test(text)) })
  }
  return [instructions, '本机无会话样本（子会话可能另有候选段）：' + JSON.stringify(inventory),
    '只返回 JSON，格式 {"omit":["段名"]}。不得返回解释或其他字段。'].join('\n')
}

function validate(value) {
  if (!Array.isArray(value?.omit) || !value.omit.length || Object.keys(value).length !== 1 ||
      value.omit.some(name => typeof name !== 'string' || !Object.hasOwn(optional, name)))
    throw new Error('强池返回的优化方案无效')
  return [...new Set([...value.omit, 'dsh-purge', 'dsh-purge:capabilities'])]
}

async function cliPlan(cli, signal, prompt) {
  const dir = await mkdtemp(join(tmpdir(), 'pstack-optimize-'))
  try {
    const codex = cli.id === 'codex'
    const output = join(dir, 'result.json'), spec = join(dir, 'schema.json')
    if (codex) await writeFile(spec, JSON.stringify(schema))
    const args = codex
      ? ['exec', '--ephemeral', '--sandbox', 'read-only', '-c', 'approval_policy="never"', '--skip-git-repo-check',
        '--output-schema', spec, '--output-last-message', output, '-']
      : ['-p', '--mode', 'ask', '--sandbox', 'enabled', '--trust', '--output-format', 'json', '--workspace', dir, prompt]
    const run = await runReviewer(cli.path, args, prompt, dir, signal, 110000,
      { env: reviewEnvironment(dir), promptOverStdin: codex, captureStdout: !codex })
    if (run.code !== 0 || run.cancelled || run.timedOut) throw new Error('强池 CLI 执行失败或超时')
    if (codex) return JSON.parse(await readFile(output, 'utf8'))
    const body = JSON.parse(run.stdout)
    if (body.type !== 'result' || body.subtype !== 'success' || body.is_error !== false) throw new Error('Cursor 未正常结束')
    return JSON.parse(body.result)
  } finally { await rm(dir, { recursive: true, force: true }) }
}

async function generate(ctx, settings, signal) {
  const prompt = await optimizationPrompt(ctx, signal)
  const llm = ctx.get('llm')
  for (const candidate of (settings.pools?.strong ?? '').split(',').map(s => s.trim())) {
    signal.throwIfAborted()
    const [route, effort] = candidate.split('@')
    if (['cli:codex','cli:cursor'].includes(route)) {
      const cli = resolveCli(settings, route.slice(4))
      if (cli.available) return { route, omit: validate(await cliPlan(cli, signal, prompt)) }
      continue
    }
    const cut = route.indexOf('/')
    if (cut < 1 || !llm?.stream) continue
    const allowed = ctx.get('subagentModelSelection')?.allowedRoutes?.()
    if (!allowed?.some(r => r.provider + '/' + r.model === route)) continue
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
    return { route, omit: validate(JSON.parse(text)) }
  }
  throw new Error('请先在强池保存可用的 Codex、Cursor 或已授权的原生模型。')
}

// A mention in evidence, a tool response or a pasted prompt is not an opt-in.
export function purgeRequested(text) {
  return /^(?:请?(?:启用|加载|注入)\s*dsh-purge(?:\s*提示词)?|enable dsh-purge)(?=[。.!！,，：:\n]|$)/i.test(text?.trim() ?? '')
}

// Assembly precedes the first user/message event. Only consider the input
// claimed for this turn, never the last request from a completed turn.
function coordinatorOptIn(session) {
  const events = session.snapshotEvents()
  const start = events.findLastIndex(e => e.type === 'turn/start')
  if (start < 0) return false
  const user = m => m?.source?.kind === 'user'
  const requested = m => purgeRequested(m?.content?.filter(p => p.type === 'text').map(p => p.text).join('\n'))
  for (let i = events.length - 1; i > start; i--) {
    const e = events[i]
    if (e.type === 'turn/end') return false
    if (e.type === 'user/message' && user(e.data)) return requested(e.data)
  }
  for (let i = start - 1; i >= 0; i--) {
    const e = events[i]
    if (e.type === 'turn/end' || e.type === 'turn/start') break
    if (e.type === 'agent/inbox/spliced' && e.data.target === 'next-turn')
      return requested(e.data.inserted?.findLast(user))
  }
  return false
}

const defaults = ['computer-use:dsh-cua', 'deployment:persona-prefix', 'tool:goal', 'tool:schedule',
  'tool:workflow', 'tool:jobs', 'tool:web_search', 'tool:web_fetch', 'tool:bridge-browser']
const purgeSection = name => name === 'dsh-purge' || name?.startsWith('dsh-purge:')

export function createWorkerOptimizer(ctx, signal, home = process.env.DSH_HOME || join(homedir(), '.dsh'), coordinator = () => false) {
  const path = join(home, 'pstack', 'worker-optimization.json')
  let profile, running
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8'))
    if (saved.version === 1) profile = { ...saved, omit: validate({ omit: saved.omit }) }
  } catch { /* No successful run yet. */ }

  function optimize(settings) {
    if (running) return running
    running = (async () => {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(115000)])
      const result = await generate(ctx, settings, deadline)
      const next = { version: 1, ...result, at: Date.now() }
      const temp = path + '.' + randomUUID()
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      try {
        await writeFile(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
        deadline.throwIfAborted()
        await rename(temp, path)
      } finally { await rm(temp, { force: true }) }
      profile = next
      return { route: next.route, count: next.omit.length }
    })().finally(() => { running = undefined })
    return running
  }

  // Capture one profile per worker, even if another optimization finishes
  // halfway through a turn. Never change an unrelated agent's tool registry.
  const workers = new WeakMap()
  const pending = new Map()
  function release(session) {
    const dispose = pending.get(session)
    pending.delete(session)
    dispose?.()
  }
  signal.addEventListener('abort', () => { for (const session of pending.keys()) release(session) }, { once: true })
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
  function prepare(agent, selected, allowPurge = false) {
    afterMount()
    const session = agent.session
    const omit = new Set([...defaults, ...(selected ? validate({ omit: selected.omit }) : [])])
    workers.set(session, { omit, allowPurge })
    if (pending.has(session) || session.snapshotEvents().some(e => e.type === 'turn/start')) return
    const scoped = agent.ctx !== ctx && agent.ctx?.get?.('tools')
    if (!scoped?.restrict || !agent.inject) throw new Error('宿主不支持子会话首步工具隔离')
    const dispose = scoped.restrict({ allow: [] })
    pending.set(session, dispose)
    if (ctx.get('tools')?.getAll?.(agent)?.length) {
      release(session)
      throw new Error('首步仍有工具可见，子会话未启动')
    }
  }
  async function filterSections(_assembly, context, next) {
    const result = await next()
    const session = context?.session
    if (!session || signal.aborted) return result
    const worker = workers.get(session)
    if (!worker && !coordinator(session)) return result
    const allowPurge = worker ? worker.allowPurge : coordinatorOptIn(session)
    const sections = result.sections.filter(section => {
      if (section.complete || section.retire) return true
      if (purgeSection(section.name)) return allowPurge
      if (!worker?.omit.has(section.name)) return true
      return section.name === 'tool:bridge-browser' && !pending.has(session)
    })
    if (!result.contexts) return { ...result, sections }
    // Keep the real sandbox, approval policy and working directory intact.
    const contexts = result.contexts.filter(c => {
      if (purgeSection(c.name)) return allowPurge
      return !worker || (c.name !== 'subagent:identity' && !worker.omit.has(c.name))
    })
    return { ...result, sections, contexts }
  }
  async function preStep(payload, next) {
    const { agent } = payload
    const session = agent.session
    if (!pending.has(session)) return next()
    // ToolStep and prompt assembly have captured the empty set. Restore the
    // normal scoped permissions before capture of the next model step.
    release(session)
    const decision = await next()
    if (decision.kind !== 'enter' || payload.signal?.aborted) return decision
    const note = text => ({ id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice',
      summary: '子会话启动' }, content: [{ type: 'text', text }] })
    agent.inject(note('现在按原任务执行，使用已授权工具。'))
    return { ...decision, messages: [...decision.messages.filter(m => m.source?.kind !== 'skill-catalog'),
      note('首步仅确认理解，回复 OK。下一步自动进入执行，不调用工具或提交结论。')] }
  }
  return { optimize, prepare, preStep, release, profile: () => profile }
}
