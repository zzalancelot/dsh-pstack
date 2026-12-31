// Offline estimates and fixtures for pre-removal pstack-history-v1 sessions only.
// The host never imports this module or creates new indexes.
import { randomUUID } from 'node:crypto'
interface Call { type: 'tool-call'; name: string; arguments: string; id: string }
interface HistoryMessage {
  source?: { kind: string; name?: string; callId?: string; archive?: string; first?: number }
  isError?: boolean
  content: (Call | { type: 'text'; text: string } | { type: 'reasoning' })[]
}
interface Row {
  seq: number
  type: string
  data: HistoryMessage & { turn: number; step: number; message: HistoryMessage; interrupted?: boolean; error?: unknown; reason?: {kind: string} }
  sourceEventSeqs: number[]
  surfaceOp?: 'append' | {op: string; startSeq: number}
}
type Change = ['compaction/prune', { shadowedSeqs: number[]; shadowedTokenCount: number; shadowedRange: { start: number; end: number } }] |
  ['user/message', object, { surfaceOp: {op: 'replace'; startSeq: number; endSeq: number}; sourceEventSeqs: number[] }]
const tools = new Set(['read', 'read_file', 'grep', 'glob', 'ls', 'list_directory', 'search_files', 'bash', 'job_output'])
const marker = 'pstack-history-v1'
// Reject partial steps, public prose, projected/previously pruned records,
// failures, attachments and any unfamiliar blocks. Never index private reasoning.
function exchange(rows: Row[], start: number) {
  const event = rows[start]
  if (event?.type !== 'assistant/message' || event.surfaceOp !== 'append' || event.data.interrupted) return
  const { turn, step, message } = event.data
  const calls = new Map<string, Call>()
  for (const part of message.content) {
    if (part.type === 'reasoning') continue
    if (part.type !== 'tool-call' || !tools.has(part.name) || !part.id || calls.has(part.id)) return
    calls.set(part.id, part)
  }
  if (!calls.size) return
  const end = start + 1 + calls.size
  const results = []
  for (let i = start + 1; i < end; i++) {
    const row = rows[i]
    if (row?.type !== 'tool/result' || row.surfaceOp !== 'append' || row.data.error ||
        row.data.turn !== turn || row.data.step !== step) return
    const result = row.data.message
    const id = result.source?.callId
    const call = id && calls.get(id)
    if (!id || !call || result.isError || !result.content.every(b => b.type === 'text' && typeof b.text === 'string')) return
    results.push({ call, content: result.content })
    calls.delete(id)
  }
  return { end, turn, results }
}

function eligibleTurns(events: Row[], turn: number) {
  const eligible = new Set<number>()
  let current, managed, final, compacting = false
  for (const { type, data, surfaceOp } of events) {
    if (type === 'compaction/start') compacting = true
    if (type === 'compaction/end') compacting = false
    if (type === 'turn/start') {
      current = data.turn
      managed = final = false
    }
    if (type === 'user/message' && surfaceOp === 'append') {
      if (data.source?.kind === 'pstack-audit') managed = true
      if (data.source?.kind === 'skill-invocation' && data.source.name === 'pstack-off') managed = false
    }
    if (type === 'assistant/message') {
      final = data.turn === current && !data.interrupted && data.message.content.some(p => p.type === 'text' && p.text.trim()) &&
        !data.message.content.some(p => p.type === 'tool-call')
    }
    if (type === 'turn/end') {
      if (managed && final && current === data.turn && current < turn - 1 && data.reason?.kind === 'completed') eligible.add(current)
      current = undefined
    }
  }
  return !compacting && current === turn ? eligible : new Set<number>()
}

export function historyPlan(events: Row[], nodes: number[], turn: number, price: (message: object) => number) {
  const eligible = eligibleTurns(events, turn)
  if (!eligible.size) return []
  const rows: Row[] = []
  for (const seq of nodes) {
    const row = events[seq]
    if (!row) return []
    rows.push(row)
  }
  // Even an otherwise valid local pair is unsafe if a different step
  // crosses the cut. Be conservative with incomplete or corrupt surfaces.
  const pending = new Set()
  for (const row of rows) {
    if (row?.type === 'assistant/message') {
      if (pending.size) return []
      for (const part of row.data.message.content) {
        if (part.type !== 'tool-call') continue
        if (!part.id || pending.has(part.id)) return []
        pending.add(part.id)
      }
    } else if (row?.type === 'tool/result' && !pending.delete(row.data.message.source?.callId)) return []
  }
  if (pending.size) return []
  const inputs: Change[] = []
  let saved = 0, total = 0
  const costs = rows.map(row => {
    const message = row.type === 'user/message' ? row.data : row.data.message
    const cost = message.content.length ? price(message) : 0
    total += cost
    return cost
  })
  for (let start = 0; start < rows.length;) {
    let end = start, group
    const counts = new Map<string, number>()
    while ((group = exchange(rows, end)) && eligible.has(group.turn) && rows[start]?.data.turn === group.turn) {
      for (const { call } of group.results) counts.set(call.name, (counts.get(call.name) ?? 0) + 1)
      end = group.end
    }
    if (end === start) { start++; continue }
    const shadowedSeqs = nodes.slice(start, end)
    const shadowedTokenCount = costs.slice(start, end).reduce((n, cost) => n + cost, 0)
    const first = shadowedSeqs[0], last = shadowedSeqs.at(-1)
    if (first === undefined || last === undefined) return []
    const label = [...counts].map(([tool, n]) => tool + '×' + n).join(', ')
    const index = {
      id: randomUUID(), role: 'user', source: { kind: 'pstack-audit', form: 'notice', archive: marker, first,
        summary: 'pstack 历史工具记录' },
      content: [{ type: 'text', text: `Past turn ${rows[start]?.data.turn}: ${label}. Use pstack_recall(id=${first}) for details before relying on old results.` }],
    }
    const gain = shadowedTokenCount - price(index)
    if (gain >= 512) {
      inputs.push(['compaction/prune', { shadowedRange: { start: first, end: last }, shadowedSeqs, shadowedTokenCount }],
        ['user/message', index, { surfaceOp: { op: 'replace', startSeq: first, endSeq: last }, sourceEventSeqs: shadowedSeqs }])
      saved += gain
    }
    start = end
  }
  // Replacing a prefix can break a provider cache. Amortize that cost across
  // turns instead of rewriting a rolling window on every model request.
  return saved >= 32768 && saved >= total / 4 ? inputs : []
}
