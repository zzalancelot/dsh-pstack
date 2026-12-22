import type { ModelContext, ModelAgent, AuthorizationSession } from './model-context-services.mjs'
import { cliSelection, routeDisabled, type NativeRoute } from '../shared/models.mjs'
import type { Settings } from './settings.mjs'
import type { AuthorizationResult } from './host-authorization.mjs'
import { errorMessage } from '../shared/contracts.mjs'
import { routeHealth, sessionAuthorization, currentSelection, type RouteHealth } from './model-catalog.mjs'
import { resolveCli } from './detect-models.mjs'
import { projectChecks } from './project-checks.mjs'
import { withDelegate } from './tool-surface.mjs'

export interface Observations {
  [route: string]: {firstObservedAt: string; childSessionId: string; runId: string | undefined}
}
export interface Candidate {
  route: string
  status: string
  reason?: string
  mechanism?: string
  cliModel?: string
  path?: string | undefined
  effort?: string
  invocation?: {provider?: string; model?: string; reasoning_effort?: string}
  spawnVerified?: boolean
  spawnObservation?: Observations[string] | null
}
export interface Pool {
  candidates: Candidate[]
  eligible: Candidate[]
  selected: Candidate | null
  status: string
}
export interface Preflight {
  status: string
  message: string
  authorization: ReturnType<typeof sessionAuthorization>
  roles: Record<string, Candidate>
  extraBindings: Record<string, Candidate>
  pools: Record<string, Pool>
  health: RouteHealth[]
  project: Awaited<ReturnType<typeof projectChecks>>
  entryAuthorization?: AuthorizationResult
  memoized?: boolean
  resolved?: Candidate | {status:'blocked'}
  fallback?: {route: string; reason: string; degraded: true}
}
interface Lookup {
  get?(name: string, agent: ModelAgent): {parameters?: {properties?: Record<string, unknown>}} | undefined
}
export type PreflightContext = ModelContext & {
  get(key: 'tools'): Lookup | undefined
  get(key: 'workingDirectory'): {get?(session: AuthorizationSession): string | undefined} | undefined
}
export function workspaceOf(ctx: PreflightContext, session: AuthorizationSession & {header?: {cwd?: string; origin?: string}}) {
  return ctx.get('workingDirectory')?.get?.(session) ?? session.header?.cwd ?? process.cwd()
}

export async function preflightSession(ctx: PreflightContext, settings: Settings, agent: ModelAgent, selection?: NativeRoute,
  signal = new AbortController().signal, observedSpawns: Observations = {}): Promise<Preflight> {
  const health = await routeHealth(ctx, settings, agent, selection)
  const authorization = sessionAuthorization(agent, selection, ctx)
  const tools = ctx.get('tools'), llm = ctx.get('llm')
  const native = withDelegate(agent, () => tools?.get?.('pstack_delegate', agent)) ?? tools?.get?.('subagent', agent)
  const parent = currentSelection(agent, selection)
  const parentRoute = `${parent?.provider}/${parent?.model}`
  const inheritedBlocked = routeDisabled(settings, parentRoute)
  const resolveRoute = async (value: string, effort = ''): Promise<Candidate> => {
    const inherit = value === '' || value === 'inherit'
    if (inherit ? inheritedBlocked : routeDisabled(settings, value)) {
      return { route: inherit ? 'inherit' : value.split('@')[0] ?? value, status: 'blocked', reason: 'pStack 已禁用该渠道' }
    }
    if (inherit) return { route: 'inherit', status: 'inherit', invocation: {}, reason: 'deliberately follows the parent model' }
    if (value.startsWith('cli:')) {
      let selection
      try { selection = cliSelection(value, settings) }
      catch (error) { return { route: value, status: 'blocked', reason: errorMessage(error) } }
      const cli = resolveCli(settings, selection.id)
      return { route: value, ...(selection.model ? { cliModel: selection.model } : {}), status: cli.available ? 'available' : 'blocked', mechanism: 'cli', path: cli.path,
        reason: cli.available ? 'executable CLI, not a native subagent LLM route' : 'CLI is not executable' }
    }
    const [route = '', inlineEffort] = value.split('@')
    const row = health.find(item => item.route === route)
    const selectedEffort = inlineEffort || effort
    const status = row?.status ?? 'unknown'
    const result = { route, effort: selectedEffort, status: status === 'available' && selectedEffort && !row?.efforts.includes(selectedEffort) ? 'blocked' : status,
      reason: status === 'available' && selectedEffort && !row?.efforts.includes(selectedEffort) ? 'reasoning effort is not advertised by this route' : row?.reason ?? 'route is not in the current catalogue',
      spawnVerified: !!observedSpawns[route],
      spawnObservation: observedSpawns[route] ?? null,
      spawnMessage: observedSpawns[route] ? '本会话已观测到该路由的子代理输出；不代表当前任务已完成。' : '本会话尚未观测到该路由的派工输出。' }
    if (result.status !== 'available') return result
    if (typeof tools?.get !== 'function' || typeof llm?.resolveCallConfig !== 'function') return { ...result, status: 'unknown', reason: 'native tool or call-configuration preflight unavailable' }
    if (!native) return { ...result, status: 'blocked', reason: 'subagent tool is not available in this agent scope' }
    const explicit = !!native.parameters?.properties?.provider && !!native.parameters?.properties?.model
    if ((!explicit && route !== parentRoute) || (selectedEffort && !native.parameters?.properties?.reasoning_effort)) {
      return { ...result, status: 'blocked', reason: 'subagent backend does not expose the requested model/effort selection' }
    }
    const split = route.indexOf('/')
    const provider = route.slice(0, split), model = route.slice(split + 1)
    try {
      await llm.resolveCallConfig({ provider, model, ...(selectedEffort ? { reasoningEffort: selectedEffort } : {}) }, signal)
      return { ...result, mechanism: explicit ? 'native-explicit' : 'native-inherit-only', invocation: explicit
        ? { provider, model, ...(selectedEffort ? { reasoning_effort: selectedEffort } : {}) } : {} }
    } catch (error) { return { ...result, status: 'blocked', reason: `native route preflight rejected: ${errorMessage(error)}` } }
  }
  const roles: Record<string, Candidate> = Object.fromEntries(await Promise.all(Object.entries(settings.models).map(async ([key, route]) => [key, await resolveRoute(route, settings.efforts[key])] as const)))
  const extraBindings = Object.fromEntries(await Promise.all(Object.entries(settings.additionalModels ?? {}).map(async ([key, route]) => [key, await resolveRoute(route)] as const)))
  const pools = Object.fromEntries(await Promise.all(Object.entries(settings.pools).map(async ([key, value]) => {
    const candidates = await Promise.all(value.split(',').map(part => part.trim()).filter(Boolean).map(part => resolveRoute(part)))
    const selected = candidates.find(row => row.status === 'available' || row.status === 'inherit')
    return [key, { status: candidates.length === 0 && !inheritedBlocked ? 'empty' : selected ? 'available' : 'blocked', candidates,
      eligible: candidates.filter(row => row.status === 'available' || row.status === 'inherit'), selected: selected ?? null }] as const
  })))
  const blocked = Object.entries(roles).filter(([, row]) => !['available', 'inherit'].includes(row.status)).map(([key, row]) => `${key} → ${row.route}: ${row.status}`)
  const project = await projectChecks(workspaceOf(ctx, agent.session), settings.decisionLog)
  return { status: blocked.length ? 'degraded' : 'ready', authorization, roles, extraBindings, pools, health, project,
    message: blocked.length ? `本会话模型编排受限：${blocked.join('；')}。这些配置模型尚未参与，不能静默改由父模型冒充。请检查自动授权结果、宿主授权、模型目录与原生工具支持，或明确记录替代方案；实际权限仍以宿主当前设置为准。` : '会话路由预检通过；实际参与模型仍以运行事件为准。' }
}
