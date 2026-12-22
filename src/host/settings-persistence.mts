import type { Settings } from './settings.mjs'
export interface ConfigEntry { options?: { config?: Record<string,unknown> } }
export interface ConfigEditor {
  configuration?(): {entry:ConfigEntry;inherited?:Record<string,unknown>;override?:Record<string,unknown>}[]
  edit(entry:ConfigEntry, fn:(row:Record<string,unknown>)=>Record<string,unknown>):Promise<unknown>
}
export interface ConfigContext {fiber: {entry: ConfigEntry}; get(key:'configEditor'): ConfigEditor | undefined}
import { createHash } from 'node:crypto'
import { normalizeConfig } from './settings.mjs'
import { RequestError, isRecord } from '../shared/contracts.mjs'

type Row = Record<string, unknown>
function ordered(value: unknown): unknown {
  return isRecord(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value
}

export function configRevision(config: unknown) {
  return createHash('sha256').update(JSON.stringify(ordered(config ?? {}))).digest('hex')
}

export function readConfiguration(ctx: ConfigContext, settings: Settings) {
  const entry = ctx.fiber.entry
  const row = ctx.get('configEditor')?.configuration?.().find(row => row.entry === entry)
  const raw: Row = entry.options ? entry.options.config ?? {} : row ? { ...row.inherited, ...row.override } : settings
  return { raw, revision: configRevision(raw), config: normalizeConfig({ ...raw,
    aliases: Array.isArray(raw.aliases) ? raw.aliases.join(',') : raw.aliases }) }
}

/** Check revision inside the editor lock. Preserve retired keys and unknown settings. */
export async function saveConfiguration(editor: ConfigEditor, entry: ConfigEntry, revision: string, patch: Row) {
  let saved: Row | undefined
  await editor.edit(entry, current => {
    if (configRevision(current) !== revision) {
      throw new RequestError(409, '设置已被其他页面或进程修改。草稿已保留，请重新读取后再保存。')
    }
    saved = { ...current, ...patch }
    for (const key of ['models', 'efforts', 'pools', 'cliModels', 'cliPaths', 'stageLimits']) {
      const changes = patch[key]
      if (changes) {
        if (!isRecord(changes)) throw new RequestError(400, 'Invalid settings group: ' + key)
        const prior = current[key]
        saved[key] = { ...(isRecord(prior) ? prior : {}), ...changes }
      }
    }
    return saved
  })
  return { revision: configRevision(saved) }
}
