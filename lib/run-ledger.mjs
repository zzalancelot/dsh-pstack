import { realpathSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile, readFile, rename, readdir, stat, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { applyUsageEvent, createUsageAccumulator, usageOfEvent, totalsOfBuckets } from './session-usage.mjs'

const defaultRoot = () => process.env.PSTACK_RUNS_ROOT ||
  join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'pstack', 'runs')

export function runDirectory(cwd, root = defaultRoot()) {
  let workspace = resolve(cwd)
  try { workspace = realpathSync.native(workspace) } catch { /* unavailable workspace */ }
  return join(root, createHash('sha256').update(workspace).digest('hex'))
}

export async function atomicRun(dir, run) {
  if (!/^[\w-]+$/.test(run.taskId)) throw Error('Invalid run id')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, run.taskId + '.json')
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(run) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temp, file)
  } finally { await unlink(temp).catch(() => {}) }
  return file
}

async function prune(dir, keep, latest) {
  const files = (await readdir(dir)).filter(name => name !== latest + '.json' && /^[\w-]+\.json$/.test(name))
  if (files.length < keep) return
  const entries = await Promise.all(files.map(async name => {
    const file = join(dir, name)
    return { file, time: (await stat(file)).mtimeMs }
  }))
  for (const { file } of entries.sort((a,b) => b.time - a.time).slice(keep - 1)) await unlink(file)
}

const id = value => typeof value === 'string' && /^[\w@.:/-]{1,160}$/.test(value) ? value : 'unknown'
const number = value => Number.isSafeInteger(value) ? value : null
const effort = source => id(source?.reasoningEffort ?? source?.reasoning_effort ?? source?.reasoning?.effort ?? source?.effort)

export function sumTokens(calls) {
  const samples = calls.filter(call => call.tokens)
  if (!samples.length) return null
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  for (const sample of samples) for (const key of Object.keys(total)) total[key] += sample.tokens[key]
  return total
}

// Only row is serializable. Call IDs, route hints and fold state stay in memory.
function observe(state, event) {
  const { row, fold, pending } = state
  const { type, data = {}, seq } = event
  if (number(seq) !== null) {
    if (seq <= state.seq) return
    if (state.seq >= 0 && seq > state.seq + 1) state.issues.add('sequence-gap')
    state.seq = seq
  } else state.issues.add('missing-sequence')
  const source = data.message?.source ?? data.source
  const turn = number(data.turn), step = number(data.step)
  const before = fold.last
  applyUsageEvent(fold, event)
  if (type === 'request/header' || type === 'request/context' || type === 'model/selection') {
    state.effort = effort(data.header?.config ?? data)
  } else if (type === 'assistant/message' || type === 'assistant/attempt') {
    const sample = usageOfEvent(event)
    const tokens = sample && { input: sample.uncachedInputTokens, output: sample.outputTokens,
      cacheRead: sample.cacheReadTokens, cacheWrite: sample.cacheWriteTokens, total: totalsOfBuckets(sample).totalTokens }
    const actual = source?.provider && source?.model
    const route = actual ? source : fold.route
    const call = { turn, step, identity: actual ? 'reported' : 'hint', provider: id(route?.provider), model: id(route?.model),
      effort: effort(source) === 'unknown' ? state.effort : effort(source), tokens, kind: type.split('/')[1] }
    // A missing sample must never overwrite the last billed sample. Keep a
    // pointer to that row even if another step has emitted no usage.
    const replace = tokens && before && before.turn === data.turn && before.step === data.step
    const previous = row.calls.at(-1)
    if (replace) Object.assign(state.billed, call)
    else if (previous && previous.turn === turn && previous.step === step && !state.retry) {
      if (!previous.tokens) Object.assign(previous, call)
      else if (tokens) row.calls.push(call)
    } else row.calls.push(call)
    if (tokens && !replace) state.billed = row.calls.at(-1)
    state.retry = false
  } else if (type === 'llm/retry-started') {
    row.retries.push({ turn, step })
    state.retry = true
  } else if (type === 'tool/call') {
    const tool = { name: id(data.name), turn, step, outcome: 'unknown' }
    row.tools.push(tool)
    if (data.callId) pending.set(data.callId, tool)
    if (['skill', 'load_skill', 'skill_load'].includes(data.name)) {
      let args = data.arguments
      if (typeof args === 'string') {
        try { args = JSON.parse(args) } catch { args = null }
      }
      row.skills.push({ kind: 'load', name: id(args?.name ?? args?.skillId ?? args?.skill) })
    }
  } else if (type === 'tool/result') {
    // The host republishes pruned results. Advance the sequence cursor
    // without consuming another tool call or reporting an unmatched result.
    if (event.surfaceOp?.op === 'replace') return
    const key = source?.callId ?? data.callId
    const tool = pending.get(key)
    if (!tool) state.issues.add('unmatched-result')
    else tool.outcome = data.isError || data.message?.isError ||
      data.message?.content?.some(part => part.type === 'tool-result' && part.isError) ? 'failed' : 'ok'
    pending.delete(key)
  } else if (type === 'subagent/catalog' && data.childId) {
    state.run.catalog.add(id(data.childId))
  } else if (type === 'user/message' && source?.kind === 'skill-invocation') {
    row.skills.push({ kind: 'invoke', name: id(source.name) })
  } else if (type === 'skill/load' || type === 'skill/loaded') {
    row.skills.push({ kind: 'load', name: id(data.name ?? data.skillId) })
  } else if (type === 'turn/start') row.status = 'running'
  else if (type === 'turn/end') {
    row.status = id(data.reason?.kind)
    row.ends.push(row.status)
  }
}

function snapshot(run) {
  const issues = new Set(run.issues)
  for (const child of run.catalog) {
    if (!run.sessions.some(row => row.id === child)) issues.add('missing-child')
  }
  for (const row of run.sessions) {
    if (!row.calls.length || row.calls.some(call => !call.tokens)) issues.add('missing-usage')
    if (row.calls.some(call => call.identity === 'hint' || call.model === 'unknown' || call.provider === 'unknown')) issues.add('unconfirmed-route')
    if (row.tools.some(tool => tool.outcome === 'unknown')) issues.add('missing-result')
    if (['running', 'unknown'].includes(row.status)) issues.add('unfinished-session')
  }
  if (run.workers.some(task => ['queued','starting','running','waiting','parked','cancelling'].includes(task.status))) issues.add('unfinished-worker')
  const tokens = sumTokens(run.sessions.flatMap(row => row.calls))
  return { version: 1, taskId: run.taskId, rootSession: run.rootSession, started: run.started,
    updated: Date.now(), catalog: [...run.catalog], complete: !issues.size, issues: [...issues], tokens, workers: run.workers, sessions: run.sessions }
}

async function* ledgerFiles(root, onError) {
  const workspaces = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  for (const workspace of workspaces) {
    if (!workspace.isDirectory() || !/^[a-f0-9]{64}$/.test(workspace.name)) continue
    const dir = join(root, workspace.name)
    const files = await readdir(dir, { withFileTypes: true }).catch(() => { onError(); return [] })
    for (const file of files) {
      if (!file.isFile() || !/^[\w-]+\.json$/.test(file.name)) continue
      yield { path: join(dir, file.name), taskId: file.name.slice(0, -5), workspace: workspace.name }
    }
  }
}

async function clearStoredRuns(root) {
  let removed = 0, failed = 0
  for await (const { path, taskId } of ledgerFiles(root, () => failed++)) {
    try {
      const record = JSON.parse(await readFile(path, 'utf8'))
      if (record.version !== 1 || record.taskId !== taskId || !Array.isArray(record.sessions)) continue
      await unlink(path)
      removed++
    } catch (error) { if (error.code !== 'ENOENT') failed++ }
  }
  return { removed, failed }
}

export function createRunLedger({ root = process.env.PSTACK_RUNS_ROOT, keep = Number(process.env.PSTACK_RUNS_KEEP) } = {}) {
  const active = !process.env.NODE_TEST_CONTEXT || !!root
  root ||= defaultRoot()
  const runs = new Map(), live = new Map(), dirty = new Set()
  const limit = Number.isSafeInteger(keep) && keep > 0 ? keep : 30
  let flushing
  async function drain() {
    while (dirty.size) {
      const [run] = dirty
      dirty.delete(run)
      // Queue deletion behind any in-flight rename and ahead of new runs.
      if (run.clear) {
        try { run.resolve(await clearStoredRuns(root)) } catch (error) { run.reject(error) }
        continue
      }
      try {
        await atomicRun(run.dir, snapshot(run))
        await prune(run.dir, limit, run.taskId)
      } catch { run.issues.add('storage-error') }
    }
  }
  function save(run) {
    if (run.cleared) return
    dirty.add(run)
    flushing ??= new Promise(resolve => setImmediate(resolve)).then(drain).finally(() => {
      flushing = null
      if (dirty.size) save(dirty.values().next().value)
    })
  }
  function attach(run, sessionId, parent, role, session) {
    const row = { id: id(sessionId), parentSession: parent ? id(parent) : null, role,
      preset: id(session?.header?.agentPreset), taskId: run.taskId, status: 'running',
      calls: [], tools: [], skills: [], retries: [], ends: [], verification: [], closeout: [] }
    const state = { run, row, issues: run.issues, fold: createUsageAccumulator(), pending: new Map(),
      seq: -1, effort: 'unknown' }
    run.sessions.push(row)
    live.set(sessionId, state)
    save(run)
    return state
  }
  function start(session, cwd, taskId, sources) {
    const current = live.get(session.id)
    if (current?.row.role === 'worker') {
      current.row.runtimeTaskId = id(taskId)
      save(current.run)
      return
    }
    if (current?.row.status === 'running') {
      current.row.status = 'superseded'
      current.run.issues.add('superseded')
      save(current.run)
    }
    const run = { taskId, rootSession: id(session.id), started: Date.now(), dir: runDirectory(cwd, root),
      sessions: [], workers: [], catalog: new Set(), issues: new Set() }
    runs.set(taskId, run)
    const state = attach(run, session.id, null, 'root', session)
    for (const source of sources) if (source?.kind === 'skill-invocation') {
      state.row.skills.push({ kind: 'invoke', name: id(source.name) })
    }
    const events = session.snapshotEvents?.()
    if (!events) run.issues.add('missing-log')
    else {
      state.seq = number(events.at(-1)?.seq) ?? -1
      const hint = events.findLast(e => ['request/header','request/context','model/selection'].includes(e.type))
      if (hint) {
        applyUsageEvent(state.fold, hint)
        state.effort = effort(hint.data?.header?.config ?? hint.data)
      }
    }
    // A small retention limit must not disconnect another active coordinator.
    const history = [...runs.values()].filter(item => item.dir === run.dir)
    for (const old of history.slice(0, -limit)) {
      if (old.sessions.some(row => row.status === 'running') && !old.issues.has('disposed')) continue
      if (old.workers.some(worker => !['completed', 'cancelled', 'failed'].includes(worker.status))) continue
      runs.delete(old.taskId)
      for (const [key, value] of live) if (value.run === old) live.delete(key)
    }
  }
  function child(info, sessions) {
    const parent = live.get(info.parentSessionId)
    if (!parent || (parent.row.role === 'root' && parent.row.status !== 'running' && !parent.run.catalog.has(id(info.id)))) return
    const session = sessions.get(info.id)
    const prior = live.get(info.id)
    if (prior?.row.runId && prior.row.runId === info.runId) return
    const state = prior?.run === parent.run && !prior.row.runId ? prior :
      attach(parent.run, info.id, info.parentSessionId, 'subagent', session)
    state.seq = prior?.seq ?? -1
    state.row.runId = id(info.runId)
    save(parent.run)
    state.row.preset = id(session?.header?.agentPreset)
    state.row.batchId = parent.row.batchId
    state.row.taskId = parent.row.taskId
    const events = session?.snapshotEvents?.()
    if (!events) state.issues.add('missing-log')
    for (const event of events ?? []) {
      if (session.isOwnSeq?.(event.seq) === false || event.seq < session.inheritedEventCount) {
        // Inherited assistant messages can also seed the route, never the usage.
        state.fold.inherited = Infinity
        applyUsageEvent(state.fold, event)
        state.fold.inherited = 0
      } else observe(state, event)
    }
  }
  function end(info) {
    const state = live.get(info.id)
    if (state && state.row.runId === info.runId && info.stopReason) {
      state.row.status = id(info.stopReason)
      save(state.run)
    }
  }
  function workers(tasks) {
    for (const task of tasks) {
      const run = runs.get(task.coordinatorTaskId)
      if (!run) continue
      let worker = run.workers.find(item => item.taskId === task.id)
      if (!worker) {
        worker = { taskId: id(task.id), batchId: id(task.batchId), retryOf: task.retryOf && id(task.retryOf) }
        run.workers.push(worker)
      }
      const checks = task.checks ?? []
      const metrics = { checks: checks.length, passed: checks.filter(c => c.passed).length,
        checkMs: checks.reduce((ms, c) => ms + (c.durationMs ?? 0), 0),
        retries: Number(!!task.retryOf), blocked: Number(task.verdict === 'BLOCKED') }
      if (worker.status === task.status && worker.sessionId === task.sessionId &&
          JSON.stringify(worker.metrics) === JSON.stringify(metrics)) continue
      worker.metrics = metrics
      worker.status = id(task.status)
      if (task.sessionId && !worker.sessionId) {
        worker.sessionId = id(task.sessionId)
        const state = attach(run, task.sessionId, run.rootSession, 'worker')
        Object.assign(state.row, { taskId: worker.taskId, batchId: worker.batchId })
      }
      save(run)
    }
  }
  function event(session, event) {
    let state = live.get(session.id)
    if (!state && session.header?.origin === 'subagent') {
      const parent = live.get(session.header.parentSession)
      if (parent?.run.catalog.has(id(session.id))) {
        state = attach(parent.run, session.id, parent.row.id, 'subagent', session)
        state.row.batchId = parent.row.batchId
        state.row.taskId = parent.row.taskId
      }
    }
    if (!state || session.isOwnSeq?.(event.seq) === false || event.seq < session.inheritedEventCount) return
    if (state.row.role === 'root' && state.row.status !== 'running') return
    state.row.preset = id(session.header?.agentPreset)
    observe(state, event)
    if (['assistant/message', 'assistant/attempt', 'turn/end', 'tool/call', 'tool/result', 'llm/retry-started',
      'skill/load', 'skill/loaded', 'user/message', 'subagent/catalog'].includes(event.type)) save(state.run)
  }
  function outcome(session, kind, value) {
    const state = live.get(session.id)
    if (!state) return
    state.row[kind].push(id(value?.verdict))
    save(state.run)
  }
  function dispose(session) {
    const state = live.get(session.id)
    if (state?.row.status === 'running') {
      state.issues.add('disposed')
      save(state.run)
    }
    live.delete(session.id)
  }
  const safe = fn => (...args) => {
    if (active) {
      try { fn(...args) } catch {
        const state = live.get(args[0]?.id)
        if (state) { state.issues.add('invalid-event'); save(state.run) }
      }
    }
  }
  return { start: safe(start), child: safe(child), end: safe(end), event: safe(event), workers: safe(workers),
    outcome: safe(outcome), dispose: safe(dispose),
    usage(taskId) {
      const run = runs.get(taskId)
      if (!run) return
      const buckets = {}
      for (const row of run.sessions) {
        const key = row.role === 'root' ? 'intake' : row.taskId
        const tokens = sumTokens(row.calls)
        if (tokens) buckets[key] = (buckets[key] ?? 0) + tokens.total
      }
      return { buckets, total: sumTokens(run.sessions.flatMap(row => row.calls))?.total,
        incomplete: run.sessions.some(row => !row.calls.length || row.calls.some(c => !c.tokens)) || !!run.issues.size }
    },
    clear() {
      if (!active) throw Error('Ledger unavailable')
      // Keep live usage available to the task center, but never persist these
      // runs again, even when a worker finishes after the user cleared them.
      for (const run of runs.values()) run.cleared = true
      for (const row of live.values()) row.run.cleared = true
      return new Promise((resolve, reject) => save({ clear: true, resolve, reject }))
    },
    async flush() { while (flushing) await flushing },
    async shutdown() {
      for (const key of live.keys()) dispose({ id: key })
      let timer
      try { await Promise.race([this.flush(), new Promise(resolve => { timer = setTimeout(resolve, 500) })]) }
      finally { clearTimeout(timer) }
    } }
}

// Global browser view. Only walk managed workspace directories, never a
// client-supplied path. Apply child deduplication after all stores are read.
export async function readRunLedger(root = defaultRoot()) {
  const runs = []
  let unreadable = 0
  for await (const { path, taskId, workspace } of ledgerFiles(root, () => unreadable++)) {
    try {
      const run = JSON.parse(await readFile(path, 'utf8'))
      if (run.version !== 1 || run.taskId !== taskId || !run.sessions?.length ||
          !Number.isFinite(new Date(run.started).getTime()) || typeof run.complete !== 'boolean') throw Error('Invalid run')
      const models = new Map()
      const sessions = run.sessions.map(row => {
        for (const call of row.calls) {
          const key = id(call.provider) + '/' + id(call.model) + (call.identity === 'hint' ? ' (推测)' : '')
          if (!models.has(key)) models.set(key, [])
          models.get(key).push(call)
        }
        return { id: id(row.id), role: id(row.role), preset: id(row.preset), status: id(row.status),
          task: id(row.taskId), calls: row.calls.length, retries: row.retries.length,
          tools: row.tools.map(tool => ({ name: id(tool.name), outcome: id(tool.outcome) })),
          skills: [...new Set(row.skills.map(skill => id(skill.name)))],
          verification: row.verification.map(id), closeout: row.closeout.map(id), tokens: sumTokens(row.calls)?.total ?? null }
      })
      const tokens = sumTokens(run.sessions.flatMap(row => row.calls))
      if (tokens && Object.values(tokens).some(n => !Number.isSafeInteger(n) || n < 0)) throw Error('Invalid usage')
      runs.push({ key: workspace + '/' + taskId, taskId, started: run.started, rootSession: id(run.rootSession),
        complete: run.complete, issues: run.issues.map(id), tokens, sessions,
        efficiency: (run.workers ?? []).flatMap(worker => worker.metrics ? [Object.fromEntries(
          ['checks','passed','checkMs','retries','blocked'].map(key => {
            const n = worker.metrics[key]
            return [key, Number.isSafeInteger(n) && n >= 0 ? n : 0]
          }))] : []),
        models: [...models].map(([name, calls]) => ({ name, calls: calls.length, tokens: sumTokens(calls)?.total ?? null }))
          .sort((a, b) => b.tokens - a.tokens) })
    } catch { unreadable++ }
  }
  // Historical Full workers may also have a standalone ledger file. The
  // coordinator already accounts for those sessions, including nested agents.
  const children = new Set()
  for (const run of runs) {
    for (const row of run.sessions) {
      if (row.role !== 'root' && row.id !== run.rootSession && row.id !== 'unknown') children.add(row.id)
    }
  }
  return { runs: runs.filter(run => !children.has(run.rootSession)).sort((a, b) => b.started - a.started || a.key.localeCompare(b.key)), unreadable }
}
