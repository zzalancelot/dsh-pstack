export type Metric = Record<'checks' | 'passed' | 'checkMs' | 'retries' | 'blocked', number>
export type Tokens = Record<'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'total', number>
export interface ModelUsage {
  name: string
  calls: number
  tokens: number | null
}
export type CliReview = import('./models.mjs').CliModelUsage & { reused: boolean }
export interface RunSession {
  cliReviews?: CliReview[]
  id: string
  calls: number
  retries: number
  tokens: number | null
  role: string
  task?: string
  preset?: string
  status: string
  skills: string[]
  tools: { name: string; outcome: string }[]
  verification: string[]
  closeout: string[]
}
export interface Run {
  key: string
  rootSession: string
  started: number | string
  complete: boolean
  tokens: Tokens | null
  issues: string[]
  sessions: RunSession[]
  models: ModelUsage[]
  taskId: string
  efficiency?: Metric[]
}
