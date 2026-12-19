import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { isRecord } from '../shared/contracts.mjs'
import { MODE_SKILL, MODE_OFF_SKILL, renderSettings, normalizeConfig } from './settings.mjs'
import { routeHealth } from './model-catalog.mjs'

type Settings = ReturnType<typeof normalizeConfig>
interface Entry {
  name: string
  description: string
  group: string
  body: string
  resourceBase: string
  whenToUse?: string
  modelInvocable?: boolean
}
function isEntry(value: unknown): value is Entry {
  return isRecord(value) && ['name','description','group','body','resourceBase'].every(key => typeof value[key] === 'string') &&
    (value.whenToUse === undefined || typeof value.whenToUse === 'string') &&
    (value.modelInvocable === undefined || typeof value.modelInvocable === 'boolean')
}

const PROVIDER_NAME = 'pstack'

/**
 * Rank of packaged skill providers, matching `BUNDLED_SKILL_RANK` in
 * `@deepseek-ai/dsh-skill`. Local roots (project 100/200, custom 300, user
 * 400/500) win a name collision, so a workspace copy can override this one.
 */
const BUNDLED_RANK = 600
const PILL_SKILL = 'pill'

const ASSETS_DIR = fileURLToPath(new URL('../assets/', import.meta.url))
const REGISTRY_FILE = new URL('../assets/registry.json', import.meta.url)

let registryCache: Entry[] | undefined

async function loadRegistry(): Promise<Entry[]> {
  if (registryCache !== undefined) return registryCache
  const registry: unknown = JSON.parse(await readFile(REGISTRY_FILE, 'utf8'))
  if (!isRecord(registry) || !Array.isArray(registry.entries) || !registry.entries.every(isEntry)) {
    throw new Error('Invalid bundled pstack skill registry')
  }
  registryCache = registry.entries
  return registryCache
}

interface Candidate extends Pick<Entry, 'name' | 'description' | 'whenToUse'> {
  invocation: { modelInvocable: boolean; userInvocable: boolean }
  provider: string
  source: 'bundled'
  resourceBase: { kind: 'directory'; path: string }
  rank: number
  locator: { name: string; body: string; mode: boolean }
  path: string
}

function buildCandidates(entries: Entry[], settings: Settings, nativeExit: boolean) {
  const byName = new Map<string, Candidate>()
  for (const entry of entries) {
    const isMode = entry.group === 'router' || entry.name === MODE_SKILL
    const name = isMode ? MODE_SKILL : entry.name
    const bodyPath = `${ASSETS_DIR}${entry.body}`
    byName.set(name, {
      name,
      description: entry.description,
      ...(entry.whenToUse === undefined ? {} : { whenToUse: entry.whenToUse }),
      invocation: {
        // Native exit owns its palette entry; skill-only hosts keep a fallback.
        modelInvocable: isMode ? settings.autoInvoke : entry.modelInvocable === true,
        // Only the mode control, its exit fallback, and the pill generator are
        // exposed as human slash commands. The remaining bundled skills are
        // playbooks selected by the mode agent.
        userInvocable: isMode || (entry.name === PILL_SKILL) || (entry.name === MODE_OFF_SKILL && !nativeExit),
      },
      provider: PROVIDER_NAME,
      source: 'bundled',
      resourceBase: { kind: 'directory', path: entry.resourceBase === './' ? ASSETS_DIR : `${ASSETS_DIR}${entry.resourceBase}` },
      rank: BUNDLED_RANK,
      locator: { name, body: bodyPath, mode: isMode },
      path: bodyPath,
    })
  }

  const mode = byName.get(MODE_SKILL)
  if (mode !== undefined) {
    for (const alias of settings.aliases) {
      if (byName.has(alias)) continue
      byName.set(alias, { ...mode, name: alias, locator: { ...mode.locator, name: alias } })
    }
  }

  return byName
}

export function createProvider(ctx: Parameters<typeof routeHealth>[0], settings: Settings, nativeExit: boolean,
  collaboration: { enabled: boolean }, runtime: { enabled: boolean }) {
  let cachedNames: Map<string, Candidate> | undefined

  async function candidates() {
    if (cachedNames !== undefined) return cachedNames
    cachedNames = buildCandidates(await loadRegistry(), settings, nativeExit)
    return cachedNames
  }

  return {
    name: PROVIDER_NAME,
    async list() {
      return [...(await candidates()).values()]
    },
    async get(candidate: Pick<Candidate, 'name' | 'locator'>) {
      const known = (await candidates()).get(candidate.name)
      if (known === undefined || known.locator.body !== candidate.locator?.body) {
        throw new Error(`pstack does not serve a skill named ${String(candidate.name)}`)
      }
      const body = await readFile(known.locator.body, 'utf8')
      return {
        name: known.name,
        description: known.description,
        ...(known.whenToUse === undefined ? {} : { whenToUse: known.whenToUse }),
        invocation: known.invocation,
        provider: known.provider,
        source: known.source,
        resourceBase: known.resourceBase,
        path: known.path,
        content: known.locator.mode ? `${body}${renderSettings(settings, await routeHealth(ctx, settings), collaboration.enabled)}\nSession checks: ${runtime.enabled ? 'Delegation checks the binding automatically. Use pstack_verify if configured, then pstack_closeout.' : 'runtime checks unavailable; session authorization and independent verification are NOT VERIFIED.'}\n` : body,
      }
    },
  }
}
