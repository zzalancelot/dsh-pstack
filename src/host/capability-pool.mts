import { writers } from './write-tools.mjs'
import { idleDefaults, isIdlePolicy, type IdlePolicy, type ToolGroup } from '../shared/tool-idle.mjs'
import { isRecord } from '../shared/contracts.mjs'
import type { Agent, CapabilityContext, Entry, Event, Job, Prompt, Session, State, TaskView, Tool } from './capability-services.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile, rm } from 'node:fs/promises'
import { skillCategory } from './worker-skills.mjs'

// These sets are also used by the execution guard. A provider's description,
// cached classification or a model reply can never confer tool authority.
export const readers = new Set(['read','read_file','grep','glob','ls','list_directory','search_files','todo_write'])
export const observations = new Set([
  'remote_list_hosts', 'remote_get_host', 'remote_list_sessions', 'remote_read_session',
  'remote_list_workspaces', 'remote_list_presets', 'remote_list_host_web_services', 'remote_get_operation',
])
export const leasedTool = (name: string) => /^(?:artemis_|mobile_|browser_)/.test(name)
export { writers }
const core = new Set(['pstack_work','pstack_check','pstack_resource'])
const standard = new Set(['pstack_verify','pstack_closeout','pstack_collaboration','pstack_subagent','pstack_implement','wait_agent','close_agent'])
export const selectable = ['filesystem.read', 'filesystem.write', 'browser', 'mobile', 'remote.read']
export const advisory = ['network','desktop','database','git','office','automation','other']
const groups: [string, RegExp][] = [
  ['network', /web_search|web_fetch|fetch|search|http/i],
  ['desktop', /cua_|desktop|computer.use/i],
  ['database', /sql|database|redis|mongo/i],
  ['git', /github|gitlab|git_/i],
  ['office', /office|sheet|slides|document|notion/i],
  ['automation', /schedule|workflow|job_|automation/i],
]
// Mapping for accounting does not make shell or patch requestable via the
// managed worker protocol.
export function toolGroup(name: string): ToolGroup | undefined {
  if (name === 'bash') return 'shell'
  if (name === 'apply_patch') return 'filesystem.write'
  return authorizedGroup(name)
}
function authorizedGroup(name: string): ToolGroup | undefined {
  if (readers.has(name)) return 'filesystem.read'
  if (writers.has(name)) return 'filesystem.write'
  if (observations.has(name)) return 'remote.read'
  if (leasedTool(name)) return name.startsWith('browser_') ? 'browser' : 'mobile'
  return undefined
}
function classify(t: Tool) {
  const key = authorizedGroup(t.name)
  if (key) return key
  if (core.has(t.name) || standard.has(t.name)) return 'protocol'
  return groups.find(([, re]) => re.test(t.name + ' ' + (t.description ?? '')))?.[0] ?? 'other'
}
const aliases: [ToolGroup, RegExp][] = [
  ['filesystem.read', /read|glob|grep|source.search|file.search|读取|搜索|查找|目录/i],
  ['filesystem.write', /write|edit|修改|编辑|写入/i],
  ['browser', /browser|playwright|浏览器/i], ['mobile', /mobile|android|artemis|手机|安卓/i],
  ['remote.read', /remote|远程主机/i],
]
function selectableGroup(value: string): value is Exclude<ToolGroup, 'shell'> {
  return selectable.includes(value)
}
function resolveNeed(value: string) {
  if (selectableGroup(value)) return value
  if (/^mcp[_:.]/i.test(value)) return undefined
  return authorizedGroup(value) ?? aliases.find(([, re]) => re.test(value))?.[0]
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
async function save(dir: string, name: string, value: unknown) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const target = join(dir, name), temp = target + '.' + randomUUID()
  try {
    await writeFile(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temp, target)
  } finally { await rm(temp, { force: true }) }
}
type Rule = 'on-demand' | 'automatic' | 'disabled'
const validRule = (key: string, value: unknown): value is Rule =>
  selectable.includes(key) && (value === 'on-demand' || value === 'automatic' || value === 'disabled')
export function capabilityNeeds(text: string): string[] | undefined {
  let needs: unknown
  try { if (text.length <= 2048) needs = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')).needs } catch {}
  if (!Array.isArray(needs) || needs.length > 12 || !needs.every(n => typeof n === 'string' && n.length <= 160)) return
  return needs
}

const firstInstruction = 'Reply only with JSON {"needs":[]} listing required groups (' + selectable.join(', ') + '). No actions yet.'
const continueInstruction = 'Execute now. Request missing or idle tools via pstack_work(action="capabilities", capability="group"). Register scopes before writes and acquire resources before device or browser use.'
const featureWords = ['query','database','table','row','schema','repository','commit','issue','branch','pull',
  'spreadsheet','document','presentation','page','url','network','screen','window','click','schedule','job','timer']
function features(tool: Tool) {
  const text = (tool.name + ' ' + (tool.description ?? '') + ' ' + Object.keys(tool.parameters?.properties ?? {}).join(' ')).toLowerCase()
  return featureWords.filter(word => text.includes(word))
}
interface InventoryRow {
  kind: 'tool' | 'skill' | 'prompt'
  name: string
  provider: string | undefined
  key: string
  hash: string
  chars: number
  category: string
}

interface Inventory { version: 1; fingerprint: string; rows: InventoryRow[] }

function isInventory(value: unknown): value is Inventory {
  return isRecord(value) && value.version === 1 && typeof value.fingerprint === 'string' &&
    Array.isArray(value.rows) && value.rows.every(row => isRecord(row) &&
      (row.kind === 'tool' || row.kind === 'skill' || row.kind === 'prompt') &&
      typeof row.key === 'string' && typeof row.hash === 'string' && typeof row.name === 'string' &&
      (row.provider === undefined || typeof row.provider === 'string') &&
      typeof row.chars === 'number' && typeof row.category === 'string')
}

export function createCapabilityPool(ctx: CapabilityContext, dir: string, signal: AbortSignal, labels: () => Record<string,string> = () => ({})) {
  function load(file: string): unknown {
    try { return JSON.parse(readFileSync(join(dir, file), 'utf8')) } catch { return null }
  }
  const overrides = load('capability-overrides.json')
  let idle: IdlePolicy = isRecord(overrides) && isIdlePolicy(overrides.idle)
    ? overrides.idle : { enabled: true, steps: { ...idleDefaults } }
  let rules: Record<string, Rule> = {}
  if (isRecord(overrides)) {
    for (const [key, value] of Object.entries(overrides)) if (validRule(key, value)) rules[key] = value
  }
  const mode = (group: string) => rules[group] ?? 'on-demand'
  const snapshot = load('capabilities.json')
  let cached: Inventory | null = isInventory(snapshot) ? snapshot : null
  const sessions = new WeakMap<Session, State>(), masks = new Map<Session, () => void>()
  const available = (agent?: Agent) => ctx.get('tools')?.getAll?.(agent) ?? []
  function known(session: Session, tool: string) {
    return sessions.get(session)?.known?.has(tool)
  }
  let preview: { name: string; chars: number }[] | undefined
  function bind(agent: Agent, job: Job, current: State['current']) {
    const prior = sessions.get(agent.session)
    if (prior && prior.id === job.taskId && prior.agent === agent && prior.job.clarifying === job.clarifying &&
        prior.job.routing === job.routing && prior.job.mode === job.mode && prior.job.native === job.native &&
        prior.job.nativeLite === job.nativeLite) {
      prior.current = current
      return
    }
    release(agent.session)
    sessions.set(agent.session, { id: job.taskId, agent, current, job, needs: new Map(),
      visible: new Set(), running: new Map(), expired: new Set() })
  }
  // Keep native Lite's core tools available without a capability negotiation.
  // Use the live policy at capture and again at dispatch, including when a
  // setting changed since the model's last step.
  function allowsNativeLite(name: string, task: NonNullable<TaskView['task']>, readOnly?: boolean) {
    if (task.role !== 'worker' || task.paused || task.park || task.approvalId || task.replan) return false
    if (observations.has(name)) {
      const rule = mode('remote.read')
      return rule === 'automatic' || (rule === 'on-demand' && !!task.requiredCapabilities?.includes('remoteInventory'))
    }
    const read = mode('filesystem.read') !== 'disabled'
    if (readers.has(name)) return read
    if (readOnly || task.parentReadOnly || mode('filesystem.write') === 'disabled') return false
    if (name === 'bash') return read && (!task.permissionMode || task.permissionMode === 'inherit')
    return writers.has(name)
  }
  function admits(state: State, name: string, view?: TaskView) {
    if (state.job.nativeLite) return state.job.mode === 'lite' && !view?.closing && view?.task?.id === state.id &&
      allowsNativeLite(name, view.task, view.readOnly)
    if (state.job.routing) return name === 'pstack_route' || (!!view?.task?.exploring &&
      view.task.id === state.id && !view.task.paused && !view.task.park && name !== 'todo_write' &&
      readers.has(name) && mode('filesystem.read') !== 'disabled' && state.needs.has('filesystem.read'))
    if (state.job.clarifying) return name === 'pstack_clarify'
    if (state.job.native) {
      if (name === 'pstack_worker') return true
      if (name === 'bash') return state.needs.has('shell') && mode('filesystem.read') !== 'disabled'
      if (name === 'apply_patch') return !view?.readOnly && state.needs.has('filesystem.write') && mode('filesystem.write') !== 'disabled'
      if (!readers.has(name) && !writers.has(name)) return false
    }
    // A validated L2 PASS freezes the check set. If a reviewer reopens
    // the report, the ordinary review tools return on the next capture.
    if (view?.closing) return name === 'pstack_verify' || name === 'pstack_closeout'
    if (core.has(name)) return true
    if (standard.has(name)) return state.job.mode === 'standard'
    const group = authorizedGroup(name)
    const createSurface = name==='write' && !state.job.native && view?.task?.taskType==='development' &&
      (!view.task.writeScopes?.length || view.task.writeScopes.every(file=>view.task?.createOnly?.includes(file))) &&
      (state.job.directWorker || view.task.intakeStart!=null)
    if (!group || mode(group) === 'disabled' || !(createSurface || mode(group) === 'automatic' || state.needs.has(group))) return false
    const task = view?.task
    if (!task || task.id !== state.id) return false
    // Direct development already registers a plan. L2 tracks numbered criteria.
    if (name === 'todo_write' && ((task.role === 'acceptance' && task.acceptanceLevel === 'L2') ||
        (!state.job.native && task.role === 'worker' && task.intakeStart != null && task.taskType === 'development'))) return false
    if (group === 'filesystem.read') return true
    if (task.status === 'starting') return false
    if (group === 'remote.read') return true
    if (name==='write' && !task.writeScopes?.length && !view?.readOnly && task.role==='worker' && !task.park && !task.paused &&
        !task.parentReadOnly && !task.approvalId && !task.replan && task.routing!=='pending') return true
    if (!task.granted || task.role === 'acceptance' || task.park || task.paused) return false
    if (writers.has(name)) return !view?.readOnly && (state.job.native || !!task.writeScopes?.length)
    const pools = task.resourcePools?.filter(p => p.guardTools?.includes(name))
    return !!pools?.length && pools.every(p => task.resourceLease?.resources.some(r => r.name === p.name))
  }
  function request(agent: Agent, value: unknown) {
    const state = sessions.get(agent.session)
    if (!state || state.agent !== agent || state.job.nativeLite || typeof value !== 'string' || !value.trim() || value.length > 160) return { status: 'unavailable' }
    if (state.job.native && value === 'shell' && mode('filesystem.read') !== 'disabled' && available(agent).some(t => t.name === 'bash')) {
      touch(state, 'shell')
      return { status: 'granted', category: 'shell', tools: ['bash'] }
    }
    const group = resolveNeed(value.trim())
    if (!group || mode(group) === 'disabled') return { status: 'unavailable' }
    const view = state.current()
    if (!view?.task || view.task.id !== state.id) return { status: 'unavailable' }
    const names = available(agent).map(t => t.name).filter(n => authorizedGroup(n) === group)
    if (!names.length || (group === 'filesystem.write' && view.readOnly)) return { status: 'unavailable' }
    touch(state, group)
    const tools = names.filter(n => admits(state, n, view))
    if (tools.length) return { status: 'granted', category: group, tools }
    return { status: 'pending', category: group, requires: group === 'filesystem.write' ? 'writeScopes' : 'resource lease' }
  }
  // restrict() covers inherited tools only. Some plugins (notably CUA)
  // register directly on the agent. Keep the original execution host's
  // definitions and identity, narrowing its view only during ToolStep capture.
  let diagnostic: { key: string; status: string; tools: string[] } | undefined, changingView = false
  // setHosts notifies tools/change synchronously. Installing a temporary
  // worker view must not trigger a fresh inventory scan at every step.
  function changeView<T>(operation: () => T) {
    const previous = changingView
    changingView = true
    try { return operation() } finally { changingView = previous }
  }
  function record(agent: Agent, names: string[], status: string) {
    const unique = [...new Set(names)].sort()
    const key = JSON.stringify([agent.session.id, status, unique])
    if (diagnostic?.key === key) return
    diagnostic = { key, status, tools: unique }
    ctx.logger?.warn?.(`pstack ${agent.session.id} ${status}: ${unique.join(', ')}`)
  }
  function isolationError(agent: Agent, names: string[], cause?: unknown) {
    record(agent, names, 'blocked')
    return new Error('工具隔离失败，已阻止模型请求。残留工具 ' + names.join(', '), { cause })
  }
  function mask(agent: Agent, allowed: Set<string>, first = false, coordinator = false) {
    const scoped = agent.ctx.get('tools')
    const known = sessions.get(agent.session)?.known
    if (!first && !coordinator && !known) throw new Error('Tool inventory unavailable')
    const deny = first || coordinator ? [] : [...(known ?? [])].filter(n => n !== 'run_code' && !allowed.has(n))
    // Dynamic pstack tools from include() are not necessarily restrictable
    // inherited names. Filter the selected host itself for this viewer.
    const direct = coordinator && typeof scoped.selectRoot === 'function' && typeof scoped.setHosts === 'function'
    const restore = coordinator ? (direct ? undefined : scoped.restrict({ allow: [...allowed] })) :
      first || deny.length ? scoped.restrict(first ? { allow: [] } : { deny }) : undefined
    let removeHost: (() => void) | undefined
    const dispose = () => {
      try { if (removeHost) changeView(removeHost) } finally { restore?.() }
    }
    let residual: string[] | undefined
    try {
      residual = available(agent).map(t => t.name).filter(n => !allowed.has(n))
      if (!direct && !residual.length) return dispose
      if (typeof scoped.selectRoot !== 'function' || typeof scoped.setHosts !== 'function')
        throw new Error('DSH scoped tool host unavailable')
      const original = scoped.selectRoot(agent)
      // Delegate to the selected host, not the raw base registry: the host
      // can enforce remote routing, policy and transformations of its own.
      const setHosts = scoped.setHosts.bind(scoped)
      removeHost = changeView(() => setHosts({
        include: () => () => {},
        get: (name, viewer) => viewer !== agent || allowed.has(name) ? original.get(name, viewer) : undefined,
        getAll(viewer) {
          const entries = original.getAll(viewer)
          return viewer === agent ? entries.filter(t => allowed.has(t.name)) : entries
        },
      }))
      const leaked = available(agent).map(t => t.name).filter(n => !allowed.has(n))
      if (leaked.length) {
        residual = leaked
        throw new Error('DSH tool host did not isolate declarations')
      }
      record(agent, residual, 'filtered')
      return dispose
    } catch (error) {
      dispose()
      if (residual?.length) throw isolationError(agent, residual, error)
      throw error
    }
  }
  function verify(agent: Agent, declarations: Tool[] | undefined, first: boolean) {
    const state = sessions.get(agent.session)
    if (!declarations || (!first && !state)) return
    const view = first ? undefined : state?.current()
    const leaked = declarations.map(t => t.name).filter(name =>
      first || !state || (state.fallback ? name !== (state.job.native ? 'pstack_worker' : 'pstack_work') : !admits(state, name, view)))
    if (leaked.length) throw isolationError(agent, leaked)
    if (state && !first) {
      const offered = new Set(declarations.map(tool => toolGroup(tool.name)))
      for (const group of state.visible) if (!offered.has(group)) state.visible.delete(group)
    }
  }
  function release(session: Session) {
    const dispose = masks.get(session)
    masks.delete(session)
    dispose?.()
  }
  function capture(session: Session, fallback = false) {
    const state = sessions.get(session)
    if (!state) return
    release(session)
    if (fallback && !state.job.nativeLite) state.fallback = true
    const { agent } = state
    const view = state.current()
    // The live task becomes visible after prompt admission. Bind file needs
    // once at capture, never on later steps after an idle eviction.
    const task = view?.task
    const fileWork = task?.taskType === 'development' || task?.taskType === 'research'
    const routed = task?.role === 'worker' && (task.intakeStart != null || state.job.directWorker)
    const review = task?.role === 'acceptance' && task.acceptanceLevel === 'L2'
    const managed = !state.job.nativeLite && !state.job.native && !state.job.routing && !state.job.clarifying
    if (managed && !state.workflowLoaded &&
        task?.id === state.id && fileWork && (routed || review)) {
      state.workflowLoaded = true
      if (mode('filesystem.read') !== 'disabled') touch(state, 'filesystem.read')
    }
    // Preparation may have idled the write tools before the first edit.
    // Re-select once on recovery. admits still checks the live grant, tool
    // policy and task status on every capture, including later idle expiry.
    if (managed && !state.recoveryLoaded &&
        task?.id === state.id && task.resumedBeforeWrite && task.role === 'worker' &&
        task.taskType === 'development' && task.granted && task.writeScopes?.length &&
        !task.paused && !task.park && !view?.readOnly && !view?.closing) {
      state.recoveryLoaded = true
      if (mode('filesystem.read') !== 'disabled') touch(state, 'filesystem.read')
      if (mode('filesystem.write') !== 'disabled') touch(state, 'filesystem.write')
    }
    state.known = new Set(available(agent).map(t => t.name))
    const allowed = new Set([...state.known].filter(n =>
      state.fallback ? n === (state.job.native ? 'pstack_worker' : 'pstack_work') : admits(state, n, view)))
    masks.set(session, mask(agent, allowed))
    state.visible.clear()
    for (const name of allowed) {
      const group = toolGroup(name)
      if (group && state.needs.has(group)) state.visible.add(group)
    }
  }
  // Charge only groups offered on this step. Requesting/using a group
  // removes it from this step's idle candidates until the next capture.
  function touch(state: State, group: ToolGroup) {
    state.needs.set(group, 0)
    state.visible.delete(group)
    state.expired.delete(group)
  }
  function used(state: State, group?: ToolGroup) {
    if (group && state.needs.has(group)) touch(state, group)
  }
  // Page and inventory calls go through a permanent protocol tool. They may
  // refresh an existing selection, but never grant a missing capability.
  function noteUse(agent: Agent, name: string) {
    const state = sessions.get(agent.session)
    if (state?.agent === agent) used(state, toolGroup(name))
  }
  function finishStep(state: State) {
    const task = state.current()?.task
    if (!task || task.id !== state.id || task.paused || task.park) return
    const running = new Set(state.running.values())
    for (const group of state.visible) {
      if (!idle.enabled || mode(group) !== 'on-demand' || running.has(group)) {
        state.needs.set(group, 0)
        continue
      }
      const count = (state.needs.get(group) ?? 0) + 1
      if (count < idle.steps[group]) state.needs.set(group, count)
      else {
        state.needs.delete(group)
        state.expired.add(group)
      }
    }
  }
  function takeExpired(session: Session) {
    const state = sessions.get(session)
    if (!state?.expired.size) return
    const groups = state.expired
    state.expired = new Set()
    return groups
  }
  function event(session: Session, e: Event) {
    const state = sessions.get(session)
    if (!state) return
    if (e.surfaceOp?.op === 'replace') return
    if (e.type === 'tool/call' && e.data?.name) {
      const group = toolGroup(e.data.name)
      if (group && e.data.callId) state.running.set(e.data.callId, group)
      used(state, group)
    }
    if (e.type === 'tool/result') {
      const id = e.data?.message?.toolCallId ?? e.data?.message?.source?.callId ?? e.data?.callId
      if (id) {
        used(state, state.running.get(id))
        state.running.delete(id)
      }
    }
    if (e.type === 'assistant/message') {
      for (const part of e.data.message?.content ?? []) {
        if (part.type === 'tool-call' && part.name) used(state, toolGroup(part.name))
      }
    }
    if (e.type === 'turn/end') {
      state.running.clear()
      state.visible.clear()
      release(session)
      state.starting = state.expect = false
    }
    if (e.type === 'step/end') {
      const { turn, step } = e.data ?? {}
      if (turn !== undefined && step !== undefined) {
        if (state.lastStep && (turn < state.lastStep.turn || (turn === state.lastStep.turn && step <= state.lastStep.step))) return
        state.lastStep = { turn, step }
      }
      finishStep(state)
    }
    // Some hosts publish the completed assistant message only in history.
    // Resolve the request before freezing the very next tool view.
    if (e.type === 'step/end' && state.expect) {
      const last = session.snapshotEvents?.().findLast(x => x.type === 'assistant/message')
      if (last && last.data.turn === e.data?.turn && last.data.step === e.data?.step) event(session, last)
      state.expect = false
    }
    if ((e.type === 'turn/start' && !state.starting) || e.type === 'step/end') capture(session)
    if (e.type === 'assistant/message' && state.expect) {
      state.expect = false
      const text = e.data.message?.content?.filter(p => p.type === 'text').map(p => p.text).join('') ?? ''
      const needs = capabilityNeeds(text) ?? []
      for (const need of needs) if (selectableGroup(need) || (state.job.native && need === 'shell')) touch(state, need)
    }
  }
  // ToolStep is fixed before pre-step. Unmask for internal operations such
  // as pstack_check's guarded Bash call, then recapture at the step boundary.
  function start(session: Session) {
    const state = sessions.get(session)
    if (state) state.starting = true
  }
  function entered(session: Session) {
    release(session)
    const state = sessions.get(session)
    const fallback = state?.fallback
    if (state) state.fallback = false
    if (state?.starting) {
      state.starting = false
      state.expect = true
    }
    return fallback
  }
  signal.addEventListener('abort', () => { for (const key of masks.keys()) release(key) }, { once: true })
  function observe(result: Prompt, first: boolean) {
    if (first) preview = result.sections.map(s => ({ name: s.name, chars: s.text?.length ?? 0 }))
  }
  let chain: Promise<unknown> = Promise.resolve()
  function scan(input: { category?: unknown; mode?: unknown; idle?: unknown; candidates?: boolean } = {}, agent?: Agent) {
    const run = async () => {
      signal.throwIfAborted()
      if (!agent || sessions.has(agent.session)) {
        agent = ctx.get('agents')?.list?.().find(a => a.session && !sessions.has(a.session) && !a.session.header?.parentSession)
      }
      if (input.category !== undefined || input.mode !== undefined || input.idle !== undefined) {
        const next = { ...rules }
        if (input.category !== undefined || input.mode !== undefined) {
          if (typeof input.category !== 'string' || !validRule(input.category, input.mode)) throw new Error('无效的能力策略')
          next[input.category] = input.mode
        }
        const policy = input.idle === undefined ? idle : input.idle
        if (!isIdlePolicy(policy)) throw new Error('无效的回收策略')
        await save(dir, 'capability-overrides.json', { ...next, idle: policy })
        rules = next
        idle = policy
      }
      const previous = new Map((cached?.rows ?? []).filter(r => r?.key).map(r => [r.key,r]))
      const rows: InventoryRow[] = [], warnings: string[] = []
      function add(kind: InventoryRow['kind'], entry: Entry, category: () => string, fingerprint: unknown, chars: number) {
        const name = entry.name
        const provider = typeof entry.provider === 'string' ? entry.provider : name.match(/^mcp__(.+?)__/i)?.[1]
        const key = JSON.stringify([kind,provider,name])
        const old = previous.get(key)
        const hash = digest([key,fingerprint])
        rows.push(old?.hash === hash ? old : { kind, name, provider, key, hash, chars, category: category() })
      }
      const live = available(agent)
      if (!agent) warnings.push('无活动会话，仅显示宿主全局工具')
      const byName = new Map(live.map(t => [t.name, t]))
      for (const t of live) {
        const description = t.description ?? ''
        const schema = JSON.stringify(t.parameters ?? {})
        add('tool', t, () => classify(t), [description,schema], description.length + schema.length)
      }
      try {
        const skills = await ctx.get('skills')?.list?.({ scope: agent, cwd: agent?.session?.header?.cwd ?? process.cwd(), signal }) ?? []
        for (const s of skills) if (s.invocation?.modelInvocable !== false)
          add('skill', s, () => skillCategory(s), [s.description,s.whenToUse], s.description?.length ?? 0)
      } catch { warnings.push('当前宿主无法枚举技能') }
      try {
        const assembly = await ctx.get('systemPrompt')?.assemble?.({ signal, scope: agent })
        for (const s of assembly?.sections ?? []) add('prompt', s, () => s.name.startsWith('tool:') ?
          classify(byName.get(s.name.slice(5)) ?? { name: s.name.slice(5) }) : 'host', [s.text, byName.has(s.name.slice(5))], s.text?.length ?? 0)
      } catch { warnings.push('当前宿主无法枚举提示段') }
      rows.sort((a,b) => a.key.localeCompare(b.key))
      const fingerprint = digest([process.versions.node, process.versions.electron, rows.map(r => [r.key,r.hash])])
      const changed = rows.filter(r => previous.get(r.key)?.hash !== r.hash).length
      const removed = previous.size - rows.filter(r => previous.has(r.key)).length
      if (cached?.fingerprint !== fingerprint) {
        const next = { version: 1 as const, fingerprint, rows }
        await save(dir, 'capabilities.json', next)
        cached = next
      }
      const learned = labels()
      const categoryOf = (r: InventoryRow) => r.category === 'other' && advisory.includes(learned[r.hash] ?? '') ? learned[r.hash] : r.category
      if (input.candidates) return rows.filter(r => r.kind === 'tool' && r.category === 'other' &&
        !advisory.includes(learned[r.hash] ?? '')).map(r => ({ hash: r.hash, signals: features(byName.get(r.name) ?? { name: r.name }) }))
        .filter(r => r.signals.length).slice(0, 64)
      const categories = new Map(rows.filter(r => r.kind === 'tool').map(r => [r.name, categoryOf(r)]))
      return { fingerprint, changed, removed, warnings, rows: rows.map(r => ({
        kind: r.kind, name: r.name, provider: r.provider, chars: r.chars,
        category: r.kind === 'prompt' && r.name.startsWith('tool:') ? categories.get(r.name.slice(5)) ?? r.category : categoryOf(r),
      })), idle, policies: Object.fromEntries(selectable.map(g => [g,mode(g)])),
        firstInstruction, continueInstruction, preview,
        isolation: diagnostic && { status: diagnostic.status, tools: diagnostic.tools } }
    }
    const job = chain.then(run,run)
    chain = job
    return job
  }
  // Only the inventory is cached. Live tool capture always checks the host.
  let timer: NodeJS.Timeout | undefined
  function scheduleScan() {
    if (changingView || signal.aborted) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (!signal.aborted) void scan().catch(() => ctx.logger?.warn?.('pstack capability scan unavailable'))
    }, 500)
    timer.unref?.()
  }
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  function canReplay(agent: Agent, name: string) {
    const state = sessions.get(agent.session)
    return state?.agent === agent && available(agent).some(t => t.name === name && admits(state, name, state.current()))
  }
  function canRead(agent: Agent) {
    const state = sessions.get(agent.session)
    return state?.agent === agent && available(agent).some(t =>
      ['glob','list_directory','ls'].includes(t.name) && admits(state, t.name, state.current()))
  }
  return { allowsNativeLite, canReplay, canRead, noteUse, takeExpired, mask, verify, scan, scheduleScan, bind, request, capture, release, event, start, entered, known, observe, firstInstruction, continueInstruction }
}
