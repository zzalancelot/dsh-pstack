import { inTaskRange } from './workspace-state.mjs'
import type { Session, SessionEvent, Task, Evidence } from './workspace-domain.mjs'
import type { WorkspaceContext } from './workspace-services.mjs'
export type HistoryTask = Pick<Task, 'taskType' | 'sessionId' | 'eventStart' | 'eventEnd' | 'previousStageId'> & {native?: boolean}
import type { ToolGroup } from '../shared/tool-idle.mjs'
import { toolGroup } from './capability-pool.mjs'
import { evidenceIndex } from './workspace-evidence.mjs'
import { isRecord } from '../shared/contracts.mjs'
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
    if (group.length && safe && !calls.size &&
        (group.length > 1 || group[0]?.data.source?.kind !== 'pstack-audit')) {
      view.replace(group, 'user/message', {
        id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice', summary: '历史任务已归档' },
        content: [{ type: 'text', text: '[Archived. Current assignment only.]' }],
      })
      changed = true
    }
    group.length = 0
    calls.clear()
    safe = true
  }
  // Keep the latest verbatim copy of every distinct DSH runtime reminder.
  // Only deduplicate these four known sections from completed stages.
  // Preserve all policy changes, unknown sections and original audit events.
  const latestTools = new Set<string>()
  const partial = new Map<number, Set<string>>()
  const seen = new Set<string>(), redundant = new Set<number>()
  for (let i = view.nodes.length - 1; i >= 0; i--) {
    const e = view.nodes[i]
    if (!e || e.seq >= task.eventStart || !session.isOwnSeq?.(e.seq)) continue
    if (e.type === 'developer/message') {
      // Only machine deltas from the registry. Retain the last operation on
      // every name verbatim, including removals. Unknown fields fail closed.
      const msg = e.data.message
      if (msg?.role !== 'developer' || msg.source?.kind !== 'tool-registry' ||
          Object.keys(msg.source).length !== 1 || !msg.content.length) continue
      const names = msg.content.map(part => isRecord(part) && Object.keys(part).length === 2 &&
        (part.type === 'tool-addition' || part.type === 'tool-removal') &&
        typeof part.toolName === 'string' ? part.toolName : '')
      if (!names.every(Boolean)) continue
      const keep = names.filter(name => !latestTools.has(name))
      if (!keep.length) redundant.add(e.seq)
      else if (keep.length < names.length) partial.set(e.seq, new Set(keep))
      for (const name of keep) latestTools.add(name)
      continue
    }
    if (e.type !== 'user/message') continue
    const m = session.deriveEventMessage?.(e)
    if (m?.role === 'user' && m.source?.kind === 'skill-invocation' && m.source.name === 'pstack' &&
        m.source.form === 'instructions' && m.content.length === 1 && m.content[0]?.text === 'Standard /pstack') {
      if (seen.has('standard')) redundant.add(e.seq)
      seen.add('standard')
      continue
    }
    if (m?.role !== 'user' || m.source?.kind !== 'runtime-context' ||
        m.source.sections?.map(s => s.name).join('|') !== 'working-directory:current|sandbox:policy|approval:policy|subagent:identity' ||
        m.content.length !== 1 || m.content[0]?.type !== 'text') continue
    // DSH changes the introductory sentence on a refresh even when the
    // complete snapshot is identical. Match only its two exact envelopes.
    if (m.source.form === 'snapshot' && m.source.sections.every(s => typeof s.text === 'string')) {
      const header = '<system-reminder>\nThe following information describes your current session'
      const body = '\n\n' + m.source.sections.map(s => s.text).join('\n\n') + '\n</system-reminder>'
      const refresh = '. It replaces earlier versions of this context, including any retained in conversation summaries.'
      const snapshot = JSON.stringify(m.source)
      if (m.content[0].text === header + refresh + body) seen.add(snapshot)
      if (m.content[0].text === header + ':' + body && seen.has(snapshot)) redundant.add(e.seq)
    }
    const key = JSON.stringify([m.source, m.content])
    if (seen.has(key)) redundant.add(e.seq)
    else seen.add(key)
  }
  // Never shadow policy instructions, approvals or unknown plugin
  // messages. Only replace complete assistant/tool exchanges.
  for (const e of view.nodes) {
    if (!e || e.seq >= task.eventStart || session.isOwnSeq?.(e.seq) === false) { flush(); continue }
    if (redundant.has(e.seq)) { group.push(e); continue }
    const keep = partial.get(e.seq)
    if (keep && e.data.message) {
      flush()
      const msg = e.data.message
      const content = msg.content.filter(part => isRecord(part) && typeof part.toolName === 'string' && keep.has(part.toolName))
      // DSH requires headerSeq iff this exact delta contains additions.
      const data = { ...e.data, message: { ...msg, id: randomUUID(), content } }
      if (!content.some(part => part.type === 'tool-addition')) Reflect.deleteProperty(data, 'headerSeq')
      view.replace([e], e.type, data)
      changed = true
      continue
    }
    const msg = session.deriveEventMessage?.(e)
    if (msg?.role === 'assistant') {
      for (const p of msg.content) if (p.type === 'tool-call') {
        if (typeof p.id !== 'string' || !p.id || calls.has(p.id)) safe = false
        else calls.add(p.id)
      }
    } else if (msg?.role === 'tool') {
      if (!msg.toolCallId || !calls.delete(msg.toolCallId)) safe = false
    } else if (msg?.role !== 'user' ||
        !['user','time-context','ptc-mode','skill-catalog','pstack-audit'].includes(msg.source?.kind ?? '')) {
      flush()
      continue
    }
    group.push(e)
  }
  flush()
  view.commit()
  return changed
}

// DSH retains old system updates after removing a declaration. Only replace
// content explicitly owned by a retired tool, never host policy or unknown parts.
function retireHints(view: NonNullable<ReturnType<typeof projection>>, session: Session, event: SessionEvent,
  expired: ReadonlySet<ToolGroup>) {
  const msg = session.deriveEventMessage?.(event)
  const source = msg?.source
  if (msg?.role !== 'system' || source?.kind !== 'system-prompt' || !source.sections?.length) return
  const remove = new Set<number>()
  const indices: number[] = []
  for (const section of source.sections) {
    const i = 'contentIndex' in section ? section.contentIndex : undefined
    if (typeof i !== 'number' || !Number.isInteger(i) || !msg.content[i] || indices.includes(i)) return
    indices.push(i)
    if ('state' in section && section.state !== 'active') continue
    const name = section.name
    const group = name === 'tool:bridge-browser' ? 'browser'
      : name.startsWith('tool:') ? toolGroup(name.slice(5)) : undefined
    const part = msg.content[i]
    if (part?.type !== 'text') continue
    const fileHint = name === 'context:file-reference' &&
      part.text?.startsWith('Resolve relative @paths from workspace root. Use ')
    if ((group && expired.has(group)) || (fileHint && expired.has('filesystem.read'))) remove.add(i)
  }
  if (!remove.size) return
  const content = msg.content.filter((_, i) => !remove.has(i))
  if (!content.length) {
    view.replace([event], 'user/message', { id: randomUUID(), role: 'user',
      source: { kind: 'pstack-audit', form: 'notice', summary: '空闲工具已回收' },
      content: [{ type: 'text', text: 'Idle tools hidden. Request capabilities again if needed.' }] })
    return
  }
  const sections = source.sections.flatMap((section, n) => {
    const index = indices[n]
    if (index === undefined || remove.has(index)) return []
    return [{ ...section, contentIndex: index - [...remove].filter(i => i < index).length }]
  })
  view.replace([event], 'system/message', { ...event.data,
    message: { ...msg, id: randomUUID(), content, source: { ...source, sections } } })
}

export function pruneReads(ctx: WorkspaceContext, session: Session, task: HistoryTask | undefined,
  turn: number, step: number, expired?: ReadonlySet<ToolGroup>) {
  // Amortize prefix-cache invalidation. An eviction already changes the tool
  // list, so fold the newly idle results into the same request.
  const periodic = Number.isInteger(step) && step >= 5 && (step - 5) % 4 === 0
  const inspect = task && !task.native && task.taskType !== 'research' && step >= 4 && step % 2 === 0
  if (!task || (!periodic && !expired?.size && !inspect)) return
  const view = projection(ctx, session)
  if (!view) return
  // Keep the newest step intact and avoid invalidating a small cached
  // prefix. Large batched reads can exceed the normal window in one step.
  let volume = 0
  if (inspect || periodic) for (const e of view.nodes) {
    if (!e || e.type !== 'tool/result' || e.surfaceOp?.op === 'replace' || e.data.turn !== turn ||
        !inTaskRange(task, e.seq) || e.data.message?.isError) continue
    volume += e.data.message?.content[0]?.text?.length ?? 0
    if (volume > 16384) break
  }
  const pressure = !task.native && task.taskType !== 'research' && volume > 16384
  if (!pressure && !periodic && !expired?.size) return
  let retained = task.taskType === 'research' && !task.native ? 8192 : 0
  const calls = new Map<string, string>()
  const captured = task.native ? new Map<string, Evidence>() : new Map(evidenceIndex(session, task).map(row => [row.id, row]))
  for (const e of view.nodes) {
    if (!e || session.isOwnSeq?.(e.seq) === false) continue
    if (expired?.size && e.type === 'system/message') retireHints(view, session, e, expired)
    if (!inTaskRange(task, e.seq) || e.surfaceOp?.op === 'replace') continue
    if (e.type === 'assistant/message') {
      for (const p of e.data.message?.content ?? []) {
        if (p.type === 'tool-call' && typeof p.id === 'string' && p.id && p.name) calls.set(p.id, p.name)
      }
    }
    if (e.type !== 'tool/result' || !e.data.message?.toolCallId) continue
    const name = calls.get(e.data.message.toolCallId)
    if (!name) continue
    calls.delete(e.data.message.toolCallId)
    const read = ['glob','read','grep'].includes(name)
    const group = toolGroup(name)
    const retiring = group && expired?.has(group)
    // Large finished edits and checks are replayable via the same task-local
    // page mechanism. Leave the latest steps and failed checks intact.
    const replayable = !task.native && ['edit','write','pstack_check'].includes(name)
    const age = e.data.turn === turn && typeof e.data.step === 'number' ? step - e.data.step : 0
    const early = pressure && read && age >= 2 && task.sessionId === session.id && session.isOwnSeq?.(e.seq)
    if (!retiring && !early && !((read || replayable) && periodic && age >= 4)) continue
    if (!read && (!session.isOwnSeq?.(e.seq) || task.sessionId !== session.id)) continue
    const msg = session.deriveEventMessage?.(e)
    if (!msg || msg.isError || msg.content.length !== 1 || msg.content[0]?.type !== 'text') continue
    const text = msg.content[0].text
    if (!text || text.length < 1500) continue
    if (name === 'pstack_check') {
      try { if (JSON.parse(text)?.passed !== true) continue } catch { continue }
    }
    const pageId = (read ? 'read-' : 'tool-') + e.seq
    const entry = captured.get('ev-' + e.seq)
    if (entry?.tool === 'read' && entry.from === 1 && text.length <= retained &&
        text.endsWith('(End of file - total ' + entry.to + ' lines)\n</content>')) {
      retained -= text.length
      continue
    }
    const marker = entry?.from ? JSON.stringify([entry.id, entry.path?.slice(-180), entry.from, entry.to]) + ' ' : ''
    const hint = retiring ? 'Request ' + group + ' again to replay. ' : ''
    // A long DSH path can fill the entire preview. Only remove a header
    // reconstructed exactly from the citation and this session's workspace.
    let excerpt = text.slice(0, marker ? 65 : 140)
    if (marker && entry?.tool === 'read' && entry.path && entry.path.length <= 180) {
      const cwd = session.header?.cwd
      const path = cwd && !entry.path.startsWith('/') ? cwd.replace(/\/$/, '') + '/' + entry.path : entry.path
      const header = '<path>' + path + '</path>'
      if (text.startsWith(header)) excerpt = excerpt.slice(header.length)
    }
    const preview = marker + excerpt + '\n[… ' + text.length + ' chars. ' + hint + (task.native ? 'pstack_worker ' : 'pstack_work ') +
      JSON.stringify({ action: 'page', pageId, offset: 0 }) + ']'
    view.replace([e], 'tool/result', { ...e.data, message: { ...msg, content: [{ type: 'text', text: preview }] } })
  }
  view.commit()
}

// Once the parent has delivered a visible answer, its internal notification
// otherwise travels with every subsequent request. Keep actual user input,
// public replies, unresolved work and the two latest goals intact.
export function pruneCoordinator(ctx: WorkspaceContext, session: Session,
  goals: readonly { id: string, revision: number, status: string, notified?: string }[]) {
  if (goals.length < 6) return
  const receipts = new Map<string, typeof goals[number]>()
  for (const goal of goals.slice(0, -2)) {
    if (['verified', 'failed'].includes(goal.status) &&
        goal.notified?.startsWith([session.id, goal.id, goal.revision, goal.status, ''].join('/')))
      receipts.set(goal.notified, goal)
  }
  if (!receipts.size) return
  const view = projection(ctx, session)
  if (!view) return
  const visible = new Set(view.nodes.map(e => e?.seq))
  const ready: [SessionEvent, string][] = []
  let pending: SessionEvent | undefined
  let answered = false
  for (const e of session.snapshotEvents()) {
    if (!session.isOwnSeq?.(e.seq) || e.surfaceOp?.op === 'replace') continue
    if (e.type === 'user/message' && e.data.source?.kind === 'user') {
      pending = visible.has(e.seq) && receipts.has(e.data.source.rpcId ?? '') &&
        e.data.content?.length === 1 && e.data.content[0]?.type === 'text' &&
        e.data.content[0].text?.startsWith('[pstack-result] ') ? e : undefined
      answered = false
    } else if (pending && e.type === 'assistant/message') {
      const parts = e.data.message?.content ?? []
      answered = visible.has(e.seq) && !parts.some(p => p.type === 'tool-call') &&
        parts.some(p => p.type === 'text' && p.text?.trim())
    } else if (pending && e.type === 'turn/end') {
      const goal = receipts.get(pending.data.source?.rpcId ?? '')
      if (goal && answered && e.data.reason?.kind === 'completed')
        ready.push([pending, goal.id + ' ' + goal.status])
      pending = undefined
    }
  }
  // Amortize prefix invalidation across several settled requests.
  if (ready.length < 4) return
  for (const [event, label] of ready) {
    view.replace([event], 'user/message', {
      id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice', summary: label },
      content: [{ type: 'text', text: '[' + label + ']' }],
    })
  }
  view.commit()
}
