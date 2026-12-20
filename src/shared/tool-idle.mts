import { isRecord } from './contracts.mjs'

export const idleDefaults = {
  'filesystem.read': 8, 'filesystem.write': 5, shell: 5, browser: 3, mobile: 3, 'remote.read': 3,
}
export type ToolGroup = keyof typeof idleDefaults
export interface IdlePolicy { enabled: boolean; steps: typeof idleDefaults }
export const maxIdleSteps = 100

export function isIdlePolicy(value: unknown): value is IdlePolicy {
  if (!isRecord(value) || typeof value.enabled !== 'boolean' || !isRecord(value.steps)) return false
  const steps = value.steps
  return Object.keys(value).length === 2 && Object.keys(steps).length === Object.keys(idleDefaults).length &&
    Object.keys(idleDefaults).every(key => {
      const n = steps[key]
      return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= maxIdleSteps
    })
}
