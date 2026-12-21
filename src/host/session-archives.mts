import { archiveCandidates } from './session-links.mjs'
import type { WorkspaceContext } from './workspace-services.mjs'

export function registerSessionArchives(ctx: WorkspaceContext, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false, pending = false
  let archiving: string | undefined

  async function reconcile() {
    const registry = ctx.get('workspaceRegistry')
    if (!registry?.archiveSession || !registry.archivedSessionIds?.length) return
    const query = ctx.get('sessionQuery')
    if (!query?.listSessions) return
    const archived = new Set(registry.archivedSessionIds)
    const candidates = await archiveCandidates(await query.listSessions(), archived)
    for (const { sessionId, parentSessionId } of candidates) {
      if (signal.aborted) return
      const current = registry.archivedSessionIds
      if (!current.includes(parentSessionId) || current.includes(sessionId)) continue
      archiving = sessionId
      try {
        // Keep DSH's active-session guard. Never stop a turn to archive it.
        await registry.archiveSession(sessionId)
      } catch {
        ctx.logger?.warn?.(`pstack: could not archive worker ${sessionId}`)
      } finally { archiving = undefined }
    }
  }

  // DSH waits for archive listeners inside its serialized workspace write.
  // Return immediately and coalesce bulk changes outside that transaction.
  function schedule(parentId?: string) {
    if (signal.aborted || timer || (parentId && !ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(parentId))) return
    if (running) { pending = true; return }
    timer = setTimeout(() => {
      timer = undefined
      running = true
      void reconcile().catch(() => ctx.logger?.warn?.('pstack: worker archive scan failed')).finally(() => {
        running = false
        if (pending) { pending = false; schedule() }
      })
    }, 25)
    timer.unref()
  }
  ctx.on?.('workspace/session-archived', ({ sessionId }) => {
    if (sessionId !== archiving) schedule()
  })
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  schedule()
  return schedule
}
