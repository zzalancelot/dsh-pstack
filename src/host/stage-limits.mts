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

// Fail closed on unknown operations. Only allow completed preparation calls.
// This is a continuation in place, never a replay of a prior command.
export function beforeFirstEdit(events: StageEvent[], namedSuite: (name: string) => boolean) {
  const pending = new Set<string>()
  let prepared = false
  for (const { type, data, surfaceOp } of events) {
    if (surfaceOp?.op === 'replace') continue
    if (type === 'tool/result') {
      const id = data.message?.toolCallId ?? data.message?.source?.callId
      if (!id || !pending.delete(id)) return false
    }
    if (type !== 'tool/call') continue
    if (!data.callId || pending.has(data.callId)) return false
    pending.add(data.callId)
    if (['read','glob','grep'].includes(data.name ?? '')) {
      prepared = true
      continue
    }
    const args = parseOutput(data.arguments)
    // A fully paired native todo update is session bookkeeping. It cannot
    // establish preparation by itself and must never be replayed.
    if (data.name === 'todo_write') continue
    if (data.name === 'pstack_route' && args.action === 'direct') continue
    if (data.name === 'pstack_check' && typeof args.suite === 'string' && namedSuite(args.suite) && args.script === undefined) continue
    if (data.name !== 'pstack_work') return false
    if (['register','page','details','context','evidence'].some(action => args.action === action)) continue
    if (args.action !== 'capabilities' && args.action !== 'skills') return false
    if (args.capability === 'filesystem.write') prepared = true
    else if (args.capability !== 'filesystem.read') return false
  }
  return prepared && pending.size === 0
}

// Only host-authored hints reach the next request. Never replay a failed
// operation, especially one which may already have changed external state.
function recoveryHint(name: string | undefined, action: unknown, unavailable: boolean, denied: boolean) {
  if (denied) return 'Respect the denial. Use an authorized alternative or report the blocker. Do not repeat this operation.'
  if (name === 'read') return 'Check paths with glob before reading. A missing file is not an existing source. Respect access restrictions.'
  if (name === 'pstack_route') return 'Routing failed. For an answer reply directly without a tool. Otherwise correct the action and omit unrelated fields. After exploration choose a workflow.'
  if (unavailable || action === 'capabilities') return 'Check available groups. Request only a supported capability, or report what is missing.'
  if (name === 'pstack_check') return 'Check the suite and arguments against the error. Correct the cause before rerunning. Never claim a failed check passed.'
  if (name === 'pstack_work' && action === 'page') return 'Only use a returned pageId with its offset. For file content request filesystem.read and use read. Do not guess page IDs.'
  if (name === 'pstack_work' && action === 'permission') return 'File tools use action=capabilities with filesystem.read or filesystem.write. Permission is only for isolatedShell in ask mode.'
  if (name === 'pstack_work' || name === 'pstack_clarify') return 'Correct the rejected fields for this action. Retain valid evidence and do not repeat completed work.'
  return 'Check the error and whether the operation took effect before retrying. Correct the arguments or use an authorized alternative.'
}

// Inspect original host records only. Compaction appends replacement results;
// counting those would charge the same request or failure a second time.
export function stageUsage(events: StageEvent[]) {
  const calls = new Map<string, EventData>(), failures = new Map<string, number>(), batches = new Set<string>()
  const reads = new Map<string, number>()
  let recovery: string | undefined
  let tokens = 0, models = 0, tools = 0, rounds = 0
  const counts = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }
  for (const { type, data, surfaceOp } of events) {
    if (surfaceOp?.op === 'replace') continue
    if (type === 'turn/start' || type === 'turn/end' || type === 'assistant/message') recovery = undefined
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
      if (data.name !== 'read') reads.clear()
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
    // Warn about a read loop without treating valid reads as failures.
    if (!failed && call.name === 'read' && typeof args.file_path === 'string') {
      const count = (reads.get(args.file_path) ?? 0) + 1
      reads.set(args.file_path, count)
      if (count >= 6 && count % 3 === 0) recovery ??=
        'Repeated reads of one file. Use the ranges already seen. Read only missing lines, then proceed with the authorized work, check and report. Avoid rereading unchanged content.'
    }
    const unavailable = capability && parseOutput(msg.content?.[0]?.text).status === 'unavailable'
    // Parallel requests cannot respond to a sibling's failure in the same step.
    if ((failed || unavailable) && call.step != null && call.turn != null) {
      const message = String(msg.content?.[0]?.text ?? '')
      // Sibling reads of absent paths share a cause. Keep permission errors
      // and subsequent steps separate, and charge every call to the tool cap.
      const cause = call.name === 'read' && /^Error: cannot read ".*": not found$/.test(message)
        ? 'missing path' : message.slice(0, 160)
      const namedScript = call.name === 'pstack_check' && /^(?:Error: )?Named suites do not accept scripts/.test(message)
      const target = namedScript ? undefined : args?.pageId ?? args?.suite
      const batch = JSON.stringify([call.turn, call.step, key, target, cause])
      if (batches.has(batch)) continue
      batches.add(batch)
    }
    if (failed || unavailable) {
      const denied = /permission denied|approval required|not authorized|forbidden|权限不足|拒绝授权/i.test(msg.content?.[0]?.text ?? '')
      recovery = recoveryHint(call.name, args.action, unavailable, denied)
    }
    if (call.name === 'pstack_check') {
      const text = msg.content?.[0]?.text ?? ''
      const category = /no sandbox backend|sandbox.*unavailable/i.test(text) ? 'sandbox' :
        /Inventory only supports|Inventory requires|policy|permission denied/i.test(text) ? 'policy' :
        /Invalid|accepts no|do not accept scripts|unknown suite/i.test(text) ? 'arguments' : 'execution'
      const reason = key + '/' + category
      // A different reason ends the previous streak. Keep global call/token caps.
      for (const name of failures.keys()) if (name.startsWith(key + '/') && name !== reason) failures.delete(name)
      if (failed) failures.set(reason, (failures.get(reason) ?? 0) + 1)
      else failures.delete(reason)
    } else if (failed || unavailable) failures.set(key, (failures.get(key) ?? 0) + 1)
    else failures.delete(key)
  }
  return { ...(recovery ? { recovery } : {}), tokens, ...counts, rounds, models, tools, failures: Object.fromEntries(failures) }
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
