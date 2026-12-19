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

// Join only continuations that this task actually retrieved. Neither a
// requested read limit nor an unvisited cached page is evidence.
const trailer = /\n\[pstack_work (\{"action":"page","pageId":"([0-9a-f-]{36})","offset":(\d+)\})(?:; capped, narrow query)?\]$/
function records(session, task, only) {
  const calls = new Map(), roots = new Map(), byPage = new Map()
  for (const e of taskEvents(session, task)) {
    if (e.surfaceOp?.op === 'replace' || session.isOwnSeq?.(e.seq) === false) continue
    if (e.type === 'tool/call') {
      const call = e.data
      if (['read','glob','grep','pstack_work'].includes(call.name)) calls.set(call.callId, call)
      continue
    }
    if (e.type !== 'tool/result' || !Number.isSafeInteger(e.seq)) continue
    const call = calls.get(e.data.message?.toolCallId ?? e.data.message?.source?.callId)
    if (!call) continue
    let args
    try { args = JSON.parse(call.arguments) } catch { continue }
    if (!args || (call.name === 'pstack_work' && args.action !== 'page')) continue
    const raw = body(session, e)
    if (!raw) continue
    if (call.name !== 'pstack_work') {
      const hint = raw.match(trailer)
      const row = { seq: e.seq, call, args, raw, chunks: new Map() }
      roots.set(e.seq, row)
      if (hint?.index === 4096 && +hint[3] === 4096) {
        row.pageId = hint[2]
        byPage.set(row.pageId, row)
        byPage.set('read-' + e.seq, row)
      }
      continue
    }
    const row = byPage.get(args.pageId)
    const offset = args.offset
    if (!row || !Number.isSafeInteger(offset) || offset < 4096 || offset % 4096 || offset >= 524288 ||
        (only && !only.has(e.seq))) continue
    let part
    try { part = JSON.parse(raw).text } catch { continue }
    if (typeof part !== 'string') continue
    const hint = part.match(trailer)
    if (hint && (hint[2] !== row.pageId || hint.index !== 4096 || +hint[3] !== offset + 4096)) continue
    if (!hint && !part.endsWith('\n[end]')) continue
    row.chunks.set(offset, { seq: e.seq, value: part.slice(0, hint ? hint.index : -6), last: !hint })
  }
  for (const row of roots.values()) {
    row.text = row.raw
    if (!row.pageId) continue
    row.text = row.raw.slice(0, 4096)
    row.partial = true
    row.pages = []
    for (let at = 4096; row.chunks.has(at); at += 4096) {
      const chunk = row.chunks.get(at)
      row.text += chunk.value
      row.pages.push(chunk.seq)
      if (chunk.last) { row.partial = false; break }
    }
    // Do not count a line cut in half at a page boundary.
    if (row.partial) row.text = row.text.slice(0, row.text.lastIndexOf('\n') + 1)
  }
  return roots
}

export function evidenceIndex(session, task) {
  if (session?.id !== task.sessionId) return []
  const index = []
  for (const { seq, call, args, text, pages } of records(session, task).values()) {
    if (!text) continue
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
    index.push({ id: 'ev-' + seq, tool: call.name, ...(typeof path === 'string' ? { path } : {}),
      ...(lines.length ? { from: Number(lines[0][1]), to: Number(lines.at(-1)[1]) } : {}),
      ...(pages ? { pages } : {}),
      ...(matches.length ? { matches } : {}), hash: digest(text), length: text.length })
  }
  return index
}

export function replayEvidence(session, task, index, id, offset = 0, line) {
  const entry = index.find(row => row.id === id)
  const seq = Number(id?.slice(3))
  if (!entry || session?.id !== task.sessionId || !Number.isSafeInteger(seq) || session.isOwnSeq?.(seq) === false)
    throw new Error('Unknown evidence')
  const event = !entry.pages && taskEvents(session, task).find(e => e.seq === seq && e.type === 'tool/result')
  const text = entry.pages ? records(session, task, new Set(entry.pages)).get(seq)?.text : event && body(session, event)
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
  const canonical = path => path?.replace(/^\.\//, '')
  return statements.map((statement, criterion) => {
    const references = []
    for (const m of statement.matchAll(/(?<![\w./-])([\w./-]{1,512}\.[a-z\d]{1,16})(?::|#L)(\d+)(?:[-–]L?(\d+))?/gi)) {
      const [, path, start, end = start] = m
      const from = Number(start), to = Number(end)
      const rows = ranges.filter(e => (canonical(e.path) === canonical(path) || e.path?.endsWith('/' + canonical(path))) && e.from && e.to)
      const ids = [], gaps = []
      let cursor = from
      if (new Set(rows.map(e => canonical(e.path))).size === 1 && to >= from) {
        for (const row of rows.sort((a, b) => a.from - b.from)) {
          if (cursor > to) break
          if (row.to < cursor || row.from > to) continue
          if (row.from > cursor) gaps.push([cursor, row.from - 1])
          ids.push(row.id)
          cursor = row.to + 1
        }
      }
      if (cursor <= to) gaps.push([cursor, to])
      references.push({ path, from, to, ids, captured: ids.length > 0 && !gaps.length, ...(gaps.length ? { gaps } : {}) })
    }
    return { criterion, references }
  })
}

// Parent notifications contain references only. Replay excerpts on explicit
// output requests, subject to the same ownership and content checks as review.
export function partialOutput(task, session, index = task.evidenceIndex) {
  const passed = task.checks?.filter(c => c.passed && c.terminal) ?? []
  if ((task.report && task.report.verdict !== 'BLOCKED') || !(index?.length || passed.length) || !(task.stopReason || task.error)) return
  const lines = [task.report?.evidence || task.stopReason || task.error, 'UNVERIFIED partial reads: ' + (index?.length ?? 0)]
  const inventory = passed.findLast(c => c.suite === 'inventory')
  if (inventory) lines.push('inventory ' + inventory.id + ' (recorded): ' + inventory.output)
  for (const c of passed.filter(c => c.suite !== 'inventory').slice(-4))
    lines.push([c.suite, c.id, 'passed', c.outputHash, session ? c.output?.slice(0, 320) : ''].join(' '))
  const failed = task.checks?.findLast(c => !c.passed)
  if (failed?.output) lines.push(failed.suite + ': ' + failed.output.slice(0, 240))
  for (const row of index ?? []) {
    lines.push([row.id, row.tool, row.path, row.length].join(' '))
    if (!session) continue
    try {
      const result = replayEvidence(session, task, index, row.id)
      lines.push(result.text.slice(0, 360))
    } catch { lines.push('[unavailable]') }
  }
  return lines.join('\n')
}

export function missingCitations(citations) {
  const gaps = new Map()
  for (const row of citations ?? []) for (const ref of row.references) {
    if (ref.captured) continue
    for (const [from, to] of ref.gaps ?? [[ref.from, ref.to]]) {
      const key = ref.path + ':' + from + '-' + to
      gaps.set(key, { path: ref.path, from, to })
    }
  }
  return [...gaps.values()]
}

export function readDirectory(index) {
  const paths = new Map()
  for (const row of index) {
    if (row.tool !== 'read' || !row.path || !row.from) continue
    if (!paths.has(row.path)) paths.set(row.path, [])
    paths.get(row.path).push(row)
  }
  return [...paths].map(([path, rows]) => {
    const ranges = []
    for (const row of rows.sort((a, b) => a.from - b.from)) {
      const last = ranges.at(-1)
      if (last && row.from <= last[1] + 1) last[1] = Math.max(last[1], row.to)
      else ranges.push([row.from, row.to])
    }
    return { path, ranges }
  })
}
