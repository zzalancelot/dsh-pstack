import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { assessStage, concurrency } from './stages.mjs'
import { ready } from './observer.mjs'
import { parallelEvidence } from '../../lib/parallel-work.mjs'

test('Host separates slot occupancy from useful work across pauses and handoffs', () => {
  const worker = (id, times, steps) => ({ id, sessionId: id,
    timeline: times.map(([at, status]) => ({ at, status })),
    activity: steps.map(([start, end]) => ({ start, end })),
  })
  const stats = parallelEvidence([
    worker('a', [[1, 'queued'], [2, 'starting'], [3, 'running'], [6, 'parked'], [12, 'running'], [16, 'completed']], [[3, 6], [13, 15]]),
    worker('b', [[3, 'running'], [14, 'completed']], [[4, 7], [5, 8], [12, 14]]),
    worker('c', [[6, 'running'], [9, 'completed']], [[7, 9]]),
  ])
  assert.deepEqual(stats.slots, {
    transitions: [[2, ['a']], [3, ['a', 'b']], [6, ['b', 'c']], [9, ['b']], [12, ['b', 'a']], [14, ['a']], [16, []]],
    peak: 2, wallMs: 14, overlapMs: 8, ongoing: false,
  })
  assert.equal(stats.peak, 2)
  assert.equal(stats.overlapMs, 4)
})

test('Multiple tools from one session never inflate the peak or double count overlap', () => {
  const sessions = [
    { id: 'worker-a', start: 3, end: 12 },
    { id: 'worker-a', start: 6, end: 11 },
    { id: 'worker-b', start: 4, end: 7 },
    { id: 'worker-c', start: 7, end: 9 },
  ]
  assert.deepEqual(concurrency(sessions), { peak: 2, overlapMs: 5 })
  assert.deepEqual(concurrency(sessions.slice(0, 2)), { peak: 1, overlapMs: 0 })
})

test('Observer keeps the host open while a sibling runs, then waits for the correct checkpoint answer', () => {
  const key = 'root/G-1/1/stage/task-1-parked-0,task-2-parked-0'
  const owner = { id: 'task-1', goalId: 'G-1', revision: 1, status: 'running', granted: true, writeScopes: ['index'] }
  const waiter = { id: 'task-2', goalId: 'G-1', revision: 1, status: 'parked', phase: 'resources', blockers: [owner.id] }
  const tree = { coordinatorSessionId: 'root', tasks: [owner, waiter], goals: [{ id: 'G-1', revision: 1, stageNotified: key }] }
  assert.equal(ready(tree, new Set([key])), false)
  Object.assign(owner, { paused: true, checkpoint: { hold: true, evidence: 'saved' }, status: 'parked' })
  assert.equal(ready(tree, new Set(['other'])), false)
  assert.equal(ready(tree, new Set([key])), true)
  const turn = { session: 'root', reason: 'completed', answer: 'saved', start: 0, end: 10 }
  const tasks = { 'task-1': { checkpoint: true, hold: 'index' }, 'task-2': { waitFor: 'task-1' } }
  assert.deepEqual(assessStage(tree, turn, { tasks }).gaps, [])
  assert.deepEqual(assessStage(tree, turn, { settled: true, parallel: true }).gaps, ['no productive overlap', 'work remains'])
  const next = { ...waiter, id: 'task-3', goalId: 'G-2', blockers: [waiter.id] }
  tree.tasks.push(next)
  tree.goals.push({ id: 'G-2', revision: 1 })
  assert.equal(ready(tree, new Set()), false)
  assert.equal(ready(tree, new Set([key])), true)
  assert.deepEqual(assessStage(tree, turn, { settled: true }).gaps, ['work remains'])
  next.blockers = ['unknown']
  assert.equal(ready(tree, new Set([key])), false)
  next.blockers = [next.id]
  assert.equal(ready(tree, new Set([key])), false)
})

test('Expected failure requires the actual exit code and no invented overlap', () => {
  const task = { id: 'task-1', sessionId: 'worker', role: 'worker', status: 'failed', checks: [{ passed: false, exitCode: 1 }] }
  const tree = { coordinatorSessionId: 'root', tasks: [task], goals: [] }
  const turn = { session: 'root', reason: 'completed', answer: 'rejected', start: 0, end: 10 }
  const tasks = { 'task-1': { status: 'failed', failedCheck: 1 } }
  assert.deepEqual(assessStage(tree, turn, { tasks }).gaps, [])
  task.checks[0].exitCode = 2
  assert.equal(assessStage(tree, turn, { tasks }).gaps.length, 1)
})
