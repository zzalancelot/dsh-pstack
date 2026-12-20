import type { Session, SessionEvent, Task, Evidence } from './workspace-domain.mjs'
import type { WorkspaceContext } from './workspace-services.mjs'
type HistoryTask = Pick<Task, 'taskType' | 'sessionId' | 'eventStart' | 'eventEnd' | 'previousStageId'> & {native?: boolean}
import { evidenceIndex } from './workspace-evidence.mjs'
import { randomUUID } from 'node:crypto'

// DSH's prune protocol changes only the model surface. Original events remain
// addressable by seq, including the old task's output and tool receipts.
function projection(ctx: WorkspaceContext, session: Session) {
  const meter = ctx.get('tokenMeter')
  if (!meter?.estimateMessage || !session.surface?.nodes || !session.eventAt || !session.deriveEventMessage) return
  const events = session.snapshotEvents()
  if (events.findLast(e => e.type === 'compaction/start' || e.type === 'compaction/end')?.type === 'compaction/start') return
  const nodes = [...session.surface.nodes].map(seq => session.eventAt?.(seq))
  const batch: unknown[] = []
  const replace = (events: SessionEvent[], type: string, data: object) => {
    const seqs = events.map(e => e.seq)
    const start = seqs[0], end = seqs.at(-1)
    const cost = events.reduce((n,e) => n + meter.estimateMessage(session.deriveEventMessage?.(e)), 0)
    batch.push(['compaction/prune', {
      shadowedRange: { start, end }, shadowedSeqs: seqs, shadowedTokenCount: cost,
    }], [type, data, { surfaceOp: { op: 'replace', startSeq: start, endSeq: end }, sourceEventSeqs: seqs }])
  }
  return { nodes, replace, commit() { if (batch.length) session.append(batch) } }
}

export function isolateHistory(ctx: WorkspaceContext, session: Session, task: HistoryTask) {
  if (!task.previousStageId || !task.eventStart) return false
  const view = projection(ctx, session)
  if (!view) return false
  const group: SessionEvent[] = [], calls = new Set<string>()
  let changed = false, safe = true
  const flush = () => {
    if (group.length && safe && !calls.size) {
      view.replace(group, 'user/message', {
        id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice', summary: '历史任务已归档' },
        content: [{ type: 'text', text: '[Prior work archived. Follow current assignment only.]' }],
      })
      changed = true
    }
    group.length = 0
    calls.clear()
    safe = true
  }
  // Never shadow system/developer instructions, host policies, approvals or
  // unknown plugin messages. Only replace complete assistant/tool exchanges.
  for (const e of view.nodes) {
    if (!e || e.seq >= task.eventStart) { flush(); continue }
    const msg = session.deriveEventMessage?.(e)
    if (msg?.role === 'assistant') {
      for (const p of msg.content) if (p.type === 'tool-call') {
        if (typeof p.id !== 'string' || !p.id || calls.has(p.id)) safe = false
        else calls.add(p.id)
      }
    } else if (msg?.role === 'tool') {
      if (!msg.toolCallId || !calls.delete(msg.toolCallId)) safe = false
    } else if (msg?.role !== 'user' || !['user','time-context','ptc-mode','skill-catalog','pstack-audit'].includes(msg.source?.kind ?? '')
      || msg.source?.summary === '历史任务已归档') {
      flush()
      continue
    }
    group.push(e)
  }
  flush()
  view.commit()
  return changed
}

export function pruneReads(ctx: WorkspaceContext, session: Session, task: HistoryTask | undefined, turn: number, step: number) {
  // Amortize prefix-cache invalidation across multiple requests.
  if (!task || !Number.isInteger(step) || step < 5 || (step - 5) % 4) return
  const view = projection(ctx, session)
  if (!view) return
  // Keep a small complete source visible for exact-value reports (e.g.
  // manifests). Bound the total across the turn, even on repeated prunes.
  let retained = task.taskType === 'research' && !task.native ? 8192 : 0
  const reads = new Set<string>()
  const captured = task.native ? new Map<string, Evidence>() : new Map(evidenceIndex(session, task).map(row => [row.id, row]))
  for (const e of view.nodes) {
    if (!e || e.seq < (task.eventStart ?? 0) || e.data.turn !== turn || (e.data.step ?? 0) > step - 4) continue
    if (e.type === 'assistant/message') {
      for (const p of e.data.message?.content ?? []) if (p.type === 'tool-call' && typeof p.id === 'string' && p.id && ['glob','read','grep'].includes(p.name ?? '')) reads.add(p.id)
    }
    if (e.type !== 'tool/result' || !e.data.message?.toolCallId || !reads.has(e.data.message.toolCallId)) continue
    const msg = session.deriveEventMessage?.(e)
    if (!msg || msg.isError || msg.content.length !== 1 || msg.content[0]?.type !== 'text') continue
    const text = msg.content[0].text
    if (!text || text.length < 1500) continue
    const pageId = 'read-' + e.seq
    const entry = captured.get('ev-' + e.seq)
    if (entry?.tool === 'read' && entry.from === 1 && text.length <= retained &&
        text.endsWith('(End of file - total ' + entry.to + ' lines)\n</content>')) {
      retained -= text.length
      continue
    }
    const marker = entry?.from ? JSON.stringify([entry.id, entry.path?.slice(-180), entry.from, entry.to]) + ' ' : ''
    const preview = marker + text.slice(0, marker ? 65 : 140) + '\n[… ' + text.length + ' chars. ' + (task.native ? 'pstack_worker ' : 'pstack_work ') +
      JSON.stringify({ action: 'page', pageId, offset: 0 }) + ']'
    view.replace([e], 'tool/result', { ...e.data, message: { ...msg, content: [{ type: 'text', text: preview }] } })
  }
  view.commit()
}
