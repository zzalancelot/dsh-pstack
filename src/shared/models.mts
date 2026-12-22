import { isRecord } from './contracts.mjs'

/** A route names a model within one provider. Effort is a per-use setting. */
export interface NativeRoute { provider: string; model: string }
export type ModelRoute = { kind: 'inherit' } | { kind: 'cli'; id: string } | ({ kind: 'model' } & NativeRoute)
export interface ProviderPolicy {
  disabledProviders?: readonly string[]
  disabledClis?: readonly string[]
}

export function validCliList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(id => typeof id === 'string' && /^[\w.-]+$/.test(id))
}

export function validProviderList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(id => typeof id === 'string' && /^[^/\s,]+$/.test(id) && !id.startsWith('cli:'))
}

export function routeDisabled(policy: ProviderPolicy, route: string) {
  const value = route.trim()
  if (value.startsWith('cli:')) return policy.disabledClis?.includes(splitEffort(value)[0].slice(4)) === true
  const [provider] = splitRoute(value)
  return !!provider && policy.disabledProviders?.includes(provider) === true
}

export interface CliSettings extends ProviderPolicy {
  cliPaths?: Record<string, string>
  cliModels?: Record<string, string>
  extraClis?: string
}

export const supportsCliModel = (id: string) => id === 'codex' || id === 'cursor'

export function validCliModel(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:+/-]{0,127}$/.test(value)
}

// Only CLI pool entries use @ for a model. Native routes still use it for effort.
export function cliSelection(route: string, settings: CliSettings) {
  const [base, inline] = splitEffort(route)
  const id = base.slice(4)
  const model = inline || settings.cliModels?.[id] || ''
  if ((route.includes('@') && !inline) || (model && (!supportsCliModel(id) || !validCliModel(model)))) {
    throw new Error('CLI 不支持指定模型或模型 ID 无效。')
  }
  return { id, model }
}

export interface CliModelUsage {
  cli: string
  requested: string
  configured: string
  reported: string
}

export function readCliUsage(value: unknown): CliModelUsage | undefined {
  if (!isRecord(value) || typeof value.cli !== 'string' || !supportsCliModel(value.cli)) return
  const { cli, requested, configured, reported } = value
  if ((requested === '' || validCliModel(requested)) && (configured === '' || validCliModel(configured)) &&
      (reported === '' || validCliModel(reported))) return { cli, requested, configured, reported }
  return
}

export function cliModelLabel(info: CliModelUsage) {
  const request = info.requested || (info.configured ? `CLI 默认（配置为 ${info.configured}）` : 'CLI 默认')
  return `${info.cli} · 请求模型 ${request} · CLI 回报 ${info.reported || '未确认'}`
}

export interface LocalCli {
  id: string
  command: string
  args?: string[]
  enabled?: boolean
  path?: string
  available: boolean
  source?: 'scan' | 'acp' | 'extra' | 'override'
  override?: string
}

export function splitRoute(route: string): [string, string] {
  const cut = (route ?? '').indexOf('/')
  return cut === -1 ? ['', route] : [route.slice(0, cut), route.slice(cut + 1)]
}

export function splitEffort(candidate: string): [string, string] {
  const at = candidate.indexOf('@')
  return at === -1 ? [candidate, ''] : [candidate.slice(0, at), candidate.slice(at + 1)]
}

export function isNativeRoute(value: unknown): value is NativeRoute {
  return typeof value === 'object' && value !== null && 'provider' in value && 'model' in value &&
    typeof value.provider === 'string' && !!value.provider && typeof value.model === 'string' && !!value.model
}

export const nativeKey = (route: NativeRoute) => route.provider + '/' + route.model

/** Stored roles and pools use cli:id, while verificationCli contains only id. */
export function parseModelRoute(value: string): ModelRoute | undefined {
  if (value === 'inherit') return { kind: 'inherit' }
  if (value.startsWith('cli:')) return value.length > 4 ? { kind: 'cli', id: value.slice(4) } : undefined
  if (!/^[^/\s]+\/\S+$/.test(value)) return undefined
  const [provider, model] = splitRoute(value)
  return { kind: 'model', provider, model }
}

export const ROLES = [
  { key: 'feature-refactoring', label: '开发重构', hint: '改代码与结构', shape: 'single', upstream: 'feature, refactoring' },
  { key: 'bug-fix', label: '缺陷修复', hint: '定位并修一个 bug', shape: 'single', upstream: 'bug-fix' },
  { key: 'perf-issue', label: '性能优化', hint: '先测量再优化', shape: 'single', upstream: 'perf-issue' },
  { key: 'hillclimb', label: '持续优化', hint: '一步步爬到目标', shape: 'single', upstream: 'hillclimb' },
  { key: 'judgment-and-prose', label: '评审撰文', hint: '评审与文档', shape: 'single', upstream: 'judgment and prose' },
] as const

export const POOLS = [
  { key: 'strong', label: '强', hint: '错了代价高', detail: '开发重构、性能优化、评审撰文' },
  { key: 'medium', label: '中', hint: '要推理但范围窄', detail: '缺陷修复、对抗评审' },
  { key: 'weak', label: '弱', hint: '反复跑的活', detail: '持续优化、并行执行' },
] as const

export type RoleKey = (typeof ROLES)[number]['key']
export type PoolKey = (typeof POOLS)[number]['key']
