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
    assert.deepEqual(ask('filesystem.write').tools, ['write']);
    assert.equal(ask('browser').status, 'pending');
    assert.deepEqual(step(), [...core, 'read', 'write']);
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
    const post = async (category, mode, site = 'same-origin', idle) => {
        let status, result = {};
        await handler({ method: 'POST', url: '/api/dsh-pstack/capabilities',
            headers: { 'x-pstack-action': 'capabilities', 'sec-fetch-site': site },
            async *[Symbol.asyncIterator]() { yield JSON.stringify({ category, mode, idle }); } }, { writeHead(code) { status = code; }, end(raw) { result = JSON.parse(raw); } });
        return { status, result };
    };
    assert.equal((await post('browser', 'automatic', 'cross-site')).status, 403);
    assert.equal((await post('other', 'automatic')).status, 400);
    assert.equal((await post('browser', 'automatic', 'same-origin', { enabled: false })).status, 400);
    const idle = { ...inventory(await pool.scan()).idle, enabled: false };
    assert.deepEqual((await post('browser', 'on-demand', 'same-origin', idle)).result.idle, idle);
    assert.equal((await post('filesystem.read', 'automatic')).status, 200);
    assert.equal((inventory(await make().scan())).policies['filesystem.read'], 'automatic');
    pool.capture(agent.session);
    assert.deepEqual(names(), ['pstack_work', 'pstack_check', 'read']);
    pool.entered(agent.session);
    assert.equal((await post('filesystem.read', 'disabled')).status, 200);
    assert.equal(pool.request(agent, 'read').status, 'unavailable');
});
test('idle windows count only exposed steps, renew on use, and expire before the next capture', async (t) => {
    const { pool, task, agent, names, event } = await setup(t);
    const step = (step) => {
        event('step/end', { turn: 1, step });
        const exposed = names();
        pool.entered(agent.session);
        return exposed;
    };
    const ask = (group) => pool.request(agent, group).status;
    assert.equal(ask('browser'), 'pending');
    assert.equal(ask('filesystem.read'), 'granted');
    for (let n = 1; n <= 4; n++)
        assert.ok(!step(n).includes('browser_click'));
    task.granted = true;
    task.resourceLease = { resources: [{ name: 'browser' }] };
    assert.ok(step(5).includes('browser_click'));
    assert.ok(step(6).includes('browser_click'));
    assert.ok(step(7).includes('browser_click'));
    event('tool/call', { name: 'browser_click', callId: 'click' });
    for (let n = 8; n <= 11; n++) {
        const exposed = step(n);
        assert.ok(exposed.includes('browser_click'));
        assert.equal(exposed.includes('read'), n < 9);
    }
    assert.deepEqual([...required(pool.takeExpired(agent.session))], ['filesystem.read']);
    event('tool/result', { message: { toolCallId: 'click' } });
    for (let n = 12; n <= 14; n++)
        assert.ok(step(n).includes('browser_click'));
    assert.deepEqual(step(15), ['pstack_work', 'pstack_check']);
    assert.deepEqual([...required(pool.takeExpired(agent.session))], ['browser']);
    assert.equal(pool.takeExpired(agent.session), undefined);
    assert.equal(task.resourceLease.resources[0].name, 'browser');
    assert.equal(ask('browser'), 'granted');
    assert.ok(step(16).includes('browser_click'));
    task.resourceLease = undefined;
    assert.equal(ask('browser'), 'pending');
    assert.ok(!step(17).includes('browser_click'));
});
test('idle policy survives reload, validates before saving and respects automatic, off and paused modes', async (t) => {
    const { pool, make, agent, task, names, event } = await setup(t);
    const defaults = inventory(await pool.scan()).idle;
    assert.deepEqual(defaults, { enabled: true, steps: {
            'filesystem.read': 8, 'filesystem.write': 5, shell: 5, browser: 3, mobile: 3, 'remote.read': 3,
        } });
    const idle = { enabled: true, steps: { ...defaults.steps, 'filesystem.read': 1 } };
    await pool.scan({ category: 'filesystem.read', mode: 'automatic', idle });
    for (const invalid of [null, { enabled: 1, steps: idle.steps }, { enabled: true, steps: {} },
        ...[0, -1, 1.2, 101, '1'].map(shell => ({ ...idle, steps: { ...idle.steps, shell } }))]) {
        await assert.rejects(pool.scan({ category: 'filesystem.read', mode: 'disabled', idle: invalid }), /回收/);
    }
    const saved = inventory(await make().scan());
    assert.deepEqual(saved.idle, idle);
    assert.equal(saved.policies['filesystem.read'], 'automatic');
    const step = (n) => {
        event('step/end', { turn: 1, step: n });
        const read = names().includes('read');
        pool.entered(agent.session);
        return read;
    };
    assert.ok(step(1) && step(2));
    assert.equal(pool.request(agent, 'read').status, 'granted');
    assert.ok(step(3) && step(4));
    await pool.scan({ category: 'filesystem.read', mode: 'on-demand', idle: { ...idle, enabled: false } });
    assert.ok(step(5) && step(6));
    task.paused = true;
    await pool.scan({ idle });
    assert.ok(step(7));
    task.paused = false;
    event('assistant/message', { message: { content: [{ type: 'tool-call', name: 'read' }] } });
    assert.ok(step(8));
    event('step/end', { turn: 1, step: 8 });
    assert.equal(step(9), false);
    assert.equal(pool.request(agent, 'read').status, 'granted');
    assert.ok(step(10));
    pool.bind(agent, { taskId: 'next' }, () => ({ task: { id: 'next' } }));
    assert.equal(step(11), false);
});
test('ordinary Lite starts with native tools and cannot retain or acquire a managed protocol', async (t) => {
    const { pool, task, agent, names, event, definitions } = await setup(t);
    definitions.push(...['edit', 'apply_patch', 'pstack_route', 'pstack_resource', 'pstack_worker', 'pstack_verify',
        'remote_list_hosts'].map(name => ({ name })));
    const job = { taskId: task.id, mode: 'lite', nativeLite: true };
    const view = { task, readOnly: false };
    pool.bind(agent, job, () => view);
    event('turn/start');
    const core = ['bash', 'read', 'write', 'edit'];
    assert.deepEqual(names(), core);
    assert.throws(() => pool.verify(agent, [{ name: 'pstack_check' }], false), /pstack_check/);
    assert.equal(pool.request(agent, 'browser').status, 'unavailable');
    pool.entered(agent.session);
    for (let step = 1; step <= 12; step++) {
        event('step/end', { turn: 1, step });
        assert.deepEqual(names(), core);
        pool.entered(agent.session);
    }
    task.requiredCapabilities = ['remoteInventory'];
    pool.capture(agent.session);
    assert.deepEqual(names(), [...core, 'remote_list_hosts']);
    view.readOnly = true;
    pool.capture(agent.session);
    assert.deepEqual(names(), ['read', 'remote_list_hosts']);
    pool.entered(agent.session);
    await pool.scan({ category: 'remote.read', mode: 'disabled' });
    view.readOnly = false;
    task.parentReadOnly = true;
    pool.capture(agent.session);
    assert.deepEqual(names(), ['read']);
    task.parentReadOnly = false;
    pool.bind(agent, { taskId: task.id, mode: 'lite' }, () => view);
    pool.capture(agent.session);
    assert.deepEqual(names(), ['pstack_work', 'pstack_check', 'pstack_resource']);
    pool.bind(agent, job, () => view);
    pool.capture(agent.session);
    assert.deepEqual(names(), core);
});
test('ordinary Lite checks live read and write policy again before bash', async (t) => {
    const { pool, task, agent, names } = await setup(t);
    pool.bind(agent, { taskId: task.id, mode: 'lite', nativeLite: true }, () => ({ task }));
    for (const group of ['filesystem.read', 'filesystem.write']) {
        pool.capture(agent.session);
        assert.ok(names().includes('bash'));
        pool.entered(agent.session);
        await pool.scan({ category: group, mode: 'disabled' });
        assert.equal(pool.allowsNativeLite('bash', task), false);
        pool.capture(agent.session);
        assert.deepEqual(names(), group === 'filesystem.read' ? ['write'] : ['read']);
        pool.entered(agent.session);
        await pool.scan({ category: group, mode: 'on-demand' });
    }
});
test('native delegate Bash expires independently of file reads and stays outside the managed protocol', async (t) => {
    const { pool, agent, task, names, event } = await setup(t);
    assert.equal(pool.request(agent, 'shell').status, 'unavailable');
    task.id = 'native';
    pool.bind(agent, { taskId: task.id, native: true }, () => ({ task }));
    assert.equal(pool.request(agent, 'shell').status, 'granted');
    assert.equal(pool.request(agent, 'read').status, 'granted');
    for (let i = 0; i <= 5; i++) {
        event('step/end', { turn: i + 1, step: 1 });
        assert.equal(names().includes('bash'), i < 5);
        assert.ok(names().includes('read'));
        pool.entered(agent.session);
        event('turn/end');
        event('turn/start');
        pool.entered(agent.session);
    }
    assert.equal(pool.request(agent, 'shell').status, 'granted');
    event('step/end', { turn: 7, step: 1 });
    assert.ok(names().includes('bash'));
});
test('read capability refreshes on use and can be reacquired after expiration', async (t) => {
    const { pool, agent, names, event, definitions } = await setup(t);
    definitions.push({ name: 'glob' });
    const policy = inventory(await pool.scan()).idle;
    await pool.scan({ idle: { enabled: true, steps: { ...policy.steps, 'filesystem.read': 1 } } });
    assert.equal(pool.request(agent, 'filesystem.read').status, 'granted');
    pool.capture(agent.session);
    pool.entered(agent.session);
    pool.noteUse(agent, 'read');
    event('step/end');
    assert.ok(names().includes('read'));
    pool.entered(agent.session);
    event('step/end');
    assert.ok(!names().includes('read'));
    pool.entered(agent.session);
    assert.equal(pool.request(agent, 'filesystem.read').status, 'granted');
    pool.capture(agent.session);
    assert.ok(names().includes('read'));
});
test('104 direct development keeps write available for a second fresh path and respects pause', async (t) => {
    const { pool, task, agent, event, names } = await setup(t);
    Object.assign(task, { taskType: 'development', intakeStart: 0, status: 'running' });
    pool.start(agent.session);
    assert.ok(names().includes('write'));
    Object.assign(task, { granted: true, writeScopes: ['one'], createOnly: ['one'] });
    event('step/end');
    assert.ok(names().includes('write'));
    task.paused = true;
    event('step/end');
    assert.ok(!names().includes('write'));
});
