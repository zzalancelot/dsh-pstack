export interface UsageInput {
  uncachedInputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}
export interface Totals extends UsageInput {
  billedInputTokens: number
  totalTokens: number
  cacheHitPercent: number | null
}
export interface RouteUsage extends Totals {
  route: string
}
export interface ConversationUsage {
  ok: true
  sessionId: string
  generatedAt: number
  complete: boolean
  routes: RouteUsage[]
  totals: Totals
  issues: { kind: string; message: string; sessionId?: string }[]
  sessions: (Totals & {
    id: string
    parentSession: string | null
    origin: string | null
    delegationDepth: number
    createdAt: number | null
    turn: number | null
    label: string
    isRoot: boolean
    routes: { route: string }[]
  })[]
  turns: (Totals & { turn: number; routes: RouteUsage[]; sessionIds: string[] })[]
  sessionCount: number
  subagentCount: number
}
