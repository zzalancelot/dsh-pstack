// Evidence gates are independent of the question bank. A successful gate
// still requires a review of the answer and the actual artifacts.
const terminal = new Set(['completed', 'failed', 'cancelled'])
const ended = task => terminal.has(task.status)
const held = task => task.granted && !ended(task) ? task.writeScopes : []

export function activity(tree, start, end) {
  return tree.tasks.flatMap(t => {
    if (t.role !== 'worker' || !t.sessionId || t.status === 'cancelled') return []
    return (t.activity ?? []).filter(a => start <= a.start && a.start < a.end && a.end <= end)
      .map(a => ({ id: t.sessionId, task: t.id, ...a }))
  })
}

// Sweep by distinct session, coalescing simultaneous edges. A session
// running several tools at once never counts as two workers.
export function concurrency(spans) {
  const edges = new Map()
  for (const { id, start, end } of spans) {
    if (!id || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
    for (const [time, delta] of [[start, 1], [end, -1]]) {
      const changes = edges.get(time) ?? []
      changes.push([id, delta])
      edges.set(time, changes)
    }
  }
  let peak = 0, overlapMs = 0, previous = 0
  const running = new Map()
  for (const at of [...edges.keys()].sort((a, b) => a - b)) {
    if (running.size > 1) overlapMs += at - previous
    for (const [id, delta] of edges.get(at)) {
      const count = (running.get(id) ?? 0) + delta
      if (count) running.set(id, count)
      else running.delete(id)
    }
    peak = Math.max(peak, running.size)
    previous = at
  }
  return { peak, overlapMs }
}

// Slots are occupancy, not productive activity. Parked holders own files
// but consume no execution slot. Pending jobs count as neither.
export function slots(tree, end) {
  return tree.tasks.flatMap(task => (task.timeline ?? []).flatMap((event, i, events) =>
    ['starting','running','waiting','cancelling'].includes(event.status)
      ? [{ id: task.id, start: event.at, end: events[i + 1]?.at ?? end }] : []))
}

export function assessStage(tree, turn, policy) {
  const gaps = []
  const active = activity(tree, turn.start, turn.end)
  const work = concurrency(active)
  const occupancy = concurrency(slots(tree, turn.end))
  if (turn.reason !== 'completed' || !turn.answer?.trim()) gaps.push('missing completed answer')
  if (tree.coordinatorSessionId !== turn.session) gaps.push('wrong coordinator')
  if (policy.parallel && !work.overlapMs) gaps.push('no productive overlap')
  if (policy.peak && occupancy.peak !== policy.peak) gaps.push('unexpected slot peak')
  const byId = id => tree.tasks.find(t => t.id === id)
  if (policy.pair && !concurrency(active.filter(a => policy.pair.includes(a.task))).overlapMs)
    gaps.push('requested pair did not overlap')
  if (policy.settled && tree.tasks.some(t => !ended(t) || held(t).length || t.resourceLease)) gaps.push('work remains')
  for (const [id, expected] of Object.entries(policy.tasks ?? {})) {
    const t = byId(id)
    if (!t) { gaps.push(id + ' missing'); continue }
    if (expected.status && t.status !== expected.status) gaps.push(id + ' expected ' + expected.status)
    if (expected.checkpoint && !(t.paused && t.status === 'parked' && t.checkpoint?.evidence))
      gaps.push(id + ' missing checkpoint')
    if (expected.hold && !held(t).includes(expected.hold)) gaps.push(id + ' missing grant')
    if (expected.waitFor && !(t.status === 'parked' && !t.granted && t.phase === 'resources' &&
        t.blockers?.includes(expected.waitFor) && held(byId(expected.waitFor) ?? {}).length))
      gaps.push(id + ' missing file contention')
    if (expected.released && (held(t).length || t.resourceLease)) gaps.push(id + ' still owns resources')
    if (expected.queued && !t.timeline?.some(e => e.status === 'queued')) gaps.push(id + ' no queue evidence')
    if (expected.failedCheck && !t.checks?.some(c => !c.passed && c.exitCode === expected.failedCheck))
      gaps.push(id + ' required nonzero exit missing')
  }
  for (const id of policy.verified ?? []) {
    if (!tree.goals.some(g => g.id === id && g.status === 'verified')) gaps.push(id + ' not verified')
  }
  return { active, work, occupancy, gaps }
}
