// Generated from scripts/capability-pool.test.mts by npm run build:tools.
import { inventory, required } from './fixture-values.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCapabilityPool } from '../lib/capability-pool.mjs';
import { registerConfigRoute } from '../lib/settings-route.mjs';
async function setup(t) {
    const dir = await mkdtemp(join(tmpdir(), 'pstack-capabilities-'));
    const abort = new AbortController();
    t.after(async () => { abort.abort(); await rm(dir, { recursive: true, force: true }); });
    const definitions = ['pstack_work', 'pstack_check', 'bash', 'read', 'write', 'browser_click', 'mcp__github__issue']
        .map(name => ({ name, description: 'private example', parameters: { type: 'object' } }));
    const masks = new Set();
    const agent = { session: { id: 'a' }, ctx: { get: () => ({
                restrict({ deny }) { masks.add(deny); return () => masks.delete(deny); },
            }) } };
    const services = {
        tools: { getAll: (scope) => definitions.filter(t => scope !== agent || ![...masks].some(m => m.includes(t.name))) },
        skills: { list: async () => [{ name: 'review-security', provider: 'fixture', description: 'private skill', invocation: { modelInvocable: true } }] },
        systemPrompt: { assemble: async () => ({ sections: [{ name: 'tool:read', text: 'private prompt' }] }) },
    };
    const ctx = { get: (key) => services[key], effect() { } };
    const make = () => createCapabilityPool(ctx, dir, abort.signal);
    const pool = make();
    const task = { id: 'work', mode: 'lite', role: 'worker', writeScopes: [], resourcePools: [{ name: 'browser', guardTools: ['browser_click'] }] };
    pool.bind(agent, { taskId: task.id, mode: task.mode }, () => ({ task }));
    const names = () => services.tools.getAll(agent).map((t) => t.name);
    const event = (type, data) => pool.event(agent.session, { type, data });
    return { ctx, services, agent, dir, definitions, task, pool, make, names, event };
}
test('inventory cache tracks additions, provider removal and schema changes without storing private bodies', async (t) => {
    const { make, dir, pool, definitions } = await setup(t);
    const first = inventory(await pool.scan());
    assert.equal(first.changed, 9);
    assert.equal(required(first.rows.find((r) => r.provider === 'github')).category, 'git');
    assert.equal(required(first.rows.find((r) => r.kind === 'prompt')).category, 'filesystem.read');
    assert.equal(required(first.rows.find((r) => r.kind === 'skill')).category, 'review');
    assert.equal((inventory(await make().scan())).changed, 0);
    definitions.pop();
    definitions[1].parameters.extra = 'private argument';
    definitions.push({ name: 'mcp__other__database' });
    const second = inventory(await pool.scan());
    assert.equal(second.removed, 1);
    assert.equal(second.changed, 2);
    assert.notEqual(first.fingerprint, second.fingerprint);
    assert.doesNotMatch(await readFile(join(dir, 'capabilities.json'), 'utf8'), /private/);
});
test('requests never elevate privileges and are refreshed on grants, leases and task transitions', async (t) => {
    const { pool, task, names, agent, event, definitions } = await setup(t);
    const ask = (name) => pool.request(agent, name);
    const core = ['pstack_work', 'pstack_check'];
    const step = () => {
        event('step/end');
        const visible = names();
        pool.entered(agent.session);
        return visible;
    };
    pool.start(agent.session);
    pool.entered(agent.session);
    event('assistant/message', { message: { content: [{ type: 'text', text: 'not JSON' }] } });
    assert.deepEqual(step(), core);
    assert.equal(ask('mcp__github__issue').status, 'unavailable');
    assert.equal(ask('bash').status, 'unavailable');
    assert.deepEqual(ask('filesystem.read').tools, ['read']);
    assert.equal(ask('filesystem.write').status, 'pending');
    assert.equal(ask('browser').status, 'pending');
    assert.deepEqual(step(), [...core, 'read']);
    task.granted = true;
    task.writeScopes.push('src');
    task.resourceLease = { resources: [{ name: 'browser' }] };
    assert.deepEqual(step(), [...core, 'read', 'write', 'browser_click']);
    task.resourceLease = undefined;
    definitions.push({ name: 'mcp__new__private' });
    assert.deepEqual(step(), [...core, 'read', 'write']);
    const review = { id: 'check', mode: 'standard', role: 'acceptance' };
    pool.bind(agent, { taskId: review.id, mode: review.mode }, () => ({ task: review, readOnly: true }));
    assert.equal(ask('filesystem.write').status, 'unavailable');
    assert.deepEqual(step(), core);
    assert.ok(names().includes('bash'));
});
test('capability settings validate origin, persist across reload and never enable an unsupported category', async (t) => {
    const { services, ctx, make, pool, agent, names } = await setup(t);
    let handler;
    services.webServer = { register(mount) { handler = mount.handler; return () => { }; } };
    registerConfigRoute(ctx, {}, null, null, { scanCapabilities: pool.scan });
    const post = async (category, mode, site = 'same-origin') => {
        let status, result = {};
        await handler({ method: 'POST', url: '/api/dsh-pstack/capabilities',
            headers: { 'x-pstack-action': 'capabilities', 'sec-fetch-site': site },
            async *[Symbol.asyncIterator]() { yield JSON.stringify({ category, mode }); } }, { writeHead(code) { status = code; }, end(raw) { result = JSON.parse(raw); } });
        return { status, result };
    };
    assert.equal((await post('browser', 'automatic', 'cross-site')).status, 403);
    assert.equal((await post('other', 'automatic')).status, 400);
    assert.equal((await post('filesystem.read', 'automatic')).status, 200);
    assert.equal((inventory(await make().scan())).policies['filesystem.read'], 'automatic');
    pool.capture(agent.session);
    assert.deepEqual(names(), ['pstack_work', 'pstack_check', 'read']);
    pool.entered(agent.session);
    assert.equal((await post('filesystem.read', 'disabled')).status, 200);
    assert.equal(pool.request(agent, 'read').status, 'unavailable');
});
