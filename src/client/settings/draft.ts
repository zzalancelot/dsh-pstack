import { strings, optionalStrings } from '../http'
export { strings }
import type { Draft } from './types'
import { validCliList, validProviderList } from '../../shared/models.mjs'
import { isRecord, stageDefaults } from '../../shared/contracts.mjs'
import type { Settings, Baseline } from './types'

export const SETTINGS_DRAFT_KEY = 'dsh-pstack:settings-draft:v1'
const stageLimitDraft = (limits: Record<string, number> = {}) => {
  return Object.fromEntries(Object.entries(stageDefaults).map(([name, value]) => [name, limits?.[name] ?? value]))
}
export const settingsDraft = (config: Partial<Draft>): Draft => ({
  disabledClis: config.disabledClis ?? [],
  disabledProviders: config.disabledProviders ?? [],
  autoAuthorizeModels: config?.autoAuthorizeModels !== false,
  verificationTimeoutSeconds: config?.verificationTimeoutSeconds ?? 600,
  models: { ...(config?.models ?? {}) },
  pools: { ...(config?.pools ?? {}) },
  efforts: { ...(config?.efforts ?? {}) },
  cliModels: { ...(config.cliModels ?? {}) },
  cliPaths: { ...(config?.cliPaths ?? {}) },
  verificationModel: config?.verificationModel ?? '',
  verificationCli: config?.verificationCli ?? '',
  extraClis: config?.extraClis ?? '',
  collaboration: config?.collaboration ?? 'gated',
  humanConfirmation: config?.humanConfirmation === true,
  stageLimits: stageLimitDraft(config?.stageLimits),
  workerPermissions: config?.workerPermissions ?? 'inherit',
  defaultTaskMode: config?.defaultTaskMode ?? 'standard',
  discussionAgents: config?.discussionAgents ?? 3,
  taskConcurrency: config?.taskConcurrency ?? 0,
})

export function hasModelFields(value: unknown): value is Partial<Draft> {
  if (!isRecord(value)) return false
  if (value.disabledClis !== undefined && !validCliList(value.disabledClis)) return false
  if (value.disabledProviders !== undefined && !validProviderList(value.disabledProviders)) return false
  for (const field of ['models', 'pools', 'efforts', 'cliModels', 'cliPaths']) {
    const mapping = value[field]
    if (
      mapping !== undefined &&
      (!isRecord(mapping) || Object.values(mapping).some((entry) => typeof entry !== 'string'))
    )
      return false
  }
  for (const field of ['autoAuthorizeModels', 'humanConfirmation']) {
    if (value[field] !== undefined && typeof value[field] !== 'boolean') return false
  }
  for (const field of ['discussionAgents', 'taskConcurrency', 'verificationTimeoutSeconds']) {
    if (value[field] !== undefined && !Number.isSafeInteger(value[field])) return false
  }
  if (
    value.stageLimits !== undefined &&
    (!isRecord(value.stageLimits) || Object.values(value.stageLimits).some((n) => !Number.isSafeInteger(n)))
  )
    return false
  return optionalStrings(value, [
    'verificationModel',
    'verificationCli',
    'extraClis',
    'collaboration',
    'defaultTaskMode',
    'workerPermissions',
  ])
}

type Loaded = Omit<Settings, 'status'> & { config: Partial<Draft>; revision: string }
export function isSettings(value: unknown): value is Loaded {
  return (
    isRecord(value) &&
    value.ok !== false &&
    typeof value.revision === 'string' &&
    hasModelFields(value.config) &&
    (value.catalogue === undefined ||
      (Array.isArray(value.catalogue) &&
        value.catalogue.every(
          (entry) => isRecord(entry) && typeof entry.provider === 'string' && strings(entry.models),
        ))) &&
    (value.annotations === undefined ||
      (isRecord(value.annotations) &&
        Object.values(value.annotations).every(
          (entry) =>
            isRecord(entry) &&
            (entry.efforts === undefined || strings(entry.efforts)) &&
            optionalStrings(entry, ['error']),
        ))) &&
    (value.routes === undefined || strings(value.routes)) &&
    (value.acp === undefined ||
      (Array.isArray(value.acp) &&
        value.acp.every(
          (cli) => isRecord(cli) && typeof cli.id === 'string' && optionalStrings(cli, ['source', 'path', 'defaultModel']),
        ))) &&
    (value.discoveryErrors === undefined ||
      (Array.isArray(value.discoveryErrors) &&
        value.discoveryErrors.every(
          (e) => isRecord(e) && typeof e.provider === 'string' && typeof e.message === 'string',
        )))
  )
}

export function readDraft(): { draft: Draft; baseline: Baseline } | undefined {
  try {
    const local: unknown = JSON.parse(window.localStorage.getItem(SETTINGS_DRAFT_KEY) ?? 'null')
    if (
      isRecord(local) &&
      hasModelFields(local.draft) &&
      isRecord(local.baseline) &&
      typeof local.baseline.revision === 'string' &&
      hasModelFields(local.baseline.draft)
    ) {
      return {
        draft: settingsDraft(local.draft),
        baseline: { draft: settingsDraft(local.baseline.draft), revision: local.baseline.revision },
      }
    }
  } catch {
    /* Browser storage disabled or invalid JSON. */
  }
  return undefined
}
