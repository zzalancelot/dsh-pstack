import { isRecord } from '../shared/contracts.mjs'
import type { Goal } from './workspace-domain.mjs'

export type Route = 'direct' | 'single' | 'parallel'
export interface AssignmentPlan {
  id: string
  title: string
  prompt: string
  criteria: string[]
  dependencies: string[]
}

export const routing = 'Use requirements for clarification, plans or uncertain goals. For clear small changes use analysis=direct. For changes needing repository exploration before implementation choose analysis=single, or parallel for multiple workstreams. Omit tasks when requesting analysis. For analysis-only reports use research/diagnosis directly.'
export const analystProtocol = 'Read-only analyst. Request filesystem.read, run pstack_check suite=inventory, inspect relevant files. No edits or delegation. Resolve scope questions via pstack_work action=question with choices then stop. Submit pstack_work action=report verdict=PASS with short evidence summarizing approach and risks, and plan as a JSON string containing an array of {id,title,prompt,criteria:string[],dependencies:string[]}. Use unique local IDs, dependencies on earlier IDs only. Keep JSON under 16000 characters, title up to 120, prompt 2000, criteria 1-16 items up to 400 each. Include relevant paths, interfaces and evidence references in each prompt. Preserve scope and criteria. Host launches workers. Report BLOCKED if infeasible.'

export function route(goal: Goal, choice?: Route): Route {
  if (choice !== undefined && !['direct','single','parallel'].includes(choice)) throw new Error('Invalid analysis route')
  if (goal.taskType !== 'development') return 'direct'
  if (choice) return choice
  const request = goal.original
  if (/跨模块|多模块|前后端联调|cross-module|multi-module/i.test(request)) return 'parallel'
  if (/架构迁移|重构.{0,12}(?:模块|架构|子系统)|先分析.+再(?:实现|修改|开发)|architecture migration/i.test(request)) return 'single'
  return 'direct'
}

function field(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error('Invalid or oversized analysis field')
  return value.trim()
}

// Parse into fresh records. An analyst can describe work but cannot grant
// capabilities, allocate host task IDs, select models or lower acceptance.
export function parseHandoff(plan: unknown, mode: Route): AssignmentPlan[] {
  const rows: unknown = typeof plan === 'string' ? JSON.parse(field(plan, 16000)) : plan
  if (!Array.isArray(rows) || !rows.length || rows.length > (mode === 'single' ? 1 : 8))
    throw new Error('Invalid analysis task count')
  const seen = new Set<string>()
  return rows.map((row: unknown) => {
    if (!isRecord(row) || Object.keys(row).some(k => !['id','title','prompt','criteria','dependencies'].includes(k)))
      throw new Error('Unexpected analysis fields')
    const id = field(row.id, 40)
    if (seen.has(id)) throw new Error('Duplicate analysis task')
    if (!Array.isArray(row.criteria) || !row.criteria.length || row.criteria.length > 16) throw new Error('Task criteria required')
    const deps = row.dependencies ?? []
    if (!Array.isArray(deps) || deps.some(d => !seen.has(d))) throw new Error('Expected earlier analysis dependencies')
    seen.add(id)
    return { id, title: field(row.title, 120), prompt: field(row.prompt, 2000),
      criteria: row.criteria.map(c => field(c, 400)), dependencies: [...new Set<string>(deps)] }
  })
}
