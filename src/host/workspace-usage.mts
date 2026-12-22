import type { Task, Tree } from './workspace-domain.mjs'
import type { WorkspaceContext } from './workspace-services.mjs'
import { inTaskRange, taskEvents, unfinished } from './workspace-state.mjs'
import { collectConversationUsage, foldSessionUsage, totalsOfBuckets } from './session-usage.mjs'

export function createTaskUsage(ctx: WorkspaceContext, signal: AbortSignal) {
  // The coordinator ledger may have stopped before later revisions ran.
  // Read each worker log once per poll and retain only counts for closed tasks.
  const completedUsage = new WeakMap<Task, {end: number | undefined, total: number}>()
  const usageCaches = new WeakMap<Task, import('./session-usage.mjs').ReadOptions['cache']>()
  return async function taskUsage(tree: Tree) {
    const tokens = new Map<string, number>(), groups = new Map<string, Task[]>()
    const query = ctx.get('sessionQuery')
    for (const task of tree.data.tasks) {
      if (!task.goalId || !task.sessionId) continue
      const cached = completedUsage.get(task)
      if (cached && cached.end === task.eventEnd) {
        tokens.set(task.id, cached.total)
        continue
      }
      const group = groups.get(task.sessionId) ?? []
      group.push(task)
      groups.set(task.sessionId, group)
    }
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)])
    for (const [sessionId, tasks] of groups) {
      if (!tasks[0]) continue
      const closed = tasks.every(t => !unfinished(t))
      const cache = usageCaches.get(tasks[0]) ?? new Map()
      if (!closed) usageCaches.set(tasks[0], cache)
      let usage
      if (!deadline.aborted && typeof query?.traceSession === 'function' && typeof query.observeSession === 'function') {
        try {
          const request = { sessionQuery: query, sessionId, cache, signal: deadline }
          usage = await collectConversationUsage(request)
        } catch { /* The live session or saved ledger may still be available. */ }
      }
      for (const task of tasks) {
        let total
        if (usage) {
          if (task.eventStart == null && task.eventEnd == null) total = usage.totals.totalTokens
          else {
            // Turns include subagents charged to their spawning worker turn.
            const starts = cache.get(sessionId)?.accumulator.turnSeq
            total = usage.turns.reduce((sum: number, turn: {turn: number, totalTokens: number}) => {
              const seq = starts?.get(turn.turn)
              return seq != null && inTaskRange(task, seq) ? sum + turn.totalTokens : sum
            }, 0)
          }
        } else {
          const session = ctx.get('sessions')?.get?.(sessionId)
          if (!session?.snapshotEvents) continue
          const fold = foldSessionUsage(taskEvents(session, task), session.inheritedEventCount)
          total = [...fold.byRoute.values()].reduce((sum, row) => sum + totalsOfBuckets(row).totalTokens, 0)
        }
        if (total > 0) {
          tokens.set(task.id, total)
          if (closed && usage?.complete) completedUsage.set(task, { end: task.eventEnd, total })
        }
      }
      if (closed) usageCaches.delete(tasks[0])
    }
    return tokens
  }
}
