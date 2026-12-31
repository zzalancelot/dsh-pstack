export const HOST_BASE = '/dsh-pstack'
export const API_BASE = '/api' + HOST_BASE
export type SessionMode = 'normal' | 'lite' | 'standard' | 'full'
// Assignment modes are independent of a conversation's command history.
export type WorkerMode = 'lite' | 'standard'
export const isWorkerMode = (mode: unknown): mode is WorkerMode => mode === 'lite' || mode === 'standard'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export const SESSION_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/
export const isSessionId = (id: unknown): id is string => typeof id === 'string' && SESSION_ID.test(id)

export interface TaskModeRequest { session: string; enabled: boolean }
export interface TaskModeResponse { ok: true; session: string; taskMode: boolean }
export interface Failure { ok?: false; reason: string }

export function isTaskModeRequest(body: unknown): body is TaskModeRequest {
  return isRecord(body) && isSessionId(body.session) && typeof body.enabled === 'boolean'
}
export function isTaskModeResponse(body: unknown): body is TaskModeResponse {
  return isRecord(body) && body.ok === true && isSessionId(body.session) && typeof body.taskMode === 'boolean'
}
export function errorMessage(error: unknown): string {
  return String(isRecord(error) ? error.message ?? error : error)
}
export class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export const stageDefaults = Object.freeze({
  executionTokens: 0, acceptanceRounds: 0, failures: 0,
})
