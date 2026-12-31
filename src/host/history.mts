import type { CommandAgent, SessionContext, Session } from './session-services.mjs'
import type { Tools } from './tool-surface.mjs'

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
type HistorySession = Session & {
  surface: { nodes: number[] }
  inheritedEventCount: number
  readEvents(): Promise<Row[]>
  deriveEventMessage(event: Row): unknown
  isOwnSeq(seq: number): boolean
}
export type HistoryAgent = CommandAgent & { session: HistorySession }
interface Execution { agent: HistoryAgent; signal: AbortSignal }
interface Query { id: number; offset?: number; find?: string }
export type HistoryContext = {
  get(key: 'tools'): Tools<[Query, Execution], HistoryAgent> & { get?(name: string, agent: HistoryAgent): unknown }
} & SessionContext
// Read-only compatibility for visible indexes left by earlier pStack versions.
import { registerPublicTool } from './tool-surface.mjs'

const tools = new Set(['read', 'read_file', 'grep', 'glob', 'ls', 'list_directory', 'search_files', 'bash', 'job_output'])
const marker = 'pstack-history-v1'
const isIndex = (message: Pick<HistoryMessage, "source">) => message?.source?.kind === 'pstack-audit' && message.source.archive === marker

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

export async function recallHistory(session: HistorySession, { id, offset = 0, find }: Query) {
  if (![id, offset].every(n => Number.isSafeInteger(n) && n >= 0)) throw Error('Invalid history page')
  const events = await session.readEvents()
  const index = session.surface.nodes.map(seq => events[seq]).find(e => e?.type === 'user/message' &&
    isIndex(e.data) && e.data.source?.first === id && typeof e.surfaceOp === 'object' && e.surfaceOp?.op === 'replace' && e.surfaceOp.startSeq === id)
  if (!index || !session.isOwnSeq(index.seq)) throw Error('No such visible pstack history in this session')
  const rows = index.sourceEventSeqs.map(seq => {
    const event = events[seq]
    if (!session.isOwnSeq(seq) || !event || session.deriveEventMessage(event) !== event.data.message) throw Error('History unavailable')
    return event
  })
  const lines = []
  if (find !== undefined && (typeof find !== 'string' || !find.length || find.length > 256)) throw Error('Invalid search')
  // Search original text before JSON escaping. A hit selects its whole
  // exchange, with the same paging and no regular expressions.
  for (let i = 0; i < rows.length;) {
    const group = exchange(rows, i)
    if (!group) throw Error('Invalid history range')
    for (const { call, content } of group.results) {
      const output = content.map(b => {
        if (b.type !== 'text') throw Error('Invalid history content')
        return b.text
      })
      if (find && ![call.name, call.arguments, ...output].some(text => text.includes(find))) continue
      lines.push(JSON.stringify({ name: call.name, arguments: call.arguments, output }))
    }
    i = group.end
  }
  if (!lines.length && find) return { id, offset, nextOffset: null, text: '', matched: false }
  const text = lines.join('\n')
  if (offset >= text.length) throw Error('Offset beyond history')
  let end = Math.min(text.length, offset + 8192)
  if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--
  return { id, offset, nextOffset: end < text.length ? end : null, text: text.slice(offset, end) }
}

export function registerHistory(ctx: HistoryContext, allowed: (agent: HistoryAgent) => boolean) {
  const registry = ctx.get('tools')
  const supported = (session: HistorySession) => !session.header?.parentSession && session.header?.origin !== 'subagent' &&
    session.inheritedEventCount === 0 && typeof session.readEvents === 'function' && typeof session.isOwnSeq === 'function'
  const visible = (agent: HistoryAgent) => supported(agent.session) && allowed(agent) &&
    agent.session.deriveMessages().some(isIndex)
  registerPublicTool(registry, {
    name: 'pstack_recall', description: 'Read past tool data only. Optional literal find filters calls. Page with nextOffset and same filter.',
    parameters: { type: 'object', additionalProperties: false, required: ['id'], properties: {
      id: { type: 'integer', minimum: 0 }, offset: { type: 'integer', minimum: 0 },
      find: { type: 'string', minLength: 1, maxLength: 256 },
    } },
    output: { schema: { type: 'object', additionalProperties: true },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (!visible(exec.agent)) throw Error('History unavailable')
      return recallHistory(exec.agent.session, args)
    },
  }, visible)
}
