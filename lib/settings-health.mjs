import { tmpdir } from 'node:os'
import { resolveCli } from './detect-models.mjs'
import { runReviewer } from './verification.mjs'

/** Check selected routes once, never return provider errors or CLI output. */
export async function checkSettingsHealth(ctx, settings, { timeoutMs = 15000, signal } = {}) {
  const selected = new Map()
  const collect = (value, effort = '') => {
    for (const part of String(value ?? '').split(',')) {
      const [route, inline] = part.trim().split('@')
      if (!route || route === 'inherit') continue
      if (!selected.has(route)) selected.set(route, new Set())
      selected.get(route).add(inline || effort)
    }
  }
  for (const [role, value] of Object.entries(settings.models ?? {})) collect(value, settings.efforts?.[role])
  for (const value of Object.values(settings.additionalModels ?? {})) collect(value)
  for (const value of Object.values(settings.pools ?? {})) collect(value)
  if (settings.verificationModel) collect(settings.verificationModel)
  if (settings.verificationCli) collect(`cli:${settings.verificationCli}`)
  if (selected.size > 64) throw new Error('Too many selected routes')
  const checked = await Promise.all([...selected].map(async ([route, efforts]) => {
    const controller = new AbortController()
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
    let timer
    const probe = async () => {
      combined.throwIfAborted()
      if (route.startsWith('cli:')) {
        const cli = resolveCli(settings, route.slice(4))
        if (!cli.available) return false
        const run = await runReviewer(cli.path, ['--version'], '', tmpdir(), combined, Math.min(timeoutMs, 5000))
        return run.code === 0 && !run.cancelled && !run.timedOut
      }
      const cut = route.indexOf('/')
      if (cut < 1 || cut === route.length - 1) return false
      const llm = ctx.get('llm')
      if (!llm?.resolveCallConfig || !llm?.stream) return false
      const provider = route.slice(0, cut), model = route.slice(cut + 1)
      for (const effort of efforts) {
        combined.throwIfAborted()
        await llm.resolveCallConfig({ provider, model, ...(effort ? { reasoningEffort: effort } : {}) }, combined)
      }
      combined.throwIfAborted()
      const effort = efforts.values().next().value
      for await (const chunk of llm.stream({ provider, model, ...(effort ? { reasoningEffort: effort } : {}), maxTokens: 128,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK.' }] }], signal: combined })) {
        if (chunk.type === 'finish') return ['stop', 'max-tokens'].includes(chunk.reason?.kind)
      }
      return false // Metadata and partial output alone do not prove a successful request.
    }
    try {
      const available = await Promise.race([probe(), new Promise(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve(false) }, timeoutMs)
      })])
      return { route, available }
    } catch { return { route, available: false } }
    finally { clearTimeout(timer) }
  }))
  const unavailable = checked.filter(item => !item.available).map(item => item.route)
  return { available: unavailable.length === 0, unavailable,
    message: unavailable.length ? `${unavailable.join('、')} 不可用` : '都可用' }
}
