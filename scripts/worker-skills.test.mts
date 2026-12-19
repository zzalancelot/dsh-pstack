import { required } from './fixture-values.mjs'
import type { Fixture } from './fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { coordinatorSkills, skillCategory } from '../lib/worker-skills.mjs'

test('skill categories cover bundled and newly discovered providers', () => {
  assert.equal(skillCategory({ name: 'review-security', description: 'Review a web page' }), 'review')
  assert.equal(skillCategory({ name: 'new-android-helper' }), 'mobile')
  assert.equal(skillCategory({ name: 'new-provider', description: '生成电子表格' }), 'office')
  assert.equal(skillCategory({ name: 'custom-lint' }), 'custom-lint')
})

test('installed DSH catalog stays with the parent, and worker loading honors host exclusions',
  { skip: !process.env.DSH_HOST_MODULE_ROOT }, async t => {
    const host = (name: string) => import(pathToFileURL(join(required(process.env.DSH_HOST_MODULE_ROOT), name, 'lib/index.js')).href)
    const { Context } = await host('cordis')
    const ctx = new Context()
    const cwd = process.cwd()
    ctx.provide('workingDirectory', { host() {}, ensure: async () => cwd, get: () => cwd })
    ctx.provide('systemPrompt', { tools: () => () => {}, section: () => () => {}, getSectionOrder: () => 0 })
    const tools = new (await host('dsh-tools')).ToolsService(ctx)
    tools.setRoot(new (await host('dsh-tool-registry-native')).NativeToolRegistry())
    const registry = new (await host('dsh-skill')).SkillRegistry(ctx)
    const register = (name: string) => registry.register({ name, description: '网页', content: 'body of ' + name, source: 'runtime' })
    register('moli-webfetch')
    register('moli-websearch')
    const plugin = await host('dsh-tool-skill')
    plugin.apply(ctx, { excludedSkills: ['moli-websearch'] })
    const agent = (id: string) => ({ session: { id, seq: 0, surface: { nodes: [] }, header: { cwd } } })
    const parent = agent('root'), child = agent('child')
    const scope = (await host('dsh-scope')).createScope(ctx, child)
    t.after(() => scope.dispose())
    scope.ctx.get('tools').restrict({ deny: ['skill'] })
    assert.ok(tools.get('skill', parent))
    assert.ok(!tools.get('skill', child))
    const { signal } = new AbortController()
    const service = coordinatorSkills(ctx, () => ({ resolveAgent: async () => ({ agent: parent }) }), signal)
    ctx.on('agent/pre-step', async ({ agent }: Fixture, next: () => Promise<unknown>) => agent === parent ? next() : service.filter(agent, await next()), { prepend: true })
    const step = (agent: Fixture) => ctx.waterfall('agent/pre-step', { agent, messages: [], signal }, async () => ({ kind: 'enter', messages: [] }))
    const ask = async () => {
      const reply = await service.request({ session: parent.session, cwd }, { agent: child, signal }, '网页', () => true)
      assert.ok('skills' in reply && reply.skills)
      return reply.skills
    }
    assert.deepEqual((await step(parent)).messages[0].source.entries.map((e: Fixture) => e.name), ['moli-webfetch'])
    assert.deepEqual((await step(child)).messages, [])
    assert.deepEqual((await ask()).map((s) => s.content), ['body of moli-webfetch'])
    register('another-fetch')
    assert.deepEqual((await step(child)).messages, [])
    assert.deepEqual((await ask()).map((s) => s.name), ['another-fetch', 'moli-webfetch'])
  })
