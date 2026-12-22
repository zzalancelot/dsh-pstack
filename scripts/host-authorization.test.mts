import { required } from './fixture-values.mjs'
import type { Fixture, Cleanup, Hook } from './fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { syncHostAuthorization } from '../lib/host-authorization.mjs'
import { normalizeConfig } from '../lib/settings.mjs'
import { createEntryAuthorization } from '../lib/entry-authorization.mjs'
import { registerConfigRoute } from '../lib/settings-route.mjs'
import { configRevision } from '../lib/settings-persistence.mjs'

function fixture(value: Fixture = { enabled: false, allowedModels: [], defaultModel: { provider: 'keep', model: 'default' } }) {
  let state = structuredClone(value), revision = 0
  const writes: Fixture[] = [], hooks: Fixture = {}, effects: Cleanup[] = [], catalog: string[] = []
  const forms = {
    describe: () => [{ ns: 'subagent-model-selection-settings', revision, value: structuredClone(state) }],
    async mutate(ns: string, ops: Fixture[], expected: number) {
      assert.equal(ns, 'subagent-model-selection-settings'); assert.equal(expected, revision)
      writes.push(ops)
      for (const op of ops) state[op.path[0]] = structuredClone(op.value)
      revision++
    },
  }
  const host = { allowedRoutes: () => state.enabled ? state.allowedModels : undefined }
  const ctx: Fixture = { on: (name: string, cb: Hook) => { hooks[name] = cb }, effect: (cb: () => Cleanup) => effects.push(cb()),
    get: (key: string) => key === 'settings' ? forms : key === 'subagentModelSelection' ? host
      : key === 'llm' ? { resolveModelInfo: async (_provider: string, model: string) => { catalog.push(model); if (model === 'missing') throw new Error('not advertised'); return {} } } : undefined }
  return { ctx, forms, host, writes, hooks, effects, catalog, state: () => state,
    change: (patch: Fixture) => { state = { ...state, ...patch }; revision++ } }
}

test('default authorization enables native selection and unions only configured native models while preserving host defaults', async () => {
  const f = fixture({ enabled: false, allowedModels: [{ provider: 'existing', model: 'route' }], defaultModel: { provider: 'keep', model: 'default' } })
  const settings = normalizeConfig({ models: { 'feature-refactoring': 'openai/code', extra: 'cli:codex' }, pools: { strong: 'openai/code@high,vendor/fast@low,vendor/missing' } })
  assert.equal(settings.autoAuthorizeModels, true)
  const result = await syncHostAuthorization(f.ctx, settings)
  assert.equal(result.status, 'authorized')
  assert.deepEqual(result.routes, ['existing/route', 'openai/code', 'vendor/fast'])
  assert.match(result.issues.join(), /vendor\/missing/)
  assert.equal(f.state().enabled, true)
  assert.deepEqual(f.state().defaultModel, { provider: 'keep', model: 'default' })
  assert.equal(f.catalog.includes('codex'), false)
  assert.equal((await syncHostAuthorization(f.ctx, settings)).status, 'existing')
  assert.equal(f.writes.length, 1, 'repeated preflight/entry must not rewrite identical settings')
})

test('inherit-only entry can seed the parent route, while an empty startup never writes an invalid empty allowlist', async () => {
  const f = fixture(), settings = normalizeConfig({})
  assert.equal((await syncHostAuthorization(f.ctx, settings)).status, 'skipped')
  assert.equal(f.writes.length, 0)
  const session = { requestHeader: () => ({ config: { provider: 'parent', model: 'current' } }) }
  assert.equal((await syncHostAuthorization(f.ctx, settings, { agent: { session } })).status, 'authorized')
  assert.deepEqual(f.state().allowedModels, [{ provider: 'parent', model: 'current' }])
})

test('an explicit opt-out does not enable or alter host settings', async () => {
  const f = fixture()
  assert.equal((await syncHostAuthorization(f.ctx, normalizeConfig({ autoAuthorizeModels: false, models: { 'bug-fix': 'vendor/code' } }))).status, 'existing')
  assert.equal(f.writes.length, 0)
  assert.equal(f.catalog.length, 0)
})

test('a concurrent host edit is merged on revision conflict without removing its models or default', async () => {
  const f = fixture(), mutate = f.forms.mutate
  let attempts = 0
  f.forms.mutate = async (...args) => {
    if (++attempts === 1) {
      f.change({ allowedModels: [{ provider: 'concurrent', model: 'saved' }], defaultModel: { provider: 'new', model: 'default' } })
      throw Object.assign(new Error('changed'), { code: 'SETTINGS_CONFLICT' })
    }
    return mutate(...args)
  }
  const result = await syncHostAuthorization(f.ctx, normalizeConfig({ models: { 'bug-fix': 'vendor/code' } }))
  assert.equal(result.status, 'authorized')
  assert.deepEqual(result.routes, ['concurrent/saved', 'vendor/code'])
  assert.deepEqual(f.state().defaultModel, { provider: 'new', model: 'default' })
})

test('write failures and an uncommitted live view remain visible failures, never successful authorization', async () => {
  for (const noCommit of [false, true]) {
    const f = fixture()
    f.forms.mutate = async () => { if (!noCommit) throw new Error('read-only profile') }
    const result = await syncHostAuthorization(f.ctx, normalizeConfig({ models: { 'bug-fix': 'vendor/code' } }))
    assert.equal(result.status, 'failed')
    assert.equal(result.issues.length, 1)
    assert.equal(f.host.allowedRoutes(), undefined)
  }
})

test('plugin service readiness starts default synchronization; disposal aborts late metadata writes', async () => {
  const f = fixture()
  let ready: ((value?: object) => void) | undefined, release: ((value: object) => void) | undefined
  f.ctx.inject = (services: Fixture, cb: Hook) => { assert.deepEqual(services, ['settings', 'subagentModelSelection', 'llm']); ready = cb }
  const previous = f.ctx.get
  f.ctx.get = (key: string) => key === 'llm' ? { resolveModelInfo: () => new Promise<void>(resolve => { release = () => resolve() }) } : previous(key)
  createEntryAuthorization(f.ctx, normalizeConfig({ models: { 'bug-fix': 'vendor/code' } }))
  assert.equal(f.writes.length, 0)
  required(ready)(); await new Promise(resolve => setImmediate(resolve))
  f.effects[0]()
  required(release)({}); await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.writes.length, 0)
})

test('default plugin activation synchronizes configured models before any session is opened', async () => {
  const f = fixture()
  let ready: ((value?: object) => void) | undefined
  f.ctx.inject = (_services: unknown, cb: Hook) => { ready = cb }
  createEntryAuthorization(f.ctx, normalizeConfig({ models: { 'bug-fix': 'vendor/code' } }))
  required(ready)(); await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.state().enabled, true)
  assert.deepEqual(f.state().allowedModels, [{ provider: 'vendor', model: 'code' }])
})

test('saving the automatic authorization option synchronizes after persistence and supports opting out', async () => {
  const f = fixture()
  const entry: Fixture = { options: { config: { autoAuthorizeModels: false, models: { 'bug-fix': 'vendor/code' } } } }
  let handler: (req: Fixture, res: Fixture) => Promise<void>
  const previous = f.ctx.get
  f.ctx.fiber = { entry }
  f.ctx.get = (key: string) => key === 'webServer' ? { register: (spec: Fixture) => { handler = spec.handler } }
    : key === 'configEditor' ? { edit: async (_entry: unknown, change: (value: Fixture) => Fixture) => { entry.options.config = change(entry.options.config) } } : previous(key)
  registerConfigRoute(f.ctx, normalizeConfig(entry.options.config))
  const request = async (value: unknown) => {
    let status: number | undefined, result: Fixture = {}
    await handler({ method: 'POST', url: '/api/dsh-pstack/config', async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify({ revision: configRevision(entry.options.config), autoAuthorizeModels: value }))
    } }, { writeHead: (code: number) => { status = code }, end: (bytes: string) => { result = JSON.parse(bytes) } })
    return { status, result }
  }
  const enabled = await request(true)
  assert.equal(enabled.status, 200)
  assert.equal(enabled.result.authorization.status, 'authorized')
  assert.equal(f.state().enabled, true)
  assert.equal(entry.options.config.autoAuthorizeModels, true)
  f.change({ enabled: false })
  const disabled = await request(false)
  assert.equal(disabled.status, 200)
  assert.equal(f.state().enabled, false)
  assert.equal(f.writes.length, 1)
  assert.equal((await request('invalid')).status, 400)
})

test('saving disabled channels preserves offline bindings and skips authorization, re-enabling restores routes', async () => {
  const f = fixture()
  const original = { models: { 'bug-fix': 'vendor/code' }, pools: { strong: 'vendor/pro@high' }, verificationModel: 'vendor/code', verificationCli: '' }
  const entry: Fixture = { options: { config: structuredClone(original) } }
  let handler: (req: Fixture, res: Fixture) => Promise<void>
  const previous = f.ctx.get
  f.ctx.fiber = { entry }
  f.ctx.get = (key: string) => key === 'webServer' ? { register: (spec: Fixture) => { handler = spec.handler } }
    : key === 'configEditor' ? { edit: async (_entry: unknown, change: (value: Fixture) => Fixture) => { entry.options.config = change(entry.options.config) } } : previous(key)
  const settings = normalizeConfig(original)
  registerConfigRoute(f.ctx, settings)
  const post = async (disabledProviders: string[], fields = {}) => {
    let status: number | undefined
    await handler({ method: 'POST', url: '/api/dsh-pstack/config', async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify({ revision: configRevision(entry.options.config), disabledProviders, ...fields }))
    } }, { writeHead: (code: number) => { status = code }, end() {} })
    return status
  }
  assert.equal(await post(['vendor/code']), 400)
  assert.equal(await post(['vendor'], original), 200)
  assert.deepEqual(entry.options.config, { ...original, disabledProviders: ['vendor'] })
  assert.deepEqual(settings.disabledProviders, ['vendor'])
  await syncHostAuthorization(f.ctx, settings, { agent: { options: { provider: 'vendor', model: 'parent' } } })
  assert.deepEqual(f.catalog, [])
  assert.deepEqual(f.writes, [])
  assert.equal(await post([], original), 200)
  assert.deepEqual(settings.disabledProviders, [])
  assert.deepEqual(f.state().allowedModels, [{ provider: 'vendor', model: 'code' }, { provider: 'vendor', model: 'pro' }])
})
