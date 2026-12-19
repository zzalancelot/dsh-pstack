import type { Agent, Controller, Session, Message } from './workspace-domain.mjs'
import type { Decision, WorkspaceContext, TaskExecution, Skill } from './workspace-services.mjs'
import { isRecord } from '../shared/contracts.mjs'
// Classify the coordinator's live skill pool, never a list supplied by a worker.
// Explicit names win over description matches (e.g. "review" in a PR workflow).
const categories: [string, string[], RegExp][] = [
  ['web', ['moli-websearch', 'moli-webfetch'], /网页|网络搜索|联网搜索|搜索引擎|抓取|爬虫|\bweb(?:fetch|search|page)?\b|fetch.url|crawl|scrap(?:e|ing)/i],
  ['browser', ['moli-cdp-server'], /浏览器|browser|playwright|\bcdp\b/i],
  ['desktop', ['computer-use'], /桌面|操作电脑|desktop|computer.use|\bcua\b/i],
  ['mobile', [], /手机|移动端|安卓|模拟器|android|\bios\b|mobile|artemis|\badb\b/i],
  ['office', ['office'], /表格|办公|文档处理|演示文稿|幻灯片|电子表|office|excel|\bword\b|ppt|pdf|xlsx|docx|spreadsheet|presentation/i],
  ['visual', ['canvas', 'visualize'], /可视化|图表|画布|绘图|visuali[sz]|canvas|chart|diagram/i],
  ['review', ['review-security', 'review-bugbot'], /审查|审计|代码评审|安全检查|安全评估|\breview|audit|security|bugbot/i],
  ['git', ['new-repo', 'split-to-prs', 'autopilot'], /仓库|分支|拉取请求|合并请求|\bgit\b|github|\bprs?\b|pull.request|\brepo(?:sitory)?\b/i],
  ['automation', ['automate', 'loop'], /自动化|定时|周期|循环|轮询|automate|automation|schedule|\bloop\b/i],
  ['dsh', ['dsh-doc', 'dsh-upgrade-plugin'], /\bdsh\b|deepseek.harness|插件升级/i],
  ['authoring', ['create-hook', 'create-rule', 'create-skill'], /编写技能|创建技能|创建规则|钩子|authoring|create.(?:skill|rule|hook)/i],
  ['sdk', ['agent-sdk-create-agent', 'sdk'], /\bsdk\b|创建代理|创建智能体/i],
  ['settings', ['statusline', 'update-cli-config', 'update-cursor-settings', 'origin'], /配置|设置|状态栏|settings|config|statusline/i],
  ['sharing', ['share'], /分享|备份|sharing|share\b|backup/i],
]

const normalize = (value: string) => value.trim().toLowerCase()
export function skillCategory(skill: Pick<Skill, 'name' | 'description' | 'whenToUse'>) {
  const known = categories.find(([, names]) => names.includes(skill.name))
  if (known) return known[0]
  // Give new providers a chance without grouping all unrecognized skills together.
  for (const hint of [skill.name, skill.description, skill.whenToUse]) {
    const match = hint && categories.find(([, , pattern]) => pattern.test(hint))
    if (match) return match[0]
  }
  return skill.name
}

function select(pool: Skill[], need: string) {
  const groups = new Map<string, Skill[]>()
  for (const skill of pool) {
    const key = skillCategory(skill)
    const entries = groups.get(key) ?? []
    entries.push(skill)
    groups.set(key, entries)
  }
  const group = groups.get(need)
  if (group) return { category: need, selected: group }
  const exact = pool.find(skill => skill.name === need)
  if (exact) return { category: skillCategory(exact), selected: [exact] }
  const matches = categories.filter(([key, , pattern]) => groups.has(key) && pattern.test(need)).map(([key]) => key)
  if (!matches.length) {
    for (const [key, skills] of groups) {
      if (skills.some(s => need.includes(s.name) || (need.length >= 2 &&
          [s.name, s.description, s.whenToUse].some(value => value && normalize(value).includes(need))))) matches.push(key)
    }
  }
  const category = matches[0], selected = category && groups.get(category)
  if (matches.length !== 1 || !selected) return { choices: matches }
  return { category, selected }
}

const permitted = (skill?: Skill): skill is Skill => skill?.invocation?.modelInvocable === true && skill.provider !== 'pstack' &&
  !['pstack', 'pstack-off', 'pill'].includes(skill.name)
const sameSkill = (a: Skill, b?: Skill): b is Skill => permitted(b) && a.name === b.name && a.provider === b.provider && a.path === b.path

// Only reuse instructions that are still present in the child's model-visible
// history. A compacted, pruned or changed skill must be sent in full again.
function retainedSkills(history: Message[]) {
  const retained = new Map<string, string>()
  for (const message of history) {
    if (message.source?.kind === 'compact-checkpoint') retained.clear()
    if (message.role !== 'tool' || message.isError) continue
    for (const part of message.content) {
      if (!part.text?.startsWith('{"status":"loaded","category":')) continue
      try {
        const body: unknown = JSON.parse(part.text)
        if (isRecord(body) && Array.isArray(body.skills)) for (const skill of body.skills) {
          if (isRecord(skill) && typeof skill.name === 'string') retained.set(skill.name, JSON.stringify(skill))
        }
      } catch { /* Truncated tool result. */ }
    }
  }
  return retained
}

export function coordinatorSkills(ctx: WorkspaceContext, controller: () => Controller, shutdown: AbortSignal) {
  // Keep the host's model-facing allowlist, including its exclusions and host
  // checks. The full catalog never enters a new worker's model history.
  const visibility = new WeakMap<Session, Set<string>>()
  function filter(agent: Agent, decision: Decision) {
    if (decision.kind !== 'enter') return decision
    const catalog = decision.messages.findLast(m => m.source?.kind === 'skill-catalog')
    if (!catalog) {
      visibility.delete(agent.session)
      return decision
    }
    visibility.set(agent.session, new Set(catalog.source?.entries?.map(s => s.name)))
    return { ...decision, messages: decision.messages.filter(m => m.source?.kind !== 'skill-catalog') }
  }

  async function request(tree: {session: Session, cwd: string | undefined}, exec: TaskExecution, capability: unknown, valid: () => boolean) {
    if (typeof capability !== 'string' || !capability.trim() || capability.length > 160)
      throw new Error('Provide a short capability or skill name (1–160 characters)')
    const registry = ctx.get('skills')
    const signal = AbortSignal.any([shutdown, exec.signal].filter(Boolean))
    const check = () => {
      signal.throwIfAborted()
      if (!valid()) throw new Error('Stale skill request')
    }
    check()
    const { agent: parent } = await controller().resolveAgent(tree.session.id)
    check()
    if (parent?.session !== tree.session || !registry?.list || !registry.get) return { status: 'unavailable' }
    const child = exec.agent
    const history = child.session.deriveMessages?.() ?? []
    const visible = visibility.get(child.session) ?? new Set(history
      .findLast(m => m.source?.kind === 'skill-catalog')?.source?.entries?.map(s => s.name))
    const wd = ctx.get('workingDirectory')
    const view = (scope: Agent) => {
      const host = wd?.host?.(scope.session)
      return { scope, cwd: host?.cwd ?? wd?.get?.(scope.session) ?? scope.session.header?.cwd, host: host?.id, signal }
    }
    const coordinator = view(parent), worker = view(child)
    if (coordinator.host !== worker.host || coordinator.cwd !== tree.cwd || worker.cwd !== tree.cwd)
      throw new Error('Skill workspace changed')
    const [pool, local] = await Promise.all([registry.list(coordinator), registry.list(worker)])
    check()
    const allowed = new Map(local.filter(s => visible.has(s.name)).map(s => [s.name, s]))
    const need = normalize(capability)
    const eligible = pool.filter(s => permitted(s) && sameSkill(s, allowed.get(s.name)))
    // An offered category such as review can share a name with a disabled skill.
    // Other unavailable names must not fall through to approximate matching.
    if (!eligible.some(s => skillCategory(s) === need) && (pool.some(s => s.name === need) || local.some(s => s.name === need)) &&
        !eligible.some(s => s.name === need)) return { status: 'unavailable' }
    const { category, selected, choices } = select(eligible, need)
    if (!selected) return choices.length ? { status: 'choose', categories: choices } : { status: 'unavailable' }
    const skills = [], reused = []
    const retained = retainedSkills(history)
    for (const entry of selected) {
      const skill = await registry.get(entry.name, worker)
      check()
      if (!sameSkill(entry, skill) || !skill.content?.trim()) continue
      const { name, content, resourceBase } = skill
      const row = { name, content, ...(resourceBase ? {resourceBase} : {}) }
      if (retained.get(name) === JSON.stringify(row)) reused.push(name)
      else skills.push(row)
    }
    if (!skills.length && !reused.length) return { status: 'unavailable' }
    return { status: 'loaded', category, skills, ...(reused.length && { alreadyInContext: reused }) }
  }
  return { filter, request }
}
