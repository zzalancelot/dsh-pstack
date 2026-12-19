import type { CliSettings } from '../shared/models.mjs'

interface CheckOptions { signal?: AbortSignal; timeoutMs?: number }
export interface CliCheck { id: string; path: string; available: boolean; reviewSupported: boolean }
import { tmpdir } from 'node:os'
import { resolveCli } from './detect-models.mjs'
import { runReviewer } from './verification.mjs'
import { realpathSync, statSync } from 'node:fs'
import { supportsIndependentReview } from './reviewer-adapter.mjs'

export { supportsIndependentReview }

function executableIdentity(path: string) {
  try {
    const real = realpathSync(path), info = statSync(real)
    return JSON.stringify([real, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, info.mode])
  } catch { return 'missing' }
}

/** Keep startup results across settings-page mounts, without running CLI on GET. */
export function createCliCheckCache() {
  const entries = new Map<string, { identity: string; cli: CliCheck & { checked: boolean } }>()
  const key = (id: string, path: string) => JSON.stringify([id, path])
  return {
    identity: executableIdentity,
    remember(cli: CliCheck, before: string) {
      const identity = executableIdentity(cli.path)
      if (identity !== before) return
      const id = key(cli.id, cli.path)
      entries.delete(id)
      entries.set(id, { identity, cli: { ...cli, checked: true } })
      if (entries.size > 64) {
        const first = entries.keys().next()
        if (!first.done) entries.delete(first.value)
      }
    },
    get(id: string, path: string) {
      const entry = entries.get(key(id, path))
      if (!entry) return null
      if (entry.identity !== executableIdentity(path)) {
        return { ...entry.cli, available: false, checked: false }
      }
      return { ...entry.cli }
    },
  }
}

/** Local startup probe only: no model, authentication request or settings save. */
export async function checkCli(settings: CliSettings, id: string, { signal = new AbortController().signal, timeoutMs = 5000 }: CheckOptions = {}): Promise<CliCheck> {
  const cli = resolveCli(settings, id)
  let available = false
  if (cli.available) {
    try {
      const run: unknown = await runReviewer(cli.path, ['--version'], '', tmpdir(), signal, timeoutMs)
      available = run !== null && typeof run === 'object' &&
        'code' in run && run.code === 0 && 'cancelled' in run && run.cancelled === false &&
        'timedOut' in run && run.timedOut === false
    } catch { /* Do not expose CLI output or environment details. */ }
  }
  return { id, path: cli.path, available, reviewSupported: supportsIndependentReview(id) }
}
