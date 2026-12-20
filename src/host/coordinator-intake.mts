import { isRecord } from '../shared/contracts.mjs'
import type { intake } from './workspace-goals.mjs'

export const clarifyNotice = 'FULL COORDINATOR. Ask only missing product decisions via ask_user_question. Use IDs purpose (include help choosing an idea), platform and scope (plan, clickable prototype or implementation). If unavailable ask in chat. No repository inspection. A request for ideas stays in chat until the user chooses a direction.'
export const chooseNotice = 'FULL COORDINATOR. Present four distinct product ideas yourself in the user language. Compare target user, core interaction and tradeoff. Recommend one and explain why. Then use ask_user_question with one single-choice question id product_direction and the four named options, recommended first. If unavailable, ask in chat and wait. No research, implementation, tools other than the question, or task dispatch before the user chooses.'
export const prototypeNotice = 'FULL COORDINATOR. The user chose a direction and requested a clickable prototype. Announce and dispatch one development task via pstack_task_create for that direction and platform. Describe the primary screens and clickable path. Require a runnable preview, interaction checks and handoff instructions. Mock data is fine. No product research, market experiments or production rollout.'

export interface ProductChoice {
  platform?: string | undefined
  scope?: string | undefined
  direction?: string | undefined
}

const undecided = /没想好|还没定|不确定|没决定|没想法|帮我(?:选题|推荐|选个方向)|换一批|其他方向|undecided|not sure|help me (?:choose|pick)|suggest (?:some )?ideas/i
const prototype = /(?:可点击|交互)(?:的|式)?原型|clickable prototype|interactive prototype/i

export function isDirectionQuestion(questions: unknown) {
  if (!Array.isArray(questions) || questions.length !== 1) return false
  const q: unknown = questions[0]
  if (!isRecord(q) || q.id !== 'product_direction' || q.multi_select || !Array.isArray(q.options) || q.options.length !== 4) return false
  const names = q.options.filter(isRecord).map(option => typeof option.label === 'string' && option.label.trim())
  return names.every(Boolean) && new Set(names).size === 4
}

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
  if (/app|应用|产品|小程序|网站|原型/i.test(request) && /帮我选题|没想好.{0,8}(?:方向|做什么)|帮我推荐.{0,8}(?:方向|选题)/.test(request)) return 'clarify'
  return 'intake'
}

export type Phase = ReturnType<typeof intakePhase> | 'summary' | 'choose' | 'prototype'

export function answerMode(text: string, phase: Phase, product: ProductChoice): Phase | undefined {
  let payload: unknown
  try { payload = JSON.parse(text) } catch { return }
  if (!isRecord(payload) || !Array.isArray(payload.answers)) return
  const answers = payload.answers.filter(isRecord).flatMap(answer => {
    const values = [answer.custom, ...(Array.isArray(answer.selected) ? answer.selected : [])]
    return values.filter((v): v is string => typeof v === 'string' && !!v.trim())
      .map(value => ({ id: answer.id, value: value.trim() }))
  })
  if (!answers.length) return
  if (answers.some(a => intakePhase(a.value) === 'chat' || /^(?:取消|不做了|先不做|暂不开发|cancel|skip|none\b)/i.test(a.value))) return 'chat'
  if (phase === 'choose') {
    const selected = answers.filter(a => a.id === 'product_direction')
    if (selected.length !== 1 || !selected[0]) return
    const direction = selected[0].value
    if (undecided.test(direction) || /^(?:都不|稍后|先不|再看看|重新推荐)/.test(direction)) return 'choose'
    product.direction = direction
    if (prototype.test(product.scope ?? '')) return 'prototype'
    return /开发|实现|MVP|implement|build/i.test(product.scope ?? '') ? 'intake' : 'chat'
  }
  const purpose = answers.find(a => /^(purpose|app_type|direction|topic)$/.test(String(a.id)))?.value
  if (phase !== 'clarify' && !purpose) return
  product.platform = answers.find(a => a.id === 'platform')?.value ?? product.platform
  product.scope = answers.find(a => a.id === 'scope' || a.id === 'deliverable')?.value ?? product.scope
  if (undecided.test(purpose ?? '') || (!purpose && answers.some(a => undecided.test(a.value)))) return 'choose'
  if (purpose && prototype.test(product.scope ?? '')) {
    product.direction = purpose
    return 'prototype'
  }
  if (!purpose && answers.every(a => ['platform','scope','deliverable'].includes(String(a.id)))) return 'clarify'
  return 'intake'
}

export function prototypeTask(args: Parameters<typeof intake>[1], product: ProductChoice) {
  if (!product.direction || (args.taskType && args.taskType !== 'development') || args.tasks?.length)
    throw new Error('Dispatch one development task for the selected clickable prototype. Omit tasks.')
  const selection = JSON.stringify({ direction: product.direction, platform: product.platform })
  return { ...args, taskType: 'development' as const,
    prompt: '制作可点击原型。用户选择 ' + selection + '\n' + args.prompt,
    criteria: [
      '可按交付说明打开原型，主要页面符合用户选择 ' + selection,
      '关键控件可点击，页面跳转和状态反馈符合预期。',
      '用户能走完核心流程并看到结果，提供实际交互验证记录及复现步骤。',
    ],
    constraints: [...(args.constraints ?? []), '交付可运行的可点击原型。允许模拟数据。仅验收用户要求的页面、交互和核心流程，产品实验、增长指标和上线准备不作为验收条件。'] }
}
