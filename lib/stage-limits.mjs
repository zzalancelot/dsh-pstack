// Inspect original host records only. Compaction appends replacement results;
// counting those would charge the same request or failure a second time.
export function stageUsage(events) {
  const calls = new Map(), failures = new Map()
  let tokens = 0, models = 0, tools = 0
  for (const { type, data, surfaceOp } of events) {
    if (surfaceOp?.op === 'replace') continue
    if (type === 'assistant/message' || type === 'assistant/attempt') {
      models++
      const usage = data.usage
      if (usage) tokens += usage.totalTokens ?? ['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens']
        .reduce((n, key) => n + (usage[key] ?? 0), 0)
    }
    if (type === 'tool/call') {
      tools++
      calls.set(data.callId, data)
    }
    if (type !== 'tool/result') continue
    const msg = data.message
    const call = calls.get(msg?.toolCallId ?? msg?.source?.callId)
    if (!call) continue
    let args
    try { args = JSON.parse(call.arguments) } catch { args = {} }
    const capability = call.name === 'pstack_work' && args?.action === 'capabilities'
    const key = capability ? 'capability ' + args.capability : call.name + (call.name === 'pstack_work' ? '/' + args?.action : '')
    const failed = msg.isError || msg.content?.some(p => p.type === 'tool-result' && p.isError)
    let unavailable = false
    if (capability) {
      try { unavailable = JSON.parse(msg.content[0].text).status === 'unavailable' } catch { /* tool error */ }
    }
    if (failed || unavailable) failures.set(key, (failures.get(key) ?? 0) + 1)
    else failures.delete(key)
  }
  return { tokens, models, tools, failures: Object.fromEntries(failures) }
}

export function stopReason(usage, task, limits) {
  if (task.stopReason) return task.stopReason
  const acceptance = task.role === 'acceptance'
  const budget = !acceptance ? limits.executionTokens : task.acceptanceLevel === 'L2'
    ? Math.ceil((task.executionTokens ?? 0) * limits.l2Percent / 100) : limits.l3Tokens
  if (budget && usage.tokens >= budget) return 'Token 预算已用完（' + usage.tokens + '/' + budget + '）'
  if (limits.modelCalls && usage.models >= limits.modelCalls) return '模型请求达到上限 ' + limits.modelCalls
  if (limits.toolCalls && usage.tools >= limits.toolCalls) return '工具调用达到上限 ' + limits.toolCalls
  for (const [key, count] of Object.entries(usage.failures)) {
    if (limits.failures && count >= limits.failures) return key + ' 连续失败 ' + count + ' 次'
  }
}
