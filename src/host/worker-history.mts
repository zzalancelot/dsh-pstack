import type { Session, SessionEvent, Task } from './workspace-domain.mjs'
import type { WorkspaceContext } from './workspace-services.mjs'
export type HistoryTask = Pick<Task, 'taskType' | 'sessionId' | 'eventStart' | 'eventEnd' | 'previousStageId'> & {native?: boolean}
import type { ToolGroup } from '../shared/tool-idle.mjs'
import { toolGroup } from './capability-pool.mjs'
import { workerEntry } from './mode-command.mjs'
import { goalDelivered } from './workspace-state.mjs'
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
  // DSH owns registry deltas and runtime snapshots. Only coalesce our own
  // repeated mode marker across completed assignments.
  const redundant = new Set<number>()
  let seenStandard = false
  for (let i = view.nodes.length - 1; i >= 0; i--) {
    const e = view.nodes[i]
    if (e?.type !== 'user/message' || e.seq >= task.eventStart || !session.isOwnSeq?.(e.seq)) continue
    const m = session.deriveEventMessage?.(e)
    if (m?.role === 'user' && m.source?.kind === 'skill-invocation' && m.source.name === 'pstack' &&
        m.source.form === 'instructions' && m.content.length === 1 && m.content[0]?.text === workerEntry) {
      if (seenStandard) redundant.add(e.seq)
      seenStandard = true
    }
  }
  // Never shadow policy instructions, approvals or unknown plugin
  // messages. Only replace complete assistant/tool exchanges.
  for (const e of view.nodes) {
    if (!e || e.seq >= task.eventStart || session.isOwnSeq?.(e.seq) === false) { flush(); continue }
    if (redundant.has(e.seq)) { group.push(e); continue }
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

// Idle eviction retires declarations only. DSH owns tool results and their history.
export function retireToolHints(ctx: WorkspaceContext, session: Session, expired?: ReadonlySet<ToolGroup>) {
  if (!expired?.size) return
  const view = projection(ctx, session)
  if (!view) return
  for (const e of view.nodes) {
    if (e?.type === 'system/message' && session.isOwnSeq?.(e.seq) !== false)
      retireHints(view, session, e, expired)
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
    if ((goalDelivered(goal.status) || goal.status === 'failed') &&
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
