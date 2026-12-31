import type { Goal, Session, Task } from './workspace-domain.mjs'
import { taskEvents } from './workspace-state.mjs'
import { acceptanceFloor } from './workspace-policy.mjs'

// L0 is a delivery receipt, never a way to certify external work. A failed
// legacy answer call can be followed by a public reply. Never use its args,
// a reasoning block, a prior attempt or a compaction replacement as output.
function finalReply(session: Session, task: Task) {
  const start = task.intakeStart
  const native = task.routing === 'native'
  if (start == null) throw new Error('Missing start of worker reply')
  const events = taskEvents(session, task).filter((e, i) => (e.seq ?? i + (task.eventStart ?? 0)) >= start &&
    e.surfaceOp?.op !== 'replace' && session.isOwnSeq?.(e.seq) !== false)
  const last = events.findLastIndex(e => e.type === 'turn/start')
  const end = events.findLastIndex(e => e.type === 'turn/end')
  // A truncated chat response is never evidence. Only correct an intake
  // attempt that has made no tool calls, under the existing retry budget.
  if (last >= 0 && end > last && events[end]?.data.reason?.kind === 'max-tokens' &&
      !task.exploring && !events.some(e => e.type === 'tool/call' || e.type === 'tool/result')) return undefined
  if (last < 0 || end <= last || events[end]?.data.reason?.kind !== 'completed')
    throw new Error(native ? 'Missing normally completed worker turn' : 'Missing worker decision via pstack_route or normally completed turn')
  const pending = new Set<string>()
  let usedTools = false
  let text = ''
  for (const [i, { type, data }] of events.entries()) {
    const msg = data.message
    if (type === 'tool/call') {
      if (!data.callId || pending.has(data.callId)) throw new Error('Missing or duplicate tool call ID')
      if (!native && data.name !== 'pstack_route' && !task.exploring)
        throw new Error('External tool use requires an evidence workflow')
      pending.add(data.callId)
      usedTools = true
      text = ''
    }
    if (type === 'tool/result') {
      const id = msg?.toolCallId ?? msg?.source?.callId ?? data.callId
      if (!id || !pending.delete(id)) throw new Error('Unmatched tool result')
      if (!native && !task.exploring && !msg?.isError && !msg?.content.some(p => p.isError))
        throw new Error('Tool activity requires an evidence workflow')
      text = ''
    }
    if (type === 'assistant/message' && i > last && i < end) {
      text = !msg || msg.content.some(p => p.type === 'tool-call') ? '' :
        msg.content.filter(p => p.type === 'text').map(p => p.text).join('')
    }
  }
  if (pending.size) throw new Error('Unresolved tool calls cannot be delivered')
  return { text, usedTools }
}

// These are evidence requirements, not a choice of implementation strategy.
// The worker still chooses how to investigate and which workflow to use.
function needsEvidence(goal: Goal, task: Task, reply: string) {
  if (task.exploring || task.granted || task.writeScopes.length || task.resourcePools?.length ||
      task.requiredCapabilities?.length || task.mandatorySuites?.length || task.checks?.length ||
      task.writingEvidence?.length || goal.analysis || goal.requestedLevel === 'L1' ||
      goal.acceptanceLevel || acceptanceFloor(goal, [task])) return true
  const request = [goal.original, task.prompt, ...(goal.changes ?? [])].join('\n')
  if (/\bL1\b/i.test(request)) return true
  // Do not interpret a quoted translation source as an instruction to act.
  const instructions = request.replace(/“[^”\n]*”|「[^」\n]*」|"[^"\n]*"/g, part =>
    /[\w-]+\.[a-z0-9]{1,8}\b|https?:\/\//i.test(part) ? part : '…')
  const external = /文件|目录|仓库|项目|代码|模块|脚本|命令|测试|网站|网页|首页|页面|页[，。]|浏览器|手机|设备|日志|分支|依赖|[\w-]+\.[a-z]{1,8}\b|https?:\/\//i
  const actions = [
    /(?:读取|查看|核对|查找|获取|分析|检查).{0,16}(?:数据|资料|配置)\s*(?:[，。]|并|$)/,
    /(?:添加|新增|修改|更新|实现|导出|创建|拆[到分]).{0,36}(?:函数|单测|集成测试|导出|文档|回归测试)/,
    /^(?:请|麻烦)?(?:你)?(?:帮我|直接|实际|务必)?(?:实现|开发|修复|改动|重构|部署|联网|上网|执行|提交|打包|编译|运行测试)/im,
    /(?:读取|打开|访问|浏览|扫描|运行|执行)(?:指定|本地|当前|项目)?(?:数据|商品数据|接口|系统|服务|应用)/,
    /\b(?:edit|modify|create|write to|delete|fix|refactor|inspect|read|review|scan|check|open|visit|search|run|execute|build|implement|deploy|commit)\b.{0,48}(?:\b(?:files?|repos?|repository|codebase|project|tests?|scripts?|app|bug|module|commands?|website|browser|logs?)\b|[\w-]+\.[a-z]{1,8}\b|https?:\/\/)/i,
    /^(?:please )?(?:fix|refactor|implement|deploy|commit|run|execute)\b/im,
  ]
  const operation = /实现|补.{0,8}测试|修改|改成|改为|更新|新建|创建|新增|添加|删除|写入|保存到|编辑|修复|重构|安装|提交|部署|读取|查看|检查|审查|分析|扫描|打开|访问|运行|执行|查询|搜索|查找|找出|核对|补测试|拆到/
  const asksHow = /^(?:请问|想知道)?(?:如何|怎样|怎么|为什么|what is |how (?:do|can) I |explain )/i
  // Descriptions of an observed state and requests for diagnostic steps
  // can contain operation nouns. Keep all other verbs, targets and claims.
  const lines = instructions.replace(/可(?:供)?搜索的/g, '')
    // A count in supplied data is not an instruction to submit work. A
    // permission value is not a request to read or write a project either.
    .replace(/(\d+\s*次)提交(?=请求|[，。、\s]|$)/g, '$1请求')
    .replace(/\b(?:read|write)\b(?=\s*=\s*(?:true|false|null)\b|\s*,\s*(?:read|write|export)\b)/gi, 'field')
    .replace(/(看到|收到|显示|已经?|仍未)更新(?=[，。！？\s]|$)/g, '$1变化')
    .replace(/检查(?=步骤|方法|顺序|清单)/g, '诊断').split(/[。！？\n]/).filter(line => !asksHow.test(line.trim()))
  if (lines.some(line => external.test(line) && operation.test(line))) return true
  const claims = [
    /(?:已(?:经)?|成功)(?:完成)?(?:修改|写入|更新|创建|删除|部署|提交|修复|运行|执行|读取|检查|访问)(?:了)?(?:文件|代码|测试|命令|仓库|项目|脚本|网页|网站|日志|[a-z0-9_-]+\.[a-z]{1,8}\b|[，。！.!]|$)/i,
    /(?:测试|构建|编译)(?:全部|已)?通过|\b(?:I|we) (?:have )?(?:edited|modified|deployed|committed|ran|executed|inspected)\b|\b(?:tests|build) (?:have )?passed\b/i,
  ]
  return lines.some(line => actions.some(rule => rule.test(line))) || claims.some(rule => rule.test(reply))
}

export function asksOneQuestion(request: string) {
  if (!/翻译|translate|原文|例句/i.test(request) &&
      /(?:下一步|这轮|本轮|现在)?只确认(?:同刻|一个|一项)|(?:继续|再|先)问[^。！？]*[。！？]?$|每轮只问一个/.test(request) &&
      !/(?:现在|请|开始|可以)交付|交付(?:方案|算法|规则|样例|修订|状态)/.test(request)) return true
  return !/翻译|translate|原文|例句/i.test(request) &&
    /(?:(?:请|先|现在|一次|接着|接下来)只问|只先问|(?:先|请|接着|接下来)只确认[^。！？]{0,24}(?:谁|如何|哪|什么|是否|何时|时点)|(?:先|请)问清|再问(?:一|我)|先问一(?:个|项)|限一个问题|(?:先|再)确认一个.{0,24}问题|\bask (?:only |just )?one question\b)/i.test(request)
}

export function naturalDelivery(session: Session, goal: Goal, task: Task): { answer: string } | { correction: string } {
  const reply = finalReply(session, task)
  if (!reply)
    return { correction: 'Output was truncated. Give a short complete answer from scratch. Avoid long derivations.' }
  const answer = reply.text
  const native = task.routing === 'native'
  // Tool results may include failed commands. Deliver the agent's explanation
  // without turning those results into a verdict or retrying side effects.
  if (native && reply.usedTools) {
    if (!answer.trim()) throw new Error('Missing final reply after tool use')
    return { answer }
  }
  if (!native && needsEvidence(goal, task, answer))
    return { correction: 'Evidence required. Use pstack_route to enter the appropriate workflow. A chat reply cannot verify actions.' }
  if (/^(?:已?完成|已处理|搞定|done|completed)[。.!！]?$/i.test(answer.trim()) && !task.prompt.includes(answer.trim()))
    return { correction: 'Evidence required. Provide the requested answer, perform the work or explain what prevented it.' }
  if (!answer.trim()) return { correction: 'No visible answer. Provide the requested reply.' }
  if (asksOneQuestion(task.prompt) && (answer.match(/[？?]+/g)?.length !== 1 ||
      /(?:多久|几天|多长时间|谁|哪里|什么时间)[，,、]\s*.{0,10}(?:如何|怎样|何时|谁来|由谁|是否)/.test(answer)))
    return { correction: 'Ask exactly one focused question in chat, with one question mark. No additional questions or proposed solution.' }
  if (/(?:写|改成|改为|仅限|只(?:要|需|回|给))两句/.test(task.prompt) &&
      !/翻译|原文|例句|至多|最多|不少于|至少/.test(task.prompt) &&
      (answer.match(/[。！？!?]+/g)?.length ?? 0) > 2)
    return { correction: 'Write exactly two sentences, without an introduction or explanation.' }
  if (/(?:用|写|仅限|只(?:要|需|回|给)|限)一(?:个)?句(?:话|子)/.test(task.prompt) &&
      !/翻译|原文|例句/.test(task.prompt) && /[。！？!?]+[”’」』\s]*[\p{L}\p{N}]/u.test(answer.trim()))
    return { correction: 'Reply in exactly one sentence. Use a comma between clauses and only one final punctuation mark.' }
  if (answer.length > 16000) return { correction: 'Return a complete answer within 16000 characters.' }
  if (/(?:只|仅)(?:输出|返回|回复|给出)一行(?:合法|有效)?\s*JSON\b/i.test(task.prompt) && /[\r\n]/.test(answer.trim()))
    return { correction: 'Return one line of valid JSON only.' }
  if (/(?:只|仅)(?:输出|返回|回复|给出)(?:一行)?(?:合法|有效)?\s*JSON\b|\bJSON only\b|\b(?:return|output) only (?:valid )?JSON\b/i.test(task.prompt)) {
    try { JSON.parse(answer) } catch { return { correction: 'Reply with valid JSON only, without Markdown or commentary.' } }
  }
  return { answer }
}
