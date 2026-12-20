import type { Goal, GoalTask, Task, TaskType, Tree, Role } from './workspace-domain.mjs'
import { unfinished } from './workspace-state.mjs'

export interface Spec {
  title: string
  prompt: string
  taskType?: TaskType
  criteria?: string[]
  role?: Role
  requiredCapabilities?: string[] | undefined
  inferredCapabilities?: string[]
  parentReadOnly?: boolean
  writeScopes?: string[] | undefined
  mandatorySuites?: string[]
  shellRequired?: boolean
}
export const current = (tree: Tree, goal: Goal) => tree.data.tasks.filter((t): t is GoalTask => t.goalId === goal.id && t.revision === goal.revision && !t.retriedBy && !t.expanded)
// BLOCKED describes missing evidence in a report. Only a live decision
// can put a goal into approval, including when reading pre-migration stores.
export function goalStatus(tree: Tree, goal: Goal) {
  if (goal.status === 'verified' || goal.status === 'cancelled') return goal.status
  if (goal.approvals?.some(a => a.status === 'pending' && a.revision === goal.revision)) return 'approval'
  // Project old stores too. Keep the workflow stage intact for resume.
  const group = current(tree, goal)
  const remaining = group.filter(unfinished)
  if (remaining.length && remaining.every(t => t.paused) && !group.some(t => t.status === 'failed')) return 'paused'
  if (goal.status === 'blocked' || goal.status === 'approval') {
    if (group.length && group.every(t => t.status === 'cancelled')) return 'cancelled'
    return group.some(unfinished) && !group.some(t => t.status === 'failed') ? 'developing' : 'failed'
  }
  return goal.status
}

export const lookup = (tree: Tree, id: string | undefined) => {
  const goal = tree.data.goals?.find(item => item.id === id)
  if (!goal) throw new Error('Unknown goal')
  return goal
}
export const taskTypes: TaskType[] = ['development', 'test', 'review', 'research', 'diagnosis']
export function taskType(spec: Spec, fallback?: TaskType): TaskType {
  if (spec.taskType !== undefined) {
    if (!taskTypes.includes(spec.taskType)) throw new Error('Unknown taskType')
    return spec.taskType
  }
  if (fallback) return fallback
  const title = spec.title?.trim() ?? ''
  if (/^(测试|验证|验收|test\b|verify\b)/i.test(title)) return 'test'
  if (/^(审查|审计|review\b|audit\b)/i.test(title)) return 'review'
  if (/^(调研|研究|research\b)/i.test(title)) return 'research'
  if (/^(排查|诊断|diagnose\b|investigate\b)/i.test(title)) return 'diagnosis'
  return 'development'
}

// Only a read-only report may be complete while the product has issues.
export function reportOnly(task: Partial<Task>) {
  return task.role !== 'acceptance' && !task.writeScopes?.length &&
    ['test','review','research','diagnosis'].includes(task.taskType ?? '')
}

// Older coordinators inferred a shell prerequisite even for directory listings.
// Only relax that inference for read-only research. Explicit execution and
// verification requirements remain binding across revisions and retries.
export function capabilityPlan(goal: Goal, spec: Spec, role: Role) {
  const required = [...(spec.requiredCapabilities ?? [])]
  const inferred = [...(spec.inferredCapabilities ?? [])]
  // Coordinator prose and generated criteria are not user requirements.
  const evidence = [goal.original, ...(goal.changes ?? [])].join('\n')
  if (role === 'worker' && taskType(spec, goal.taskType) === 'research' && workerPolicy(goal, spec).readOnly &&
      !spec.writeScopes?.length && !spec.mandatorySuites?.length) {
    const explicit = /(?:必须|务必|要求|实际|请|需要)?(?:使用|运行|执行|通过|用).{0,12}(?:isolatedShell|bash|shell|zsh|powershell|终端)|(?:必须|务必|要求|实际|请|需要)(?:运行|执行|使用).{0,16}(?:命令|脚本|测试)|\b(?:run|execute|use|via|using|requires?)\b.{0,24}\b(?:bash|shell|zsh|powershell|terminal|isolatedShell|commands?|tests?|scripts?)\b|\b(?:must|require[ds]?) (?:run|execute)\b/i
    const hard = spec.shellRequired || explicit.test(evidence) ||
      (required.includes('isolatedShell') && /isolatedShell|\b(?:bash|shell|zsh|powershell|terminal)\b|终端/i.test(evidence))
    if (!hard && !required.includes('isolatedShell') && !inferred.includes('isolatedShell')) return { requiredCapabilities: required }
    if (!hard) return { requiredCapabilities: required.filter(n => n !== 'isolatedShell'), inferredCapabilities: ['isolatedShell'] }
    if (!required.includes('isolatedShell')) required.push('isolatedShell')
    return { requiredCapabilities: required, shellRequired: true }
  }
  return { requiredCapabilities: required }
}

// Only recognize explicit restrictions. Unrecognized prose stays visible in
// the brief. Never infer permissions from model-generated delivery evidence.
export function workerPolicy(goal: Goal, task: Pick<Task, 'role' | 'parentReadOnly'>) {
  const limits = goal.constraints ?? []
  return {
    readOnly: task.role === 'analyst' || !!task.parentReadOnly || task.role === 'acceptance' || /(?:全程只读|禁止创建、修改、删除|^read[- ]only\b)/im.test(goal.original) || limits.some(s => /(?:执行|进行|做(?:完整)?)只读检查|禁止创建、修改、删除|^(?:全程|仅限)?只读(?:[：:，。 ]|$)|^read[- ]only(?=[:. ,]|$)/i.test(s)),
    noDelegation: task.role === 'analyst' || limits.some(s => /^(?:不得|禁止|不要)(?:创建|启动|使用)(?:新的)?子(?:代理|任务|会话)|^no (?:delegation|subagents?)\b/i.test(s)),
    noEscalation: task.role === 'analyst' || /(?:不得|禁止|不要)(?:申请)?(?:提权|沙箱升级)|no (?:privilege |sandbox )?escalation/i.test(goal.original) || limits.some(s => /^(?:不得|禁止|不要)(?:申请)?(?:提权|沙箱升级)|^no (?:privilege |sandbox )?escalation\b/i.test(s)),
  }
}

export function allowsInventory(task: Partial<Task>) {
  return task.taskType === 'research' && !task.shellRequired && !task.requiredCapabilities?.includes('isolatedShell') &&
    (reportOnly(task) || task.reportsOnly)
}
