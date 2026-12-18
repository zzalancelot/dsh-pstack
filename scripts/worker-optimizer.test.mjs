import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { createWorkerOptimizer, purgeRequested } from '../lib/worker-optimizer.mjs'
import { registerConfigRoute } from '../lib/settings-route.mjs'

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'pstack-optimization-test-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const abort = new AbortController()
  t.after(() => abort.abort())
  const hooks = {}, requests = [], mounts = []
  const services = {
    systemPrompt: { assemble: async () => ({ sections: [
      { name: 'dsh-purge', text: 'private sample delegation' },
      { name: 'confidential', text: 'private data' },
    ] }) },
    webServer: { register(mount) { mounts.push(mount); return () => {} } },
    subagentModelSelection: { allowedRoutes: () => [{ provider: 'test', model: 'strong' }] },
    llm: { resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'high' }] } }),
      async *stream(request) {
        requests.push(request)
        yield { type: 'text-delta', text: JSON.stringify({ omit: ['computer-use:dsh-cua', 'tool:schedule'] }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } },
  }
  const settings = { pools: { strong: 'test/forbidden,test/strong@high' } }
  const ctx = { get: key => services[key], on: (key, fn) => { hooks[key] = fn },
    fiber: { entry: { options: { config: settings } } }, effect() {} }
  const make = () => createWorkerOptimizer(ctx, abort.signal, home)
  return { make, home, hooks, requests, services, settings, ctx, mounts, abort }
}

test('one authenticated click optimizes with one authorized strong route and persists validated sections', async t => {
  const f = await fixture(t), opt = f.make()
  registerConfigRoute(f.ctx, f.settings, null, null, { optimizeWorkers: opt.optimize })
  const post = async headers => {
    let status, value
    await f.mounts[0].handler({ method: 'POST', url: '/api/dsh-pstack/optimize-workers', headers },
      { writeHead(code) { status = code }, end(raw) { value = JSON.parse(raw) } })
    return { status, value }
  }
  const headers = { 'x-pstack-action': 'optimize-workers' }
  assert.equal((await post({})).status, 403)
  assert.equal((await post({ ...headers, 'sec-fetch-site': 'cross-site' })).status, 403)
  const [a, b] = await Promise.all([post(headers), post(headers)])
  assert.equal(a.status, 200)
  assert.deepEqual(a, b)
  assert.equal(a.value.route, 'test/strong')
  assert.equal(f.requests.length, 1)
  assert.equal(f.requests[0].reasoningEffort, 'high')
  assert.equal(f.requests[0].tools, undefined)
  const input = f.requests[0].messages[0].content[0].text
  assert.match(input, /"chars":25,"topics":\["delegation"\]/)
  assert.doesNotMatch(input, /private|confidential/)
  const saved = opt.profile()
  assert.ok(saved.omit.includes('dsh-purge'))
  f.services.llm.stream = async function *() {
    yield { type: 'text-delta', text: '{"omit":["host:security"]}' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  assert.equal((await post(headers)).status, 502)
  await assert.rejects(opt.optimize({ pools: { strong: 'test/forbidden' } }), /强池/)
  assert.deepEqual(f.make().profile(), saved)
})

test('strong CLI runs from an isolated directory and never receives a workspace task', async t => {
  const f = await fixture(t), opt = f.make()
  const binary = join(f.home, 'codex')
  await writeFile(binary, `#!/bin/sh
test "$PWD" != "${process.cwd()}" || exit 4
while [ "$1" != "--output-last-message" ]; do shift; done
grep -q pstack || exit 2
echo '{"omit":["tool:schedule"]}' > "$2"`, { mode: 0o700 })
  const result = await opt.optimize({ pools: { strong: 'cli:codex' }, cliPaths: { codex: binary } })
  assert.equal(result.route, 'cli:codex')
  assert.equal(f.requests.length, 0)
})

test('startup filters only the assigned worker, restores tools and queues exactly one continuation', async t => {
  const f = await fixture(t), opt = f.make()
  await opt.optimize(f.settings)
  let masked = false
  const queue = [], events = []
  const agent = { session: { snapshotEvents: () => events }, inject: m => queue.push(m),
    ctx: { get: () => ({ restrict({ allow }) {
      assert.deepEqual(allow, [])
      masked = true
      return () => { masked = false }
    } }) } }
  const sections = ['host:security','dsh-purge','tool:schedule','computer-use:dsh-cua'].map(name => ({ name, text: name }))
  const run = session => f.hooks['system-prompt/assemble']({}, { session }, async () => ({ sections }))
  opt.prepare(agent, opt.profile())
  assert.ok(masked)
  assert.equal((await run({})).sections.length, 4)
  assert.deepEqual((await run(agent.session)).sections, [sections[0]])
  const next = async () => ({ kind: 'enter', messages: ['user','skill-catalog','runtime-context'].map(kind => ({ source: { kind } })) })
  const first = await opt.preStep({ agent }, next)
  assert.deepEqual(first.messages.map(m => m.source.kind), ['user','runtime-context','pstack-audit'])
  assert.equal(masked, false)
  events.push({ type: 'turn/start' })
  opt.prepare(agent, opt.profile())
  assert.equal(masked, false)
  assert.deepEqual(await opt.preStep({ agent }, next), await next())
  assert.equal(queue.length, 1)
})

test('installed DSH tool capture is empty on first step and respects prior denials on the second',
  { skip: !process.env.DSH_HOST_MODULE_ROOT }, async t => {
    const host = name => import(pathToFileURL(join(process.env.DSH_HOST_MODULE_ROOT, name, 'lib/index.js')).href)
    const { Context } = await host('cordis')
    const { createScope } = await host('dsh-scope')
    const { ToolsService } = await host('dsh-tools')
    const { NativeToolRegistry } = await host('dsh-tool-registry-native')
    const ctx = new Context()
    ctx.provide('systemPrompt', { tools: () => () => {}, section: () => () => {}, getSectionOrder: () => 0, getContextOrder: () => 0, context: () => () => {} })
    const tools = new ToolsService(ctx)
    tools.setRoot(new NativeToolRegistry())
    for (const name of ['read', 'write']) tools.register({ name, description: name, parameters: { type: 'object', properties: {} }, output: { schema: { type: 'object' }, render: () => [] }, execute: async () => ({}) })
    const agent = { session: { snapshotEvents: () => [] }, inject() {} }
    const scope = createScope(ctx, agent)
    agent.ctx = scope.ctx
    t.after(() => scope.dispose())
    agent.ctx.get('tools').restrict({ deny: ['write'] })
    const f = await fixture(t)
    const opt = createWorkerOptimizer(ctx, f.abort.signal, f.home)
    opt.prepare(agent)
    assert.deepEqual(tools.getAll(agent), [])
    assert.equal(tools.getAll({}).length, 2)
    await opt.preStep({ agent }, async () => ({ kind: 'enter', messages: [] }))
    assert.deepEqual(tools.getAll(agent).map(t => t.name), ['read'])
  })

test('installed DSH loop admits a tool-free worker request and continues automatically', { skip: !process.env.DSH_HOST_MODULE_ROOT }, async t => {
  const host = name => import(pathToFileURL(join(process.env.DSH_HOST_MODULE_ROOT, name, 'lib/index.js')).href)
  const { Context } = await host('cordis')
  const { SessionDataService, ArraySessionData } = await host('dsh-session-data')
  const { buildSessionHeader } = await host('dsh-session')
  const ctx = new Context(), data = new SessionDataService(ctx)
  new (await host('dsh-session-store')).SessionStore(ctx)
  await Promise.resolve()
  new (await host('dsh-session-projection')).SessionProjectionRegistry(ctx)
  const { Service } = await host('cordis')
  const agents = new (await host('dsh-agent')).AgentRegistry(ctx)
  await agents[Service.init]()
  const blank = { get: () => '' }
  const prompt = new (await host('dsh-system-prompt')).SystemPrompt(ctx, { personaPrefix: blank, personaSuffix: blank })
  await prompt[Service.init]()
  const tools = new (await host('dsh-tools')).ToolsService(ctx)
  tools.setRoot(new (await host('dsh-tool-registry-native')).NativeToolRegistry())
  tools.register({ name: 'read', description: 'read', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'object' }, render: () => [] }, execute: async () => ({}) })
  const requests = []
  ctx.provide('llm', { async prepareCall(config) {
    return { config, async *stream(request) {
      requests.push(request)
      yield { type: 'text-delta', index: 0, text: 'OK' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }
  } })
  const loop = new (await host('dsh-agent-loop')).AgentLoop(ctx, { maxParallelToolCalls: 1 })
  await loop[Service.init]()
  const f = await fixture(t)
  const opt = createWorkerOptimizer(ctx, f.abort.signal, f.home)
  ctx.on('agent/pre-step', opt.preStep, { prepend: true })
  ctx.on('system-prompt/assemble', async (_, context, next) => {
    const assembly = await next()
    return { ...assembly, sections: [...assembly.sections,
      ...['dsh-purge', 'dsh-purge:capabilities', 'dsh-purge:post', 'computer-use:dsh-cua']
        .map(name => ({ name, order: 50, text: 'unrelated instruction ' + name }))] }
  }, { global: true, prepend: true })
  const memory = new ArraySessionData({ header: buildSessionHeader('worker-startup'), events: [], inheritedEventCount: 0 }, data)
  const handle = await ctx.agents.createFromData(memory, { mode: 'create', agentOptions: { provider: 'fixture', model: 'test' } })
  t.after(() => handle.dispose())
  const agent = handle.agent
  opt.prepare(agent)
  agent.followup({ id: 'worker-input', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Inspect' }] })
  await agent.whenIdle()
  assert.equal(requests.length, 2, JSON.stringify(agent.session.snapshotEvents().at(-1)))
  assert.equal(requests[0].tools?.length ?? 0, 0)
  assert.deepEqual(requests[1].tools.map(t => t.name), ['read'])
  assert.ok(!JSON.stringify(requests).includes('unrelated instruction'))
})

test('no saved plan needed for worker filtering and Full coordinator purge opt-in', async t => {
  const f = await fixture(t)
  let prompt = '不要注入 dsh-purge'
  const parent = { snapshotEvents: () => [
    { type: 'agent/inbox/spliced', data: { target: 'next-turn', inserted: [
      { source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] },
    ] } }, { type: 'turn/start' },
  ] }
  const opt = createWorkerOptimizer(f.ctx, f.abort.signal, f.home, s => s === parent)
  const session = { snapshotEvents: () => [{ type: 'turn/start' }] }
  const sections = ['dsh-purge', 'dsh-purge:capabilities', 'dsh-purge:post', 'computer-use:dsh-cua',
    'deployment:persona-prefix', 'host:security'].map(name => ({ name }))
  const contexts = ['subagent:identity', 'sandbox:policy', 'approval:policy', 'working-directory:current'].map(name => ({ name }))
  const run = s => f.hooks['system-prompt/assemble']({}, { session: s }, async () => ({ sections, contexts }))
  opt.prepare({ session })
  assert.deepEqual(await run(session), { sections: sections.slice(-1), contexts: contexts.slice(1) })
  assert.deepEqual((await run(parent)).sections, sections.slice(3))
  assert.deepEqual((await run({})).sections, sections)
  prompt = '请启用 dsh-purge，检查目录'
  assert.deepEqual((await run(parent)).sections, sections)
  const prior = parent.snapshotEvents()
  parent.snapshotEvents = () => [...prior, { type: 'turn/end' }, { type: 'turn/start' }]
  assert.deepEqual((await run(parent)).sections, sections.slice(3))
  opt.prepare({ session }, undefined, purgeRequested(prompt))
  assert.deepEqual((await run(session)).sections, [...sections.slice(0, 3), sections.at(-1)])
  assert.equal(purgeRequested('不要启用 dsh-purge'), false)
  assert.equal(purgeRequested('分析 dsh-purge 提示词'), false)
})
