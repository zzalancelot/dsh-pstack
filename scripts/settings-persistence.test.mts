import { required } from './fixture-values.mjs'
import type { Fixture } from './fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { configRevision, readConfiguration, saveConfiguration } from '../lib/settings-persistence.mjs'
import { registerConfigRoute } from '../lib/settings-route.mjs'
import { normalizeConfig } from '../lib/settings.mjs'
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifyProject } from '../lib/verification.mjs'

test('a stale window cannot overwrite settings saved by another writer', async () => {
  let current: Fixture = { discussionAgents: 3, models: { custom: 'keep/me', 'bug-fix': 'inherit' }, futureOption: { enabled: true } }
  let queue = Promise.resolve()
  const editor = { edit: (_entry: unknown, change: (value: Fixture) => Fixture) => {
    const operation = queue.then(() => { current = change(structuredClone(current)) })
    queue = operation.catch(() => {})
    return operation
  } }
  const revision = configRevision(current)
  const results = await Promise.allSettled([
    saveConfiguration(editor, {}, revision, { discussionAgents: 2 }),
    saveConfiguration(editor, {}, revision, { discussionAgents: 5 }),
  ])
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1)
  assert.equal(required(results.find(row => row.status === 'rejected')).reason.status, 409)
  assert.equal(current.discussionAgents, 2)
  assert.deepEqual(current.models, { custom: 'keep/me', 'bug-fix': 'inherit' })
  assert.deepEqual(current.futureOption, { enabled: true })
  const next = await saveConfiguration(editor, {}, configRevision(current), { models: { 'bug-fix': 'vendor/code' } })
  assert.equal(current.models.custom, 'keep/me')
  assert.equal(next.revision, configRevision(current))
})

test('configuration reads live effective profile values and retains legacy aliases', () => {
  const entry = {}, inherited = { discussionAgents: 1, aliases: 'work' }, override: Fixture = { discussionAgents: 4 }
  const ctx = { fiber: { entry }, get: () => ({ configuration: () => [{ entry, inherited, override }] }) }
  const first = readConfiguration(ctx, {})
  assert.equal(first.config.discussionAgents, 4)
  assert.deepEqual(first.config.aliases, ['work'])
  override.humanConfirmation = true
  assert.notEqual(readConfiguration(ctx, {}).revision, first.revision)
  assert.equal(configRevision({ a: 1, b: { c: 2, d: 3 } }), configRevision({ b: { d: 3, c: 2 }, a: 1 }))
})

test('save failures are propagated without inventing a saved version', async () => {
  const error = new Error('disk write failed')
  await assert.rejects(saveConfiguration({ edit: async () => { throw error } }, {}, configRevision({}), {}), error)
})

test('HTTP settings require a version and reject stale saves while preserving unknown config', async () => {
  const entry: Fixture = { options: { config: { futureOption: 'keep', discussionAgents: 3 } } }
  let handler: (req: Fixture, res: Fixture) => Promise<void>, saves = 0
  const editor = { edit: async (_entry: unknown, change: (value: Fixture) => Fixture) => { const next = change(entry.options.config); entry.options.config = next; saves++ } }
  registerConfigRoute({ fiber: { entry }, effect: () => {}, get: (name: string) => name === 'webServer'
    ? { register: (spec: Fixture) => { handler = spec.handler } } : name === 'configEditor' ? editor : undefined }, normalizeConfig(entry.options.config))
  const request = async (method: string, body?: Fixture) => {
    let status: number | undefined, data: Fixture = {}
    await handler({ method, url: '/api/dsh-pstack/config', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) } },
      { writeHead: (code: number) => { status = code }, end: (bytes: string) => { data = JSON.parse(bytes) } })
    return { status, data }
  }
  assert.equal((await request('POST', { discussionAgents: 1 })).status, 428)
  const original = (await request('GET')).data
  assert.equal((await request('POST', { revision: original.revision, discussionAgents: 2 })).status, 200)
  assert.equal((await request('POST', { revision: original.revision, discussionAgents: 5 })).status, 409)
  const latest = (await request('GET')).data
  assert.equal(latest.config.discussionAgents, 2)
  assert.equal(entry.options.config.futureOption, 'keep')
  assert.equal(saves, 1)
  assert.equal(latest.revision, configRevision(entry.options.config))

  // A second editor saved fields that did not exist at plugin startup.
  entry.options.config.stageLimits = { revisions: 7, futureBudget: 60, modelCalls: 1, toolCalls: 2 }
  const fresh = (await request('GET')).data
  for (const key of ['modelCalls', 'toolCalls']) {
    assert.equal(Object.hasOwn(fresh.config.stageLimits, key), false)
    assert.equal((await request('POST', { revision: fresh.revision, stageLimits: { [key]: 12 } })).status, 400)
  }
  assert.equal((await request('POST', { revision: fresh.revision, stageLimits: { executionTokens: 12 } })).status, 200)
  assert.equal(entry.options.config.stageLimits.revisions, 7)
  assert.equal(entry.options.config.stageLimits.futureBudget, 60)
  assert.equal(entry.options.config.stageLimits.executionTokens, 12)

  for (const collaboration of ['per-task', 'always', 'gated']) {
    const { revision } = (await request('GET')).data
    assert.equal((await request('POST', { revision, collaboration })).status, 200)
    assert.equal((await request('GET')).data.config.collaboration, collaboration)
  }
  const { revision } = (await request('GET')).data
  for (const collaboration of [true, 'all', null, {}]) {
    assert.equal((await request('POST', { revision, collaboration })).status, 400)
    assert.equal(entry.options.config.collaboration, 'gated')
  }
})

test('reviewer saving uses the live entry and submitted CLI configuration instead of the startup snapshot', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'pstack-reviewer-save-')), path = join(cwd, 'reviewer')
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await writeFile(path, '#!/bin/sh\nexit 0\n'); await chmod(path, 0o755)
  const id = 'live-reviewer-fixture'
  const entry: Fixture = { options: { config: { extraClis: `${id}=${path}`, verificationCli: '', futureOption: 'keep' } } }
  let handler: (req: Fixture, res: Fixture) => Promise<void>
  const editor = { edit: async (_entry: unknown, change: (value: Fixture) => Fixture) => { entry.options.config = change(entry.options.config) } }
  registerConfigRoute({ fiber: { entry }, effect() {}, get: (name: string) => name === 'webServer'
    ? { register: (spec: Fixture) => { handler = spec.handler } } : name === 'configEditor' ? editor : undefined }, normalizeConfig({}))
  const request = async (body: Fixture) => {
    let status: number | undefined, data: Fixture = {}
    await handler({ method: 'POST', url: '/api/dsh-pstack/config', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ revision: configRevision(entry.options.config), ...body })) } },
      { writeHead: (code: number) => { status = code }, end: (bytes: string) => { data = JSON.parse(bytes) } })
    return { status, data }
  }
  assert.equal((await request({ verificationCli: id })).status, 200)
  assert.equal(entry.options.config.verificationCli, id)
  assert.equal(entry.options.config.extraClis, `${id}=${path}`)
  // A configured executable becoming unavailable does not erase its registration
  // or prevent saving the rest of the profile. Execution still checks health.
  await rm(path)
  assert.equal((await request({ verificationCli: id, discussionAgents: 2 })).status, 200)
  const unavailableReview = await verifyProject(normalizeConfig({ verificationCli: 'codex', cliPaths: { codex: path } }), cwd, 'Do not invoke a model', new AbortController().signal)
  assert.equal(unavailableReview.verdict, 'BLOCKED')
  assert.match(unavailableReview.summary, /不可执行/)
  assert.equal(entry.options.config.futureOption, 'keep')
  const unknown = await request({ verificationCli: 'never-configured-reviewer-fixture' })
  assert.equal(unknown.status, 400)
  assert.equal(entry.options.config.verificationCli, id)
  assert.equal((await request({ extraClis: '', verificationCli: id })).status, 400, 'removing its only registration must not retain a selectable reviewer')
  assert.equal((await request({ extraClis: '', cliPaths: { [id]: path }, verificationCli: id })).status, 200, 'the submitted explicit path configures the reviewer even if temporarily unavailable')
  assert.equal((await request({ cliPaths: { [id]: path }, models: { 'bug-fix': `cli:${id}` }, pools: { weak: `cli:${id}` } })).status, 200, 'CLI bindings use the same submitted registration as reviewer validation')
  assert.equal((await request({ verificationTimeoutSeconds: 75 })).status, 200)
  assert.equal(entry.options.config.verificationTimeoutSeconds, 75)
  for (const invalid of [0, 1801, 30.5, '90']) assert.equal((await request({ verificationTimeoutSeconds: invalid })).status, 400)
})

test('a zero command budget is refused by the route instead of silently running the default', async () => {
  const entry: Fixture = { options: { config: { verificationMaxCommands: 4 } } }
  let handler: (req: Fixture, res: Fixture) => Promise<void>
  const editor = { edit: async (_entry: unknown, change: (value: Fixture) => Fixture) => { entry.options.config = change(entry.options.config) } }
  registerConfigRoute({ fiber: { entry }, effect() {}, get: (name: string) => name === 'webServer'
    ? { register: (spec: Fixture) => { handler = spec.handler } } : name === 'configEditor' ? editor : undefined }, normalizeConfig(entry.options.config))
  const request = async (body: Fixture) => {
    let status: number | undefined, data: Fixture = {}
    await handler({ method: 'POST', url: '/api/dsh-pstack/config', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ revision: configRevision(entry.options.config), ...body })) } },
      { writeHead: (code: number) => { status = code }, end: (bytes: string) => { data = JSON.parse(bytes) } })
    return { status, data }
  }
  // Saving 0 used to succeed while execution silently ran 4 commands: the route must
  // agree with the schema minimum and with normalizeConfig's fallback.
  const rejected = await request({ verificationMaxCommands: 0 })
  assert.equal(rejected.status, 400)
  assert.match(rejected.data.reason, /verificationMaxCommands must be an integer from 1 to 100/)
  assert.equal(entry.options.config.verificationMaxCommands, 4)
  assert.equal((await request({ verificationMaxCommands: 1 })).status, 200)
  assert.equal(entry.options.config.verificationMaxCommands, 1)
  assert.equal((await request({ verificationMaxCommands: 100 })).status, 200)
  assert.equal((await request({ verificationMaxCommands: 101 })).status, 400)
})

test('direct configuration preserves a legacy alias until the list is explicitly set', () => {
  assert.deepEqual(normalizeConfig({ alias: 'legacy' }).aliases, ['legacy'])
  assert.deepEqual(normalizeConfig({ alias: 'legacy', aliases: '' }).aliases, [])
  assert.deepEqual(normalizeConfig({ alias: 'legacy', aliases: 'new' }).aliases, ['new'])
  assert.deepEqual(normalizeConfig({ alias: {} }).aliases, [])
})

test('pool defaults do not mask old roles or resurrect an explicitly cleared tier', () => {
  const legacy = { models: { 'arena-runners': 'demo/a', 'swarm-workers': 'demo/b' }, reviewPanel: 'demo/c' }
  assert.deepEqual(normalizeConfig(legacy).pools, { strong: 'demo/a', medium: 'demo/c', weak: 'demo/b' })
  assert.deepEqual(normalizeConfig({ ...legacy, pools: { strong: '' } }).pools,
    { strong: '', medium: 'demo/c', weak: 'demo/b' })
})
