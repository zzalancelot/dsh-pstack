// Test-only DSH plugin. One CLI, one coordinator and one private DSH_HOME per case.
// The driver supplies the first prompt on stdin. Further turns use request-N.json.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export const name = 'pstack-observe-completion'
export const inject = ['subagents', 'sessionController']

export function ready(tree, answered) {
  if (!tree) return true
  if (tree.tasks.some(t => ['starting','running','waiting','cancelling','queued'].includes(t.status))) return false
  // A follow-up goal can depend entirely on a paused owner in another
  // goal. No additional completion notification will arrive until input.
  // Resolve only known chains. Cycles and unknown blockers aren't proof.
  const stalled = new Set(tree.tasks.filter(t => t.status === 'parked' && t.paused).map(t => t.id))
  for (let size = -1; size !== stalled.size;) {
    size = stalled.size
    for (const t of tree.tasks) {
      if (t.status === 'parked' && t.blockers?.length && t.blockers.every(id => stalled.has(id))) stalled.add(t.id)
    }
  }
  return tree.goals.every(g => {
    if (g.status === 'cancelled') return true
    const current = tree.tasks.filter(t => t.goalId === g.id && t.revision === g.revision && !t.retriedBy && !t.expanded)
    const pending = current.filter(t => t.status === 'parked')
    if (!pending.length) return !!g.notified && answered.has(g.notified)
    if (pending.some(t => t.approvalId)) return true
    if (!pending.every(t => t.paused || t.blockers?.length)) return false
    if (!pending.some(t => t.checkpoint)) return pending.every(t => stalled.has(t.id))
    const key = [tree.coordinatorSessionId, g.id, g.revision, 'stage',
      current.map(t => [t.id, t.status, t.timeline?.length ?? 0].join('-')).join(',')].join('/')
    return g.stageNotified === key && answered.has(key)
  })
}

export function apply(ctx) {
  const agents = ctx.get('subagents')
  const controller = ctx.get('sessionController')
  const original = agents.waitForTreeWork
  const home = process.env.DSH_HOME
  const answered = new Set()
  let root, busy = false, running = false, rpc, text = '', reason, answers = [], tokens = 0
  ctx.on('session/event', (session, { type, data }) => {
    if (type === 'assistant/message') tokens += data.usage?.totalTokens ?? 0
    if (!root && type === 'user/message' && !session.header?.parentSession) {
      root = session.id
      // Restored sessions can already have acknowledged terminal notifications.
      // Count only committed user RPCs followed by a completed turn.
      let prior
      for (const e of session.snapshotEvents?.() ?? []) {
        if (e.type === 'user/message' && e.data.source?.kind === 'user') prior = e.data.source.rpcId
        if (e.type === 'turn/end') {
          if (prior && e.data.reason?.kind === 'completed') answered.add(prior)
          prior = undefined
        }
      }
    }
    if (!root || session.id !== root) return
    if (type === 'user/message' && data.source?.kind === 'user') {
      running = true
      rpc = data.source?.rpcId
      text = ''
    }
    if (type === 'assistant/message') {
      const parts = data.message?.content ?? []
      text = parts.some(p => p.type === 'tool-call') ? '' : parts.filter(p => p.type === 'text').map(p => p.text).join('')
    }
    if (type === 'turn/end') {
      if (rpc && data.reason?.kind === 'completed') answered.add(rpc)
      rpc = undefined
      if (text.trim()) answers.push(text)
      text = ''
      reason = data.reason?.kind ?? 'unknown'
      running = false
    }
  })
  agents.waitForTreeWork = async function(agent, ...rest) {
    const joined = await original.call(this, agent, ...rest)
    if (joined || busy || agent.session.id !== root) return joined
    busy = true
    const file = join(process.cwd(), '.pstack', 'workspace-tasks', root + '.json')
    const read = path => JSON.parse(readFileSync(path, 'utf8'))
    for (let turn = 1; ; turn++) {
      for (;;) {
        const tree = existsSync(file) ? read(file) : undefined
        if (!running && reason && reason !== 'completed') break
        if (!running && reason && ready(tree, answered)) {
          const state = await controller.state({ sessionId: root }, new AbortController().signal)
          if (!state.running && !state.queue?.length && !state.pendingInput?.length) break
        }
        await delay(200)
      }
      const response = join(home, 'response-' + turn + '.json')
      writeFileSync(response + '.tmp', JSON.stringify({ session: root, reason, answer: answers.join('\n'), tokens }))
      renameSync(response + '.tmp', response)
      const request = join(home, 'request-' + (turn + 1) + '.json')
      while (!existsSync(request)) await delay(100)
      const { done, prompt } = read(request)
      if (done) return false
      if (!prompt?.trim()) throw Error('Missing follow-up')
      reason = undefined
      answers = []
      const result = await controller.prompt({ sessionId: root, requestId: randomUUID(), mode: 'queue',
        content: [{ type: 'text', text: prompt }] }, new AbortController().signal)
      if (!result.accepted) throw Error('Follow-up rejected')
    }
  }
  ctx.effect(() => () => { agents.waitForTreeWork = original })
}
