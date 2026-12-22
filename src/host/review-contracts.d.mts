import type { CliModelUsage } from '../shared/models.mjs'
import type { spawn } from 'node:child_process'
import type { Settings } from './settings.mjs'
import type { LanguageModels } from './model-context-services.mjs'
import type { ReviewContext } from './review-evidence.mjs'
import type { ReviewReport } from './reviewer-adapter.mjs'

export type VerificationSettings = Pick<Settings, 'decisionLog' | 'verificationCli'> & Partial<Settings> & {
  reviewContext?: ReviewContext | undefined
  modulePaths?: string[]
}

export interface ReviewIdentity {
  startedAt: number
  phases: Record<string, number>
  before: string
  bundle: string
  scopeRecord: string | undefined
  cacheKey: string
  cacheable: boolean
}

export interface LauncherOptions {
  spawn?: typeof spawn | undefined
  promptOverStdin?: boolean
  captureStdout?: boolean
  env?: NodeJS.ProcessEnv
  clock?: { start: number; phases: Record<string, number> }
}

interface Diagnostics {
  reportedModel?: string
  stage: string
  timeoutMs: number
  timings: Record<string, number | null>
}

export interface Run {
  code: number | null
  cancelled: boolean
  timedOut: boolean
  stdout?: string
  diagnostics: Diagnostics
}

export interface VerificationOptions {
  runReviewer?(path: string, args: string[], prompt: string, cwd: string, signal: AbortSignal,
    timeoutMs: number, options: LauncherOptions): Promise<Run>
  spawn?: typeof spawn
  llm?: LanguageModels | undefined
  timeoutMs?: number
  beforeFinalize?(): Promise<void>
  beforeReuseFinalize?(): Promise<void>
  readCache?(file: string, encoding: 'utf8'): Promise<string>
  probeVersion?(file: string): Promise<string | null>
}

export interface Receipt extends ReviewReport {
  cliModel?: CliModelUsage
  id: string
  reviewer: string
  cacheKey: string
  timestamp: string
  reused: boolean
  reusedFrom?: { evidence: string; timestamp: string }
  fingerprint: string
  taskScope: string
  modelDiversity: 'not-verified'
  diagnostics: Diagnostics
  isolation: { source: string; tools?: boolean; temporaryFixtures?: string }
  assignmentHash?: string
  assignmentEvidence?: string
}
export type StoredReceipt = Receipt & { evidence: string }
export interface CacheEntry { cacheKey: string; fingerprint: string; result: StoredReceipt }
export type Blocked = ReviewReport & { id: string; reviewer: string; verdict: 'BLOCKED' }
export type VerificationResult = (StoredReceipt | Blocked)
export type Attempt = { blocked: Blocked } | { run: Run; report: ReviewReport | null; cliModel?: CliModelUsage }
