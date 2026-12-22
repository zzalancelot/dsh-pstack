import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { assessStage, concurrency } from './stages.mjs'
import { ready } from './observer.mjs'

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
