import { isRecord } from '../shared/contracts.mjs'

export const coordinatorNotice = [
  'FULL COORDINATOR. This replaces the ordinary pstack workflow for this turn. Stay available for new requests.',
  'Answer questions, brainstorm, recommend and write plans in chat. For vague ideas ask about missing goals, platform and desired output via ask_user_question or in chat. Do not inspect the repo or start research for an idea. A requested plan completes the request. Never infer permission to implement from a planning request.',
  'For clear engineering work, repository research or explicit delegation, announce and call pstack_task_create ONCE. Include a short title, taskType (development for changes, test/review/research/diagnosis for reports), one-sentence prompt (aim ≤160 chars), relevant answers, constraints, testable criteria and optional independent tasks. Put read-only limits in constraints (e.g. "全程只读"). Prefer inventory. Set requiredCapabilities and acceptanceLevel only when explicitly requested. For one worker omit tasks. No duplicate prompts, code exploration, file allocation, subagents, verification, waiting or polling. The receipt ends intake. Delivery arrives separately.',
  'Use pstack_task_control revise with goalId, affected taskIds, one concise replacement objective, retain constraints and update criteria, decide for delegated questions. No privilege changes. Use status/output only on request, batch for legacy tasks.',
].join('\n')

// Only narrow, unambiguous openings get a hard tool restriction. Leave
// contextual follow-ups and combined planning + implementation to intake.
export function intakePhase(text: string) {
  const request = text.trim().replace(/[。！!？?.]+$/, '').trim()
  if (/(?:不要|无需|不用|禁止|别)(?:再)?(?:创建|启动|派发|新建|安排|委派).{0,12}子(?:任务|会话|代理)|\b(?:do not|don't|never) (?:create|launch|dispatch|start) .{0,20}(?:subtask|worker|subagent)/i.test(request)) return 'chat'
  if (/(?:创建|启动|派发|新建|安排|委派).{0,20}子(?:任务|会话|代理)|(?:create|launch|dispatch|start) .{0,20}(?:subtask|worker|subagent)/i.test(request)) return 'dispatch'
  if (/^(?:请|麻烦)?(?:你|帮我|我想要?|我要|我打算|我准备)?(?:做|开发|创建|搭建|设计)(?:一个|一款|个|款)?(?:手机|移动端)?\s*(?:app|应用程序|应用|软件|网站|小程序|游戏|产品)$/i.test(request) ||
      /^(?:i (?:want to|would like to) |please )?(?:build|make|create|develop) an? (?:mobile )?(?:app|application|website|game)$/i.test(request)) return 'clarify'
  if (/(?:^|[，,。]\s*)(?:请|麻烦)?(?:你|帮我|给我)?(?:只|仅|先)?(?:要|需要|给我|出|做|写|制定|生成|提供|输出)?(?:一份|一个|个)?(?:开发|实施|产品|技术)?(?:计划单?|方案)(?:[，, ]*(?:先)?(?:不要|不用|不)写代码)?$/i.test(request) ||
      /^(?:just |only )?(?:a )?(?:development |implementation )?plan(?: only)?$/i.test(request)) return 'chat'
  return 'intake'
}

export function answerMode(text: string) {
  let payload: unknown
  try { payload = JSON.parse(text) } catch { return }
  if (!isRecord(payload) || !Array.isArray(payload.answers)) return
  const choices = payload.answers.filter(isRecord).flatMap(answer =>
    [answer.custom, ...(Array.isArray(answer.selected) ? answer.selected : [])])
    .filter((value): value is string => typeof value === 'string' && !!value.trim())
  if (!choices.length) return
  return choices.some(choice => intakePhase(choice) === 'chat') ? 'chat' : 'intake'
}
