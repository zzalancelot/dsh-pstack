// Generated from src/host by npm run build.
import { archiveCandidates } from "./session-links.mjs";
function registerSessionArchives(ctx, signal) {
  let timer;
  let running = false, pending = false;
  let archiving;
  async function reconcile() {
    const registry = ctx.get("workspaceRegistry");
    if (!registry?.archiveSession || !registry.archivedSessionIds?.length) return;
    const query = ctx.get("sessionQuery");
    if (!query?.listSessions) return;
    const archived = new Set(registry.archivedSessionIds);
    const candidates = await archiveCandidates(await query.listSessions(), archived);
    for (const { sessionId, parentSessionId } of candidates) {
      if (signal.aborted) return;
      const current = registry.archivedSessionIds;
      if (!current.includes(parentSessionId) || current.includes(sessionId)) continue;
      archiving = sessionId;
      try {
        await registry.archiveSession(sessionId);
      } catch {
        ctx.logger?.warn?.(`pstack: could not archive worker ${sessionId}`);
      } finally {
        archiving = void 0;
      }
    }
  }
  function schedule(parentId) {
    if (signal.aborted || timer || parentId && !ctx.get("workspaceRegistry")?.archivedSessionIds?.includes(parentId)) return;
    if (running) {
      pending = true;
      return;
    }
    timer = setTimeout(() => {
      timer = void 0;
      running = true;
      void reconcile().catch(() => ctx.logger?.warn?.("pstack: worker archive scan failed")).finally(() => {
        running = false;
        if (pending) {
          pending = false;
          schedule();
        }
      });
    }, 25);
    timer.unref();
  }
  ctx.on?.("workspace/session-archived", ({ sessionId }) => {
    if (sessionId !== archiving) schedule();
  });
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  schedule();
  return schedule;
}
export {
  registerSessionArchives
};
