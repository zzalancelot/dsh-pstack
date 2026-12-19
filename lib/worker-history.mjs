import { evidenceIndex } from './workspace-evidence.mjs'
import { randomUUID } from 'node:crypto'

// DSH's prune protocol changes only the model surface. Original events remain
// addressable by seq, including the old task's output and tool receipts.
function projection(ctx, session) {
  const meter = ctx.get('tokenMeter')
  if (!meter?.estimateMessage || !session.surface?.nodes || !session.eventAt || !session.deriveEventMessage) return
  const events = session.snapshotEvents()
  if (events.findLast(e => e.type === 'compaction/start' || e.type === 'compaction/end')?.type === 'compaction/start') return
  const nodes = [...session.surface.nodes].map(seq => session.eventAt(seq))
  const batch = []
  function replace(events, type, data) {
    const seqs = events.map(e => e.seq)
    const start = seqs[0], end = seqs.at(-1)
    const cost = events.reduce((n,e) => n + meter.estimateMessage(session.deriveEventMessage(e)), 0)
    batch.push(['compaction/prune', {
      shadowedRange: { start, end }, shadowedSeqs: seqs, shadowedTokenCount: cost,
    }], [type, data, { surfaceOp: { op: 'replace', startSeq: start, endSeq: end }, sourceEventSeqs: seqs }])
  }
  return { nodes, replace, commit() { if (batch.length) session.append(batch) } }
}

export function isolateHistory(ctx, session, task) {
  if (!task.previousStageId || !task.eventStart) return false
  const view = projection(ctx, session)
  if (!view) return false
  const group = [], calls = new Set()
  let changed = false, safe = true
  function flush() {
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
    if (e.seq >= task.eventStart) { flush(); continue }
    const msg = session.deriveEventMessage(e)
    if (msg?.role === 'assistant') {
      for (const p of msg.content) if (p.type === 'tool-call') calls.add(p.id)
    } else if (msg?.role === 'tool') {
      if (!calls.delete(msg.toolCallId)) safe = false
    } else if (msg?.role !== 'user' || !['user','time-context','ptc-mode','skill-catalog','pstack-audit'].includes(msg.source?.kind)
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

export function pruneReads(ctx, session, task, turn, step) {
  // Amortize prefix-cache invalidation across multiple requests.
  if (!task || !Number.isInteger(step) || step < 5 || (step - 5) % 4) return
  const view = projection(ctx, session)
  if (!view) return
  const reads = new Set()
  const captured = task.native ? new Map() : new Map(evidenceIndex(session, task).map(row => [row.id, row]))
  for (const e of view.nodes) {
    if (e.seq < (task.eventStart ?? 0) || e.data.turn !== turn || e.data.step > step - 4) continue
    if (e.type === 'assistant/message') {
      for (const p of e.data.message.content) if (p.type === 'tool-call' && ['glob','read','grep'].includes(p.name)) reads.add(p.id)
    }
    if (e.type !== 'tool/result' || !reads.has(e.data.message.toolCallId)) continue
    const msg = session.deriveEventMessage(e)
    if (msg.isError || msg.content.length !== 1 || msg.content[0].type !== 'text') continue
    const text = msg.content[0].text
    if (text.length < 1500) continue
    const pageId = 'read-' + e.seq
    const entry = captured.get('ev-' + e.seq)
    const marker = entry?.from ? JSON.stringify([entry.id, entry.path?.slice(-180), entry.from, entry.to]) + ' ' : ''
    const preview = marker + text.slice(0, marker ? 65 : 140) + '\n[… ' + text.length + ' chars. ' + (task.native ? 'pstack_worker ' : 'pstack_work ') +
      JSON.stringify({ action: 'page', pageId, offset: 0 }) + ']'
    view.replace([e], 'tool/result', { ...e.data, message: { ...msg, content: [{ type: 'text', text: preview }] } })
  }
  view.commit()
}
