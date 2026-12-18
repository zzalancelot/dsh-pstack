import { createHash } from 'node:crypto'
import { taskEvents } from './workspace-lifecycle.mjs'

// Index immutable host events, never a compressed replacement. Keep raw file text
// in the host log so deletion or subsequent redaction also revokes replay.
const digest = text => createHash('sha256').update(text).digest('hex')
function body(session, event) {
  const message = session.deriveEventMessage ? session.deriveEventMessage(event) : event.data.message
  if (!message || message.isError || message.content?.length !== 1 || message.content[0].type !== 'text') return
  return message.content[0].text
}

export function evidenceIndex(session, task) {
  if (session?.id !== task.sessionId) return []
  const calls = new Map(), index = []
  for (const e of taskEvents(session, task)) {
    if (e.surfaceOp?.op === 'replace' || session.isOwnSeq?.(e.seq) === false) continue
    if (e.type === 'tool/call' && ['read','glob','grep'].includes(e.data.name)) calls.set(e.data.callId, e.data)
    if (e.type !== 'tool/result' || !Number.isSafeInteger(e.seq)) continue
    const call = calls.get(e.data.message?.toolCallId ?? e.data.message?.source?.callId)
    if (!call) continue
    const text = body(session, e)
    if (!text) continue
    let args
    try { args = JSON.parse(call.arguments) } catch { continue }
    const lines = call.name === 'read' ? [...text.matchAll(/^(\d+): /gm)] : []
    if (lines.some((m, i) => Number(m[1]) !== Number(lines[0][1]) + i)) lines.length = 0
    // DSH groups grep output by file. Only matched line numbers are proof,
    // never the gaps between them.
    const matches = []
    if (call.name === 'grep') {
      for (const block of text.split(/\r?\n\r?\n/)) {
        const [file, ...hits] = block.split(/\r?\n/)
        if (!file || file.length > 512 || !/^Line \d+: /.test(hits[0])) continue
        for (const hit of hits) {
          const line = /^Line (\d+): /.exec(hit)
          if (line && matches.length < 128) matches.push([file, Number(line[1])])
        }
      }
    }
    const path = args?.file_path ?? args?.path
    index.push({ id: 'ev-' + e.seq, tool: call.name, path: typeof path === 'string' ? path : undefined,
      from: lines.length ? Number(lines[0][1]) : undefined, to: lines.length ? Number(lines.at(-1)[1]) : undefined,
      ...(matches.length ? { matches } : {}), hash: digest(text), length: text.length })
  }
  return index
}

export function replayEvidence(session, task, index, id, offset = 0, line) {
  const entry = index.find(row => row.id === id)
  const seq = Number(id?.slice(3))
  if (!entry || session?.id !== task.sessionId || !Number.isSafeInteger(seq) || session.isOwnSeq?.(seq) === false)
    throw new Error('Unknown evidence')
  const event = taskEvents(session, task).find(e => e.seq === seq && e.type === 'tool/result')
  const text = event && body(session, event)
  if (!text || digest(text) !== entry.hash) throw new Error('Evidence unavailable or changed. Read the source again.')
  if (line != null) {
    if (entry.tool !== 'read' || !Number.isSafeInteger(line) || line < 1) throw new Error('Invalid line')
    offset = text.search(new RegExp('^' + line + ': ', 'm'))
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= text.length) throw new Error('Line or offset not captured')
  return { ...entry, text: text.slice(offset, offset + 4096), nextOffset: offset + 4096 < text.length ? offset + 4096 : null }
}

// Numeric citations can prove a range was actually returned. They cannot
// establish that the worker interpreted that range correctly.
export function citationIndex(index, statements) {
  const ranges = index.flatMap(e => e.tool === 'read' ? [e] : (e.matches ?? [])
    .map(([path, line]) => ({ path, id: e.id, from: line, to: line })))
  return statements.map((statement, criterion) => {
    const references = []
    for (const m of statement.matchAll(/(?<![\w./-])([\w./-]{1,512}\.[a-z\d]{1,16})(?::|#L)(\d+)(?:[-–]L?(\d+))?/gi)) {
      const [, path, start, end = start] = m
      const from = Number(start), to = Number(end)
      const rows = ranges.filter(e => (e.path === path || e.path?.endsWith('/' + path)) && e.from && e.to)
      const ids = []
      let cursor = from
      if (new Set(rows.map(e => e.path)).size === 1 && to >= from) {
        for (const row of rows.sort((a, b) => a.from - b.from)) {
          if (cursor > to) break
          if (row.from <= cursor && row.to >= cursor) { ids.push(row.id); cursor = row.to + 1 }
        }
      }
      references.push({ path, from, to, ids, captured: ids.length > 0 && cursor > to })
    }
    return { criterion, references }
  })
}
