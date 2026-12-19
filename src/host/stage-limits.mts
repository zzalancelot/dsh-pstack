import type { StageLimits } from './settings.mjs'

type UsageKey = 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'
const usageKeys: UsageKey[] = ['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens']

interface EventData {
  usage?: Partial<Record<UsageKey | 'totalTokens', number>>
  callId?: string
  name?: string
  arguments?: string
  turn?: number
  step?: number
  message?: {
    source?: { callId?: string }
    toolCallId?: string
    isError?: boolean
    content?: { type: string; isError?: boolean; text?: string }[]
  }
}
interface StageEvent { type: string; data: EventData; surfaceOp?: { op: string } }
interface BudgetTask { stopReason?: string; role?: string; priorRounds?: number }

function parseOutput(text: string | undefined): Record<string, unknown> {
  if (!text) return {}
  try {
    const value: unknown = JSON.parse(text)
    if (value && typeof value === 'object' && !Array.isArray(value)) return { ...value }
  } catch { /* Ignore malformed arguments and tool errors. */ }
  return {}
}

// Inspect original host records only. Compaction appends replacement results;
// counting those would charge the same request or failure a second time.
export function stageUsage(events: StageEvent[]) {
  const calls = new Map<string, EventData>(), failures = new Map<string, number>(), batches = new Set<string>()
  let tokens = 0, models = 0, tools = 0, rounds = 0
  const counts = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }
  for (const { type, data, surfaceOp } of events) {
    if (surfaceOp?.op === 'replace') continue
    if (type === 'assistant/message' || type === 'assistant/attempt') {
      models++
      if (type === 'assistant/message') rounds++
      for (const key of usageKeys) counts[key] += data.usage?.[key] ?? 0
      const usage = data.usage
      if (usage) tokens += usage.totalTokens ?? usageKeys
        .reduce((n, key) => n + (usage[key] ?? 0), 0)
    }
    if (type === 'tool/call') {
      tools++
      if (data.callId) calls.set(data.callId, data)
    }
    if (type !== 'tool/result') continue
    const msg = data.message
    const id = msg?.toolCallId ?? msg?.source?.callId
    const call = id && calls.get(id)
    if (!call || !msg) continue
    const args = parseOutput(call.arguments)
    const capability = call.name === 'pstack_work' && args?.action === 'capabilities'
    const key = capability ? 'capability ' + args.capability : call.name + (call.name === 'pstack_work' ? '/' + args?.action : '')
    const failed = msg.isError || msg.content?.some(p => p.type === 'tool-result' && p.isError)
    const unavailable = capability && parseOutput(msg.content?.[0]?.text).status === 'unavailable'
    // Parallel requests cannot respond to a sibling's failure in the same step.
    if ((failed || unavailable) && call.step != null && call.turn != null) {
      const cause = String(msg.content?.[0]?.text ?? '').slice(0, 160)
      const batch = JSON.stringify([call.turn, call.step, key, args?.pageId ?? args?.suite, cause])
      if (batches.has(batch)) continue
      batches.add(batch)
    }
    if (call.name === 'pstack_check') {
      const text = msg.content?.[0]?.text ?? ''
      const category = /no sandbox backend|sandbox.*unavailable/i.test(text) ? 'sandbox' :
        /Inventory only supports|Inventory requires|policy|permission denied/i.test(text) ? 'policy' :
        /Invalid|accepts no|unknown suite/i.test(text) ? 'arguments' : 'execution'
      const reason = key + '/' + category
      // A different reason ends the previous streak. Keep global call/token caps.
      for (const name of failures.keys()) if (name.startsWith(key + '/') && name !== reason) failures.delete(name)
      if (failed) failures.set(reason, (failures.get(reason) ?? 0) + 1)
      else failures.delete(reason)
    } else if (failed || unavailable) failures.set(key, (failures.get(key) ?? 0) + 1)
    else failures.delete(key)
  }
  return { tokens, ...counts, rounds, models, tools, failures: Object.fromEntries(failures) }
}

export function stopReason(usage: ReturnType<typeof stageUsage>, task: BudgetTask, limits: Partial<StageLimits>) {
  if (task.stopReason) return task.stopReason
  const acceptance = task.role === 'acceptance'
  const limit = limits.acceptanceRounds ?? 20
  const used = (task.priorRounds ?? 0) + usage.rounds
  if (acceptance && limit && used >= limit) return '验收轮次已用完（' + used + '/' + limit + '）'
  const budget = !acceptance && limits.executionTokens
  if (budget && usage.tokens >= budget) return 'Token 预算已用完（' + usage.tokens + '/' + budget + '）'
  if (!acceptance && limits.modelCalls && usage.models >= limits.modelCalls) return '模型请求达到上限 ' + limits.modelCalls
  if (limits.toolCalls && usage.tools >= limits.toolCalls) return '工具调用达到上限 ' + limits.toolCalls
  for (const [key, count] of Object.entries(usage.failures)) {
    if (limits.failures && count >= limits.failures) return key + ' 连续失败 ' + count + ' 次'
  }
  return undefined
}
