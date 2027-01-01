// Generated from scripts/workspace-tasks.test.mts by npm run build:tools.
import { fixture as shopFixture } from './task-benchmark.mjs';
import { pathToFileURL } from 'node:url';
import { required } from './fixture-values.mjs';
import test from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerSessionRuntime } from '../lib/session-runtime.mjs';
import { createModeState, registerModeTracking } from '../lib/mode-state.mjs';
import { routeFailures } from '../lib/team-business.mjs';
import { planOptions, reconcileOptions } from '../lib/team-speculation.mjs';
import { recoverPublication, checkResume, checkpointTask, gitProvider, integrate, git as privateGit } from '../lib/team-workspace.mjs';
import { createBudget } from '../lib/team-budget.mjs';
import { trackWait, sleepIdle } from '../lib/persistent-team.mjs';
import { projectFingerprint } from '../lib/project-checks.mjs';
import { registerWorkspaceTasks } from '../lib/workspace-tasks.mjs';
import { runCheck } from '../lib/workspace-checks.mjs';
import { scopedConflict } from '../lib/workspace-scheduler.mjs';
import { registerConfigRoute } from '../lib/settings-route.mjs';
import { normalizeConfig } from '../lib/settings.mjs';
function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
}
async function fixture(t, options = {}) {
    const cwd = await mkdtemp(join(tmpdir(), 'pstack-tasks-'));
    // Unload like the host before removing the workspace. Scheduled refreshes
    // otherwise recreate the task store during or after recursive cleanup.
    const disposers = [];
    const unload = async () => { for (const dispose of disposers.splice(0).reverse())
        await dispose(); };
    t.after(async () => {
        try {
            await unload();
        }
        finally {
            await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
        }
    });
    const calls = [], definitions = new Map(), agents = new Map(), states = new Map();
    const session = (id, path = cwd) => ({ id, header: { cwd: path, agentPreset: 'fixture' }, active: id === 'root', events: [],
        append(type, data) { this.active = true; this.events.push({ type, data }); }, snapshotEvents() { return this.events; } });
    const root = { session: session('root') };
    agents.set('root', root);
    states.set('root', { running: false, queue: [], pendingInput: [] });
    let count = 0;
    const controller = {
        async create(request) {
            calls.push(['create', request]);
            if (options.fail === 'session')
                throw new Error('session failed');
            const sessionId = `child-${++count}`;
            agents.set(sessionId, { session: session(sessionId, request.cwd), inject() { },
                ctx: { get: (name) => name === 'tools' ? { restrict: () => () => { } } : undefined } });
            states.set(sessionId, { running: true, queue: [], pendingInput: [] });
            return { sessionId };
        },
        async resolveAgent(id) { return agents.has(id) ? { agent: agents.get(id) } : { error: { message: 'session missing' } }; },
        async prompt(request) { calls.push(['prompt', request]); if (options.fail === 'prompt')
            throw new Error('prompt rejected'); return { accepted: true }; },
        async state({ sessionId }) { return states.get(sessionId); },
        async wait(request) { calls.push(['wait', request]); const state = states.get(request.sessionId); return { reason: state.pendingInput.length ? 'input-required' : state.running ? 'timeout' : 'idle', state, output: { records: [], truncated: false } }; },
        async cancel(request) { calls.push(['cancel', request]); states.set(request.sessionId, { running: false, queue: [], pendingInput: [] }); return { accepted: true }; },
    };
    const roots = new WeakMap();
    const services = {
        workingDirectory: { get: (session) => roots.get(session) ?? session.header.cwd },
        sessionController: controller,
        sessions: { get: (id) => agents.get(id)?.session, flush: async () => { } },
        tools: { register(definition, options) { definitions.set(definition.name, { definition, options, argumentCount: arguments.length }); } },
    };
    const deferredServices = {};
    for (const name of options.deferServices ?? []) {
        deferredServices[name] = services[name];
        delete services[name];
    }
    const hooks = new Map();
    const ctx = { get: (name) => services[name], effect(setup) { disposers.push(setup()); }, on: (key, fn) => hooks.set(key, fn), hooks };
    const runtime = { enabled: true, snapshotRoot: join(cwd, '.pstack', 'test-snapshots'),
        isActive: (session) => session.active, execution: () => ({ participants: [] }) };
    const settings = normalizeConfig({ teamRiskReview: options.tiered, teamDeliveryMode: options.owner ? 'owner' : 'legacy', teamATDD: options.atdd, teamBusiness: options.business, teamWorkspace: options.isolated ? 'git' : 'shared', teamElastic: options.elastic, teamMaxWorkers: options.maxWorkers, persistentTeam: options.team, taskConcurrency: options.concurrency ?? 2 });
    const make = () => registerWorkspaceTasks(ctx, settings, runtime);
    const tasks = make();
    // Most scenarios need the worker after startup. Only poll starting tasks,
    // never turn queued snapshots into an implicit wait for a previous worker.
    async function started(result, service = tasks) {
        let task = await result;
        const deadline = Date.now() + 3000;
        while (task.status === 'starting') {
            assert.ok(Date.now() < deadline, `startup timed out for ${task.id}`);
            await new Promise(resolve => setTimeout(resolve, 5));
            task = await service.get(root, task.id);
        }
        return task;
    }
    const start = (...args) => started(tasks.create(root, ...args));
    return { tasks, make, unload, root, started, start, ctx, runtime, settings, services, deferredServices, calls, definitions, agents, states, cwd };
}
function finishChild(f, task, verdict = 'VERIFIED', report = 'PASS') {
    const session = f.agents.get(task.sessionId).session;
    session.append('turn/start', {});
    if (verdict) {
        session.append('tool/call', { callId: 'audit', name: 'pstack_closeout' });
        session.append('tool/result', { message: { source: { callId: 'audit' },
                content: [{ type: 'text', text: JSON.stringify({ verdict }) }] } });
    }
    session.append('assistant/message', { message: { content: [{ type: 'text', text: report }] } });
    session.append('turn/end', { reason: { kind: 'completed' } });
}
const taskArgs = { title: 'Implement thing', prompt: 'Edit source and test.', writeScopes: ['lib'] };
test('tools default off, durable opt-in, safe identities and unknown sessions', async (t) => {
    const f = await fixture(t);
    assert.equal(f.definitions.size, 11);
    for (const { definition, argumentCount } of f.definitions.values()) {
        assert.equal(typeof definition.output.schema.type, 'string');
        assert.equal(argumentCount, 2);
    }
    assert.equal(await f.tasks.isEnabled('root'), false);
    for (const { definition } of f.definitions.values()) {
        await assert.rejects(definition.execute({}, { agent: f.root }), /Task tools require/);
    }
    assert.equal(await f.tasks.setEnabled('unknown', true), null);
    assert.equal(await f.tasks.setEnabled('../escape', true), null);
    assert.equal(await f.tasks.setEnabled('root', true), true);
    assert.equal(await f.make().isEnabled('root'), true);
    const data = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    assert.equal(data.version, 1);
    assert.equal(data.nextId, 1);
    assert.equal(f.tasks.visible(f.root), true);
    f.root.session.active = false;
    assert.equal(f.tasks.visible(f.root), false);
    await assert.rejects(f.tasks.list(f.root), /Task tools require/);
});
test('late optional services enable already registered task tools dynamically', async (t) => {
    const f = await fixture(t, { deferServices: ['sessionController', 'sessions'] });
    assert.deepEqual([...f.definitions.keys()], ['pstack_route', 'pstack_clarify', 'pstack_work', 'pstack_check', ...['parallel', 'create', 'control', 'output', 'status', 'batch'].map(name => `pstack_task_${name}`), 'pstack_resource']);
    assert.equal(f.tasks.enabled, false);
    assert.equal(f.tasks.visible(f.root), false);
    for (const { definition } of f.definitions.values()) {
        await assert.rejects(definition.execute({}, { agent: f.root }), /Task tools require/);
    }
    Object.assign(f.services, f.deferredServices);
    let directoryReads = 0;
    f.services.workingDirectory = { get(session) { directoryReads++; return session.header.cwd; } };
    assert.equal(f.tasks.enabled, true);
    assert.equal(f.tasks.visible(f.root), false);
    assert.equal(await f.tasks.setEnabled('root', true), true);
    assert.equal(await f.tasks.isEnabled('root'), true);
    assert.equal(f.tasks.visible(f.root), true);
    assert.ok(directoryReads > 0);
    f.root.session.append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: taskArgs.prompt }] });
    const task = await f.definitions.get('pstack_task_create').definition.execute({}, { agent: f.root });
    assert.equal(task.status, 'starting');
    assert.equal((await f.started(task)).status, 'running');
    delete f.services.sessionController.wait;
    assert.equal(f.tasks.enabled, false);
    assert.equal(f.tasks.visible(f.root), false);
    for (const { definition } of f.definitions.values()) {
        await assert.rejects(definition.execute({}, { agent: f.root }), /Task tools require/);
    }
    f.services.sessionController.wait = async () => { };
    assert.equal(f.tasks.enabled, true);
    assert.equal(f.tasks.visible(f.root), true);
});
test('unavailable reasons identify missing services without exposing diagnostics', async (t) => {
    const f = await fixture(t);
    assert.equal(f.tasks.unavailableReason(), null);
    delete f.services.sessionController.wait;
    const reason = f.tasks.unavailableReason();
    assert.ok(reason);
    assert.match(reason, /session controller unavailable/);
    await assert.rejects(f.tasks.list(f.root), error => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /^Task tools require an active root \/pstack session/);
        assert.ok(error.message.endsWith(reason));
        assert.doesNotMatch(error.message, /missingMethods|sessionId|treeCwd/);
        assert.ok(!error.message.includes(f.cwd));
        return true;
    });
    delete f.services.sessionController.wait;
    assert.match(f.tasks.unavailableReason() ?? "", /session controller unavailable/);
    f.runtime.enabled = false;
    assert.match(f.tasks.unavailableReason() ?? "", /pstack runtime unavailable/);
});
test('HTTP task mode reports the missing controller prerequisite with 503', async (t) => {
    const f = await fixture(t, { deferServices: ['sessionController'] }), mounts = [];
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, undefined, f.tasks);
    let status, value = {};
    await mounts[0].handler({ url: '/api/dsh-pstack/task-mode', method: 'POST',
        async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ session: 'root', enabled: true })); } }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
    assert.equal(status, 503);
    assert.deepEqual(value, { ok: false, reason: f.tasks.unavailableReason() });
    assert.match(required(value.reason), /session controller unavailable/);
    assert.equal(await f.tasks.isEnabled('root'), false);
});
test('new workers join the parent native workspace before their first prompt', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const attached = [];
    const workspace = { defaultEnvironmentId: 'root-environment', sessionIds: ['root'], async attachSession(id) {
            assert.equal(f.calls.some(([method]) => method === 'prompt'), false);
            attached.push(id);
        } };
    f.services.workspaceRegistry = {
        environments: { mainDirectory: (id) => {
                assert.equal(id, workspace.defaultEnvironmentId);
                return f.cwd;
            } },
        list: () => [workspace],
    };
    const task = await f.start(taskArgs);
    assert.equal(task.status, 'running');
    assert.deepEqual(attached, [task.sessionId]);
});
test('workers do not join a workspace by path alone or switch out of a worktree', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const attachSession = async () => assert.fail('unexpected workspace change');
    const main = join(f.cwd, 'main');
    f.services.workspaceRegistry = {
        environments: { mainDirectory: (id) => id === 'root-environment' ? main : f.cwd },
        list: () => [
            { defaultEnvironmentId: 'other-environment', sessionIds: ['other'], attachSession },
            { defaultEnvironmentId: 'root-environment', sessionIds: ['root'], attachSession },
        ],
    };
    assert.equal((await f.start(taskArgs)).status, 'running');
    assert.deepEqual(f.calls[0], ['create', { cwd: f.cwd, agentPreset: 'fixture' }]);
});
test('concurrency, base resolution, marker, brief, completion and queue scheduling', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const [a, b, c] = await Promise.all([1, 2, 3].map(i => f.start({ ...taskArgs, writeScopes: ['lib/' + i] })));
    assert.equal(a.status, 'running');
    assert.equal(b.status, 'running');
    assert.equal(c.status, 'queued');
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 2);
    assert.deepEqual(f.calls[0], ['create', { cwd: f.cwd, agentPreset: 'fixture' }]);
    const marker = JSON.parse(await readFile(join(f.cwd, '.pstack/task-sessions', a.sessionId + '.json'), 'utf8'));
    assert.equal(marker.coordinatorSessionId, 'root');
    assert.equal(marker.taskId, a.id);
    assert.equal(marker.cwd, f.cwd);
    assert.equal(f.tasks.visible(f.root), true);
    assert.equal(f.tasks.visible(f.agents.get(a.sessionId)), false);
    await assert.rejects(f.make().setEnabled(a.sessionId, true), /coordinator/);
    await assert.rejects(f.tasks.create(f.agents.get(a.sessionId), taskArgs), /Task tools require/);
    const prompt = required(f.calls.find(call => call[0] === 'prompt' && call[1].sessionId === a.sessionId))[1];
    assert.equal(prompt.mode, 'queue');
    assert.equal(prompt.sessionId, a.sessionId);
    assert.ok(prompt.requestId);
    assert.match(prompt.content[0].text, /pstack_implement/);
    assert.match(prompt.content[0].text, /pstack_verify.*pstack_closeout/);
    assert.match(prompt.content[0].text, /Never stage, commit/);
    f.states.set(a.sessionId, { running: false, queue: [], pendingInput: [] });
    finishChild(f, a);
    const done = await f.tasks.wait(f.root, { taskId: a.id, timeoutSeconds: 0 });
    assert.equal(done.status, 'completed');
    assert.equal((await f.started(f.tasks.get(f.root, c.id))).status, 'running');
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 3);
    assert.equal((await f.tasks.list(f.root)).length, 3);
});
test('wait detects input, cancel retains metadata and resumes queued tasks', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs), b = await f.start(taskArgs);
    f.states.set(a.sessionId, { running: true, queue: [], pendingInput: ['approval'] });
    assert.equal((await f.tasks.wait(f.root, { taskId: a.id, timeoutSeconds: 1 })).status, 'waiting');
    assert.equal(required(f.calls.find(call => call[0] === 'wait'))[1].timeoutMs, 1000);
    const control = f.definitions.get('pstack_task_control').definition;
    await assert.rejects(control.execute({ taskId: a.id }, { agent: f.root }), /Expected retry or cancel/);
    assert.equal((await control.execute({ taskId: a.id, action: 'cancel' }, { agent: f.root })).status, 'cancelled');
    assert.equal((await f.started(f.tasks.get(f.root, b.id))).status, 'running');
    assert.deepEqual(required(f.calls.find(call => call[0] === 'cancel'))[1], { sessionId: a.sessionId });
    await assert.rejects(f.tasks.get(f.root, 'missing'), /Unknown task/);
});
for (const failure of ['session', 'prompt'])
    test(`failed ${failure} startup persists failure`, async (t) => {
        const f = await fixture(t, { fail: failure });
        await f.tasks.setEnabled('root', true);
        const task = await f.start(taskArgs);
        assert.equal(task.status, 'failed');
        assert.match(task.error, new RegExp(failure));
        assert.equal((await f.make().get(f.root, task.id)).status, 'failed');
    });
test('worker markers, subagents and invalid scope are excluded', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    f.root.session.header.origin = 'subagent';
    assert.equal(f.tasks.visible(f.root), false);
    await assert.rejects(f.start(taskArgs), /Task tools require/);
    delete f.root.session.header.origin;
    await assert.rejects(f.start({ ...taskArgs, writeScopes: ['../escape'] }), /relative paths/);
    await writeFile(join(f.cwd, '.pstack/task-session.json'), '{}');
    assert.equal(f.tasks.visible(f.root), false);
    await assert.rejects(f.tasks.setEnabled('root', true), /coordinator/);
});
test('HTTP task mode contract, authenticated mounts and mode fallback', async (t) => {
    const f = await fixture(t), mounts = [];
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, undefined, f.tasks);
    assert.ok(mounts.every(mount => mount.auth === 'required'));
    const request = async (url, body = undefined, method = 'POST') => {
        let status, value = {};
        await mounts[0].handler({ url, method, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
        return { status, value };
    };
    assert.equal((await request('/api/dsh-pstack/task-mode', {})).status, 400);
    assert.equal((await request('/api/dsh-pstack/task-mode', { session: 'missing', enabled: true })).status, 404);
    const result = await request('/api/dsh-pstack/task-mode', { session: 'root', enabled: true });
    assert.deepEqual(result, { status: 200, value: { ok: true, session: 'root', taskMode: true } });
    assert.equal((await request('/api/dsh-pstack/mode?session=root', undefined, 'GET')).value.taskMode, true);
    assert.equal((await request('/api/dsh-pstack/mode', undefined, 'GET')).value.taskMode, false);
    assert.equal((await request('/api/dsh-pstack/task-mode', { session: 'root', enabled: false, excess: 'x'.repeat(5000) })).status, 413);
});
test('restart observes child failures and missing services hide tools', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const task = await f.start(taskArgs);
    f.states.set(task.sessionId, { running: false, queue: [], pendingInput: [] });
    f.agents.get(task.sessionId).session.events.push({ type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'model failed' } } } });
    const restored = await f.make().get(f.root, task.id);
    assert.equal(restored.status, 'failed');
    assert.equal(restored.error, 'model failed');
    delete f.services.sessionController.wait;
    const unavailable = f.make();
    assert.equal(unavailable.enabled, false);
    assert.equal(unavailable.visible(f.root), false);
});
test('tree cap and queued cancellation preserve session isolation', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    for (let i = 0; i < 32; i++)
        await f.start(taskArgs);
    await assert.rejects(f.start(taskArgs), /at most 32/);
    assert.equal((await f.tasks.cancel(f.root, 'task-2')).status, 'cancelled');
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
    assert.equal(f.calls.filter(call => call[0] === 'cancel').length, 0);
});
test('wait remains bounded when a state provider ignores cancellation', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const task = await f.start(taskArgs);
    f.services.sessionController.state = () => new Promise(() => { });
    const start = Date.now();
    const result = await f.tasks.wait(f.root, { taskId: task.id, timeoutSeconds: 0 });
    assert.equal(result.id, task.id);
    assert.ok(Date.now() - start < 1800);
});
test('observation failures cancel and confirm quiescence before releasing and replacing', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start({ ...taskArgs, writeScopes: ['module-a'], resourcePools: [{ name: 'board', candidates: ['board-A'] }] });
    const b = await f.start({ ...taskArgs, writeScopes: ['module-b'] });
    assert.equal(b.status, 'queued');
    const agent = f.agents.get(a.sessionId);
    const lease = await f.definitions.get('pstack_resource').definition.execute({ action: 'acquire', timeoutSeconds: 2 }, { agent });
    assert.equal(lease.status, 'acquired');
    assert.equal((await f.tasks.get(f.root, a.id)).resource.state, 'held');
    // Time out exactly the failure threshold, then report an idle child.
    const state = f.services.sessionController.state;
    let reads = 0;
    f.services.sessionController.state = ({ sessionId }) => {
        if (sessionId !== a.sessionId)
            return state({ sessionId });
        return ++reads <= 3 ? new Promise(() => { }) : { running: false, queue: [], pendingInput: [] };
    };
    // Below the threshold the queued replacement must not be dispatched.
    assert.equal((await f.tasks.get(f.root, a.id)).status, 'running');
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
    assert.equal((await f.tasks.get(f.root, b.id)).status, 'queued');
    // The threshold failure cancels, confirms quiescence, then releases the lease.
    const failed = await f.tasks.get(f.root, a.id);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /cancelled and confirmed quiescent/);
    assert.equal(f.calls.filter(call => call[0] === 'cancel').length, 1);
    assert.deepEqual(f.calls.filter(call => call[0] === 'cancel')[0][1], { sessionId: a.sessionId });
    assert.equal((await f.tasks.get(f.root, a.id)).resource.state, 'reclaimed');
    // Replacement only dispatches after quiescence.
    assert.equal((await f.started(f.tasks.get(f.root, b.id))).status, 'running');
});
test('a rejected cancellation keeps the task live and its lease held', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const task = await f.start({ ...taskArgs, writeScopes: ['module-0'], resourcePools: [{ name: 'board', candidates: ['board-A'] }] });
    const agent = f.agents.get(task.sessionId);
    const lease = await f.definitions.get('pstack_resource').definition.execute({ action: 'acquire', timeoutSeconds: 2 }, { agent });
    assert.equal(lease.status, 'acquired');
    assert.equal((await f.tasks.get(f.root, task.id)).resource.state, 'held');
    const state = f.services.sessionController.state;
    f.services.sessionController.state = ({ sessionId }) => sessionId === task.sessionId ? new Promise(() => { }) : state({ sessionId });
    f.services.sessionController.cancel = async (request) => { f.calls.push(['cancel', request]); return { accepted: false }; };
    let observed;
    for (let i = 0; i < 3; i++)
        observed = await f.tasks.get(f.root, task.id);
    assert.equal(observed.status, 'running');
    assert.match(observed.error, /rejected cancellation/);
    assert.equal(f.calls.filter(call => call[0] === 'cancel').length, 1);
    assert.equal((await f.tasks.get(f.root, task.id)).resource.state, 'held');
    assert.equal((await f.tasks.taskSwitchLock('root')).locked, true);
    await assert.rejects(f.tasks.setEnabled('root', false), { code: 'PSTACK_TASK_MODE_LOCKED' });
});
test('an accepted cancellation without confirmed quiescence keeps the task live and its lease held', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const task = await f.start({ ...taskArgs, writeScopes: ['module-0'], resourcePools: [{ name: 'board', candidates: ['board-A'] }] });
    const agent = f.agents.get(task.sessionId);
    const lease = await f.definitions.get('pstack_resource').definition.execute({ action: 'acquire', timeoutSeconds: 2 }, { agent });
    assert.equal(lease.status, 'acquired');
    assert.equal((await f.tasks.get(f.root, task.id)).resource.state, 'held');
    // Time out observations, then accept cancel but keep reporting a busy child.
    const state = f.services.sessionController.state;
    let reads = 0;
    f.services.sessionController.state = ({ sessionId }) => {
        if (sessionId !== task.sessionId)
            return state({ sessionId });
        return ++reads <= 3 ? new Promise(() => { }) : { running: true, queue: [], pendingInput: [] };
    };
    let observed;
    for (let i = 0; i < 3; i++)
        observed = await f.tasks.get(f.root, task.id);
    assert.equal(observed.status, 'running');
    assert.match(observed.error, /timed out/);
    assert.equal(f.calls.filter(call => call[0] === 'cancel').length, 1);
    assert.equal((await f.tasks.get(f.root, task.id)).resource.state, 'held');
    assert.equal((await f.tasks.taskSwitchLock('root')).locked, true);
    await assert.rejects(f.tasks.setEnabled('root', false), { code: 'PSTACK_TASK_MODE_LOCKED' });
});
test('a root turn/end aborted cancels every unfinished task without scheduling replacements', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start({ ...taskArgs, writeScopes: ['module-a'] });
    const b = await f.start({ ...taskArgs, writeScopes: ['module-b'] });
    assert.equal(a.status, 'running');
    assert.equal(b.status, 'queued');
    const creates = f.calls.filter(call => call[0] === 'create').length;
    assert.equal(creates, 1);
    // A normal completed turn must not cancel tasks.
    f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal((await f.tasks.get(f.root, a.id)).status, 'running');
    assert.equal((await f.tasks.get(f.root, b.id)).status, 'queued');
    assert.equal(f.calls.filter(call => call[0] === 'cancel').length, 0);
    // The root stop button aborts the turn; the cascade runs asynchronously.
    f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    const file = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const deadline = Date.now() + 2000;
    let statuses = [];
    while (Date.now() < deadline) {
        const data = JSON.parse(await readFile(file, 'utf8'));
        statuses = data.tasks.map((task) => task.status);
        if (statuses.every((status) => status === 'cancelled'))
            break;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.deepEqual(statuses, ['cancelled', 'cancelled']);
    // Active child cancellation is requested; the queued task is never scheduled.
    assert.ok(f.calls.some(call => call[0] === 'cancel' && call[1].sessionId === a.sessionId));
    assert.equal(f.calls.filter(call => call[0] === 'create').length, creates);
    assert.equal(f.calls.filter(call => call[0] === 'prompt').length, 1);
    assert.equal((await f.tasks.taskSwitchLock('root')).locked, false);
});
test('an in-flight refresh observing a finishing worker cannot dispatch queued work after Stop', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start({ ...taskArgs, writeScopes: ['module-a'] });
    const b = await f.start({ ...taskArgs, writeScopes: ['module-b'] });
    assert.equal(a.status, 'running');
    assert.equal(b.status, 'queued');
    const creates = f.calls.filter(call => call[0] === 'create').length;
    const prompts = f.calls.filter(call => call[0] === 'prompt').length;
    assert.equal(creates, 1);
    // The worker is idle and carries a valid delivery receipt, so a refresh that
    // observes it would complete it and then schedule the queued replacement.
    f.states.set(a.sessionId, { running: false, queue: [], pendingInput: [] });
    finishChild(f, a);
    // Hold the coordinator lock inside the refresh's observation of the worker.
    const realState = f.services.sessionController.state;
    let releaseObserve;
    const observeGate = new Promise(resolve => { releaseObserve = resolve; });
    f.services.sessionController.state = ({ sessionId }) => sessionId === a.sessionId ? observeGate.then(() => realState({ sessionId })) : realState({ sessionId });
    const inFlight = f.tasks.list(f.root);
    await new Promise(resolve => setTimeout(resolve, 20));
    // Stop arrives while the refresh still owns the coordinator lock.
    f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    required(releaseObserve)();
    await inFlight;
    // Let the queued abort cascade settle and mark the queued task cancelled.
    const file = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
        const data = JSON.parse(await readFile(file, 'utf8'));
        if (data.tasks.some((task) => task.status === 'cancelled') && !data.tasks.some((task) => task.status === 'queued'))
            break;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    // The queued replacement was never created or prompted.
    assert.equal(f.calls.filter(call => call[0] === 'create').length, creates);
    assert.equal(f.calls.filter(call => call[0] === 'prompt').length, prompts);
    // The abort marker clears once the cascade settles, so a later normal turn
    // can still schedule new work.
    const c = await f.start({ ...taskArgs, writeScopes: ['module-c'] });
    assert.equal(c.status, 'running');
});
test('Stop cancels concurrent launches and leaves queued replacements unstarted', { timeout: 4000 }, async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    const start = (scope) => f.start({ ...taskArgs, writeScopes: [scope] });
    const a = await start('a'), b = await start('b');
    for (const scope of ['c', 'd', 'e'])
        assert.equal((await start(scope)).status, 'queued');
    for (const task of [a, b]) {
        f.states.get(task.sessionId).running = false;
        finishChild(f, task);
    }
    const controller = f.services.sessionController, create = controller.create;
    const gate = deferred();
    let launches = 0;
    controller.create = async (request) => {
        launches++;
        await gate.promise;
        return create(request);
    };
    const listed = await f.tasks.list(f.root);
    assert.deepEqual(listed.map((t) => t.status), ['completed', 'completed', 'starting', 'starting', 'queued']);
    assert.equal(launches, 2);
    f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    gate.resolve();
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && f.calls.filter(([name]) => name === 'cancel').length < 2) {
        await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.deepEqual((await f.tasks.list(f.root)).map((t) => t.status), ['completed', 'completed', 'cancelled', 'cancelled', 'cancelled']);
    assert.equal(launches, 2);
    assert.equal(f.calls.filter(([name]) => name === 'prompt').length, 2);
    assert.deepEqual(f.calls.filter(([name]) => name === 'cancel').map(([, req]) => req.sessionId).sort(), ['child-3', 'child-4']);
});
test('a refresh before Stop cannot finalize an unprompted child the cascade must cancel', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    // Hold start() after the child identity is persisted but before prompting, so
    // the task is LIVE ('starting') with a child that has never been prompted.
    let releaseFlush, entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { releaseFlush = resolve; });
    f.services.sessions.flush = async () => { entered(); await gate; };
    const creating = f.tasks.create(f.root, taskArgs);
    await ready;
    // The child exists but has not been prompted; report it idle/unprompted.
    const file = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const task = JSON.parse(await readFile(file, 'utf8')).tasks[0];
    assert.equal(task.status, 'starting');
    assert.ok(task.sessionId);
    f.states.set(task.sessionId, { running: false, queue: [], pendingInput: [] });
    // The host is still flushing. Status is available but cannot retire
    // this child from an idle snapshot until startup completes.
    const observed = await f.tasks.list(f.root);
    assert.equal(observed[0].status, 'starting');
    f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    required(releaseFlush)();
    await creating;
    // Let the abort cascade settle and cancel the created child.
    const deadline = Date.now() + 2000;
    let statuses = [];
    while (Date.now() < deadline) {
        const data = JSON.parse(await readFile(file, 'utf8'));
        statuses = data.tasks.map((item) => item.status);
        if (statuses.every((status) => status === 'cancelled'))
            break;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.deepEqual(statuses, ['cancelled']);
    // Cancellation of the created child is requested exactly once, and the child
    // was never prompted after Stop.
    assert.equal(f.calls.filter(call => call[0] === 'cancel' && call[1].sessionId === task.sessionId).length, 1);
    assert.equal(f.calls.filter(call => call[0] === 'prompt').length, 0);
});
test('abort cascade drops a live starting task that never created a child', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    // Simulate a crash that persisted 'starting' before a child was created.
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const data = JSON.parse(await readFile(path, 'utf8'));
    data.tasks.push({ id: 'task-1', status: 'starting', title: 'orphan', prompt: 'x',
        shared: true, writeScopes: ['module-a'], createdAt: Date.now(), updatedAt: Date.now() });
    await writeFile(path, JSON.stringify(data));
    f.make();
    f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    const deadline = Date.now() + 2000;
    let status;
    while (Date.now() < deadline) {
        const persisted = JSON.parse(await readFile(path, 'utf8'));
        status = persisted.tasks[0]?.status;
        if (status === 'cancelled')
            break;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(status, 'cancelled');
    // No child exists, so neither a cancellation nor a replacement is requested.
    assert.equal(f.calls.filter(call => call[0] === 'cancel').length, 0);
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 0);
});
// A later normal turn schedules once the abort cascade has cleared its marker.
// Retry (and retire any task queued while the marker was still set) so the
// assertion is deterministic instead of racing the async cascade.
async function startFresh(f, scope) {
    const deadline = Date.now() + 3000;
    let task;
    while (Date.now() < deadline) {
        task = await f.start({ ...taskArgs, writeScopes: [scope] });
        if (task.status === 'running')
            return task;
        if (task.status !== 'queued')
            break;
        await f.tasks.cancel(f.root, task.id);
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    return task;
}
for (const phase of ['create', 'resolve', 'flush', 'prompt']) {
    test(`Stop during a stalled ${phase} releases the lock, cancels the child and lets a new turn schedule`, { timeout: 6000 }, async (t) => {
        const f = await fixture(t, { concurrency: 1 });
        await f.tasks.setEnabled('root', true);
        let release, entered;
        const ready = new Promise(resolve => { entered = resolve; });
        const gate = new Promise(resolve => { release = () => resolve(); });
        // Hold the target startup wait in flight so it cannot resolve on its own.
        if (phase === 'create') {
            const real = f.services.sessionController.create;
            f.services.sessionController.create = async (request) => { entered(); await gate; return real(request); };
        }
        else if (phase === 'resolve') {
            const real = f.services.sessionController.resolveAgent;
            f.services.sessionController.resolveAgent = async (id) => { entered(); await gate; return real(id); };
        }
        else if (phase === 'flush') {
            f.services.sessions.flush = async () => { entered(); await gate; };
        }
        else {
            // Record the prompt launch immediately so "no further prompt" is verifiable.
            f.services.sessionController.prompt = (request) => {
                f.calls.push(['prompt', request]);
                entered();
                return gate.then(() => ({ accepted: true }));
            };
        }
        const creating = f.tasks.create(f.root, taskArgs);
        await ready;
        // Stop while the startup wait is still in flight.
        f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
        // Cancellation must settle before the host responds.
        const created = await creating;
        assert.equal(created.status, 'starting');
        assert.equal((await f.tasks.get(f.root, created.id)).status, 'cancelled');
        // No further prompt is launched after Stop.
        const prompts = f.calls.filter(call => call[0] === 'prompt').length;
        assert.equal(prompts, phase === 'prompt' ? 1 : 0);
        // Release the gate: a late create resolves, or the cascade finishes the rest.
        required(release)();
        // The child must be cancelled (late create, or the cascade for advertised
        // children) and never orphaned; the prompt count must not grow.
        const settle = Date.now() + 2000;
        let childCancel = null;
        while (Date.now() < settle) {
            childCancel = f.calls.find(call => call[0] === 'cancel' && /^child-/.test(call[1]?.sessionId ?? ''));
            if (childCancel)
                break;
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.ok(childCancel, `${phase}: the child must be cancelled, not orphaned`);
        assert.equal(f.calls.filter(call => call[0] === 'prompt').length, prompts);
        // A new turn can schedule normally once the cascade clears the marker.
        const fresh = await startFresh(f, 'fresh-' + phase);
        assert.equal(required(fresh).status, 'running');
    });
}
test('a create resolving in the same turn as Stop cancels its child and leaves no orphan', { timeout: 6000 }, async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    // Stop before the startup continuation can attach the child identity.
    const realCreate = f.services.sessionController.create;
    f.services.sessionController.create = async (request) => {
        const created = await realCreate(request);
        queueMicrotask(() => f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } }));
        return created;
    };
    const task = await f.start(taskArgs);
    assert.equal(task.status, 'cancelled');
    const settle = Date.now() + 2000;
    let cancel;
    while (Date.now() < settle) {
        cancel = f.calls.find(call => call[0] === 'cancel' && /^child-/.test(call[1]?.sessionId ?? ''));
        if (cancel)
            break;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(cancel, 'the child resolved in the same turn must be cancelled, not orphaned');
    const state = f.states.get(cancel[1].sessionId);
    assert.equal(state.running, false);
    assert.equal(state.queue.length, 0);
    assert.equal(state.pendingInput.length, 0);
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
});
for (const stop of ['root', 'explicit'])
    test(`${stop} cancellation frees a stalled prompt slot, fences writes and handles late admission`, { timeout: 6000 }, async (t) => {
        const f = await fixture(t, { concurrency: 1 });
        await f.tasks.setEnabled('root', true);
        const gate = deferred(), entered = deferred();
        const controller = f.services.sessionController;
        const prompt = controller.prompt;
        controller.prompt = async (request) => {
            entered.resolve(request.sessionId);
            await gate.promise; // deliberately ignore AbortSignal
            f.states.get(request.sessionId).running = true;
            return { accepted: true };
        };
        const task = await f.tasks.create(f.root, { ...taskArgs, preemptiveFiles: ['lib'] });
        const child = await entered.promise;
        const agent = f.agents.get(child);
        if (stop === 'root')
            f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
        else
            await f.tasks.cancel(f.root, task.id);
        assert.equal((await f.tasks.get(f.root, task.id)).status, 'cancelled');
        assert.equal(f.states.get(child).running, false);
        assert.equal(f.calls.filter(([name]) => name === 'cancel').length, 1);
        assert.ok(f.tasks.writeDenial(agent.session, f.cwd, { path: 'lib' }));
        await assert.rejects(f.definitions.get('pstack_resource').definition.execute({ action: 'acquire' }, { agent }), /No active assignment/);
        controller.prompt = prompt;
        const fresh = await f.start(taskArgs);
        assert.equal(fresh.status, 'running');
        const cancelled = deferred();
        const cancel = controller.cancel;
        controller.cancel = async (request) => {
            cancelled.resolve(request.sessionId);
            if (stop === 'explicit')
                throw new Error('cancellation rejected');
            return cancel(request);
        };
        gate.resolve();
        assert.equal(await cancelled.promise, child);
        const late = await f.tasks.get(f.root, task.id);
        if (stop === 'explicit') {
            assert.equal(late.status, 'cancelling');
            assert.match(late.error, /cancellation rejected/);
            assert.equal(late.sessionId, child);
            assert.equal(f.states.get(child).running, true);
            controller.cancel = cancel;
            assert.equal((await f.tasks.cancel(f.root, task.id)).status, 'cancelled');
        }
        else
            assert.equal(late.status, 'cancelled');
        assert.equal(f.states.get(child).running, false);
        assert.equal((await f.tasks.get(f.root, fresh.id)).status, 'running');
    });
test('a stalled launch does not block durable intake or an independent launch', { timeout: 4000 }, async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    const gate = deferred(), entered = deferred();
    const controller = f.services.sessionController, create = controller.create;
    controller.create = async (args) => {
        controller.create = create;
        entered.resolve();
        await gate.promise;
        return create(args);
    };
    const enqueue = (args) => f.tasks.full.dispatch(f.root, args);
    const first = await enqueue(taskArgs);
    await entered.promise;
    assert.equal(first.status, 'starting');
    const second = await enqueue({ ...taskArgs, writeScopes: ['docs'] });
    assert.equal((await f.started(second)).status, 'running');
    const third = await enqueue(taskArgs);
    assert.equal(third.status, 'queued');
    const data = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    assert.deepEqual(data.tasks.map((t) => t.status), ['starting', 'running', 'queued']);
    gate.resolve();
    assert.equal((await f.started(first)).status, 'running');
});
test('a malformed worker record settles the abort cascade without an unhandled rejection', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    await mkdir(join(f.cwd, '.pstack', 'task-sessions'), { recursive: true });
    await writeFile(join(f.cwd, '.pstack', 'task-sessions', 'bad.json'), JSON.stringify({ sessionId: 'mismatch', writeScopes: 'not-an-array' }));
    const bad = { id: 'bad', header: { cwd: f.cwd } };
    const warnings = [];
    f.ctx.logger = { warn: (text) => warnings.push(text) };
    const unhandled = [];
    const onUnhandled = (error) => unhandled.push(error);
    process.on('unhandledRejection', onUnhandled);
    t.after(() => process.off('unhandledRejection', onUnhandled));
    f.ctx.hooks.get('session/event')(bad, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(unhandled.length, 0);
    assert.ok(warnings.some(text => /Invalid worker session record/.test(text)));
});
test('taskConcurrency defaults and clamps without a global taskMode', () => {
    assert.equal(normalizeConfig({}).taskConcurrency, 0);
    assert.equal(normalizeConfig({ taskConcurrency: 99 }).taskConcurrency, 8);
    assert.equal(normalizeConfig({ taskConcurrency: -2 }).taskConcurrency, 1);
    assert.equal(normalizeConfig({ taskConcurrency: 2.8 }).taskConcurrency, 2);
    assert.equal('taskMode' in normalizeConfig({ taskMode: true }), false);
});
for (const state of [{ running: true }, { queue: ['prompt'] }, { pendingInput: ['approval'] }]) {
    test(`coordinator state ${Object.keys(state)[0]} locks changes but permits same-value saves`, async (t) => {
        const f = await fixture(t);
        f.states.set('root', { running: false, queue: [], pendingInput: [], ...state });
        const lock = await f.tasks.taskSwitchLock('root');
        assert.equal(lock.locked, true);
        assert.match(lock.reason, /任务执行中/);
        assert.equal(await f.tasks.setEnabled('root', false), false);
        await assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
        assert.equal(await f.tasks.isEnabled('root'), false);
        f.states.set('root', { running: false, queue: [], pendingInput: [] });
        assert.deepEqual(await f.tasks.taskSwitchLock('root'), { locked: false, reason: '' });
        assert.equal(await f.tasks.setEnabled('root', true), true);
        f.states.set('root', { running: false, queue: [], pendingInput: [], ...state });
        assert.equal(await f.tasks.setEnabled('root', true), true);
        await assert.rejects(f.tasks.setEnabled('root', false), { code: 'PSTACK_TASK_MODE_LOCKED' });
    });
}
test('participants lock changes, missing snapshots and unknown sessions remain graceful', async (t) => {
    const f = await fixture(t);
    f.runtime.execution = () => ({ participants: [{ id: 'worker' }] });
    await assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.equal((await f.tasks.taskSwitchLock('unknown')).locked, true);
    f.runtime.execution = () => ({ participants: [] });
    f.services.sessionController.state = async () => { throw new Error('unavailable'); };
    await assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.equal((await f.tasks.taskSwitchLock('root')).locked, true);
    f.services.sessionController.state = async () => undefined;
    await assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
    f.services.sessionController.state = async () => ({ running: false, queue: [], pendingInput: [] });
    assert.equal(await f.tasks.setEnabled('root', true), true);
    await assert.rejects(f.tasks.setEnabled('root', 'true'), /enabled must be boolean/);
});
for (const status of ['queued', 'starting', 'running', 'waiting', 'cancelling', 'completed', 'failed', 'cancelled']) {
    test(`persisted ${status} tasks ${['completed', 'failed', 'cancelled'].includes(status) ? 'allow' : 'lock'} mode changes`, async (t) => {
        const f = await fixture(t);
        await f.tasks.setEnabled('root', true);
        const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
        const data = JSON.parse(await readFile(path, 'utf8'));
        data.tasks = [{ id: 'task-1', status, sessionId: 'persisted-child' }];
        data.nextId = 2;
        f.states.set('persisted-child', { running: true, queue: [], pendingInput: [] });
        await writeFile(path, JSON.stringify(data));
        const restored = f.make(), expected = !['completed', 'failed', 'cancelled'].includes(status);
        assert.equal((await restored.taskSwitchLock('root')).locked, expected);
        assert.equal(await restored.setEnabled('root', true), true);
        if (expected)
            await assert.rejects(restored.setEnabled('root', false), { code: 'PSTACK_TASK_MODE_LOCKED' });
        else
            assert.equal(await restored.setEnabled('root', false), false);
    });
}
test('task creation serializes with toggles while read-only switch snapshots bypass long operations', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    let release, entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = () => resolve(); });
    const create = f.services.sessionController.create;
    f.services.sessionController.create = async (request) => { entered(); await gate; return create(request); };
    const creating = f.tasks.create(f.root, taskArgs);
    await ready;
    const toggling = assert.rejects(f.tasks.setEnabled('root', false), { code: 'PSTACK_TASK_MODE_LOCKED' });
    // Both /mode reads must finish while the host is still creating the worker.
    assert.equal(await f.tasks.isEnabled('root'), true);
    assert.equal((await f.tasks.taskSwitchLock('root')).locked, true);
    required(release)();
    await f.started(creating);
    await toggling;
});
test('HTTP toggle rejects during a long wait instead of taking effect after completion', async (t) => {
    const f = await fixture(t), mounts = [];
    await f.tasks.setEnabled('root', true);
    const task = await f.start(taskArgs);
    let release, entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = () => resolve(); });
    f.services.sessionController.wait = async () => {
        entered();
        await gate;
        return { reason: 'idle', state: f.states.get(task.sessionId) };
    };
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.tasks);
    const waiting = f.tasks.wait(f.root, { taskId: task.id, timeoutSeconds: 120 });
    await ready;
    const bounded = async (operation) => {
        let timer;
        try {
            return await Promise.race([operation, new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new Error('Toggle queued behind the long wait')), 250);
                })]);
        }
        finally {
            clearTimeout(timer);
        }
    };
    try {
        assert.equal(await bounded(f.tasks.setEnabled('root', true)), true);
        let status, value = {};
        await bounded(mounts[0].handler({ url: '/api/dsh-pstack/task-mode', method: 'POST',
            async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ session: 'root', enabled: false })); } }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } }));
        assert.equal(status, 409);
        assert.equal(value.ok, false);
        assert.match(value.reason, /任务执行中/);
        assert.equal(await f.tasks.isEnabled('root'), true);
    }
    finally {
        f.states.set(task.sessionId, { running: false, queue: [], pendingInput: [] });
        finishChild(f, task);
        required(release)();
        await waiting;
    }
    assert.equal(await f.tasks.isEnabled('root'), true);
    assert.equal(await f.tasks.setEnabled('root', false), false);
});
test('pstack-off with cancelled history permits both switch directions through HTTP while idle', async (t) => {
    const f = await fixture(t), mounts = [];
    await f.tasks.setEnabled('root', true);
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const data = JSON.parse(await readFile(path, 'utf8'));
    data.tasks = [{ id: 'task-1', goalId: 'G-1', status: 'cancelled', mode: 'lite' }];
    data.nextId = 2;
    await writeFile(path, JSON.stringify(data));
    f.root.session.active = false;
    const runtime = registerSessionRuntime(f.ctx, f.settings, { isActive: (session) => session.active });
    const tasks = registerWorkspaceTasks(f.ctx, f.settings, runtime);
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, runtime, tasks);
    const request = async (enabled) => {
        let status, value = {};
        const get = enabled === undefined;
        await mounts[0].handler({
            method: get ? 'GET' : 'POST', url: '/api/dsh-pstack/' + (get ? 'mode?session=root' : 'task-mode'),
            async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ session: 'root', enabled })); },
        }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
        return { status, value };
    };
    assert.equal(runtime.execution('root'), null);
    for (const enabled of [false, true]) {
        const { value } = await request();
        assert.equal(value.taskMode, !enabled);
        assert.equal(value.taskSwitchLocked, false, value.taskSwitchLockedReason);
        assert.deepEqual(await request(enabled), { status: 200, value: { ok: true, session: 'root', taskMode: enabled } });
    }
    assert.equal(JSON.parse(await readFile(path, 'utf8')).tasks[0].status, 'cancelled');
    assert.equal(f.root.session.active, false);
    f.states.get('root').running = true;
    assert.equal((await request()).value.taskSwitchLocked, true);
    assert.equal((await request(false)).status, 409);
});
test('HTTP mode reports switch lock and task-mode returns conflict without changing state', async (t) => {
    const f = await fixture(t), mounts = [];
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.tasks);
    const request = async (url, body = undefined, method = 'POST') => {
        let status, value = {};
        await mounts[0].handler({ url, method, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
        return { status, value };
    };
    f.states.set('root', { running: true, queue: [], pendingInput: [] });
    const mode = await request('/api/dsh-pstack/mode?session=root', undefined, 'GET');
    assert.equal(mode.status, 200);
    assert.equal(mode.value.taskSwitchLocked, true);
    assert.match(mode.value.taskSwitchLockedReason, /任务执行中/);
    assert.deepEqual(await request('/api/dsh-pstack/task-mode', { session: 'root', enabled: true }), {
        status: 409, value: { ok: false, reason: mode.value.taskSwitchLockedReason },
    });
    assert.equal(await f.tasks.isEnabled('root'), false);
    f.states.set('root', { running: false, queue: [], pendingInput: [] });
    const idle = await request('/api/dsh-pstack/mode?session=root', undefined, 'GET');
    assert.equal(idle.value.taskSwitchLocked, false);
    assert.equal(idle.value.taskSwitchLockedReason, '');
});
test('execution snapshot errors fail closed and participants are rechecked after state reads', async (t) => {
    const f = await fixture(t);
    f.runtime.execution = () => { throw new Error('snapshot failed'); };
    await assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.equal((await f.tasks.taskSwitchLock('root')).locked, true);
    let participants = [];
    f.runtime.execution = () => ({ participants });
    f.services.sessionController.state = async () => { participants = [{ id: 'new-worker' }]; return { running: false, queue: [], pendingInput: [] }; };
    await assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.equal(await f.tasks.isEnabled('root'), false);
});
test('HTTP mode delivers a locked snapshot even when runtime execution throws', async (t) => {
    const f = await fixture(t), mounts = [];
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    f.runtime.execution = () => { throw new Error('snapshot unavailable'); };
    registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.tasks);
    let status, value = {};
    await mounts[0].handler({ url: '/api/dsh-pstack/mode?session=root', method: 'GET' }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
    assert.equal(status, 200);
    assert.equal(value.execution, null);
    assert.equal(value.taskSwitchLocked, true);
    assert.equal(value.taskSwitchLockedReason, '执行状态暂不可确认，暂不能切换多会话任务模式');
    assert.equal(value.taskMode, false);
});
test('hung root state reads are bounded, abort their signal and release the queue', async (t) => {
    const f = await fixture(t);
    let signal;
    f.services.sessionController.state = (_request, value) => { signal = value; return new Promise(() => { }); };
    const start = Date.now();
    await assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.ok(Date.now() - start < 1500);
    assert.equal(required(signal).aborted, true);
    f.services.sessionController.state = async () => ({ running: false, queue: [], pendingInput: [] });
    assert.equal(await f.tasks.setEnabled('root', true), true);
});
for (const failure of ['state', 'wait', 'timeout'])
    test(`observation ${failure} preserves live tasks until polling confirms completion`, async (t) => {
        const f = await fixture(t);
        await f.tasks.setEnabled('root', true);
        const task = await f.start(taskArgs);
        const state = f.services.sessionController.state, wait = f.services.sessionController.wait;
        if (failure === 'state')
            f.services.sessionController.state = async () => { throw new Error('read failed'); };
        if (failure === 'wait')
            f.services.sessionController.wait = async () => { throw new Error('wait failed'); };
        if (failure === 'timeout')
            f.services.sessionController.state = () => new Promise(() => { });
        const result = await f.tasks.wait(f.root, { taskId: task.id, timeoutSeconds: failure === 'wait' ? .01 : 0 });
        assert.equal(result.status, 'running');
        assert.equal((await f.tasks.taskSwitchLock('root')).locked, true);
        await assert.rejects(f.tasks.setEnabled('root', false), { code: 'PSTACK_TASK_MODE_LOCKED' });
        f.services.sessionController.state = state;
        f.services.sessionController.wait = wait;
        f.states.set(task.sessionId, { running: false, queue: [], pendingInput: [] });
        finishChild(f, task);
        assert.deepEqual(await f.tasks.taskSwitchLock('root'), { locked: false, reason: '' });
        assert.equal(await f.tasks.setEnabled('root', false), false);
    });
for (const outcome of ['rejected', 'delayed', 'timeout', 'unreadable'])
    test(`cancellation ${outcome} requires confirmed quiescence`, async (t) => {
        const f = await fixture(t);
        await f.tasks.setEnabled('root', true);
        const task = await f.start(taskArgs);
        let reads = 0;
        f.services.sessionController.cancel = async () => ({ accepted: outcome !== 'rejected' });
        if (outcome === 'delayed')
            f.services.sessionController.state = async ({ sessionId }) => {
                if (sessionId !== task.sessionId)
                    return undefined;
                return { running: ++reads < 3, queue: [], pendingInput: [] };
            };
        if (outcome === 'unreadable')
            f.services.sessionController.state = async () => { throw new Error('unreadable'); };
        if (outcome === 'delayed') {
            assert.equal((await f.tasks.cancel(f.root, task.id)).status, 'cancelled');
            assert.ok(reads >= 3);
        }
        else {
            await assert.rejects(f.tasks.cancel(f.root, task.id));
            assert.equal((await f.tasks.taskSwitchLock('root')).locked, true);
            await assert.rejects(f.tasks.setEnabled('root', false), { code: 'PSTACK_TASK_MODE_LOCKED' });
            const persisted = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
            assert.equal(persisted.tasks[0].status, 'cancelling');
        }
    });
test('concurrent cold loads share workspace resolution and retain newly created tasks', async (t) => {
    const f = await fixture(t);
    let release, entered, resolutions = 0;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = () => resolve(); });
    f.services.workingDirectory = { get: (session) => session.header.cwd,
        async ensure() { resolutions++; entered(); await gate; return f.cwd; } };
    const polling = f.tasks.isEnabled('root');
    await ready;
    const enabling = f.tasks.setEnabled('root', true);
    const snapshot = f.tasks.taskSwitchLock('root');
    required(release)();
    await Promise.all([polling, enabling, snapshot]);
    assert.equal(resolutions, 1);
    const created = await f.start(taskArgs);
    assert.equal((await f.tasks.get(f.root, created.id)).status, 'running');
    assert.equal((await f.tasks.taskSwitchLock('root')).locked, true);
});
test('failed mode persistence retains cached value and permits a real retry', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const original = await readFile(path, 'utf8');
    await rm(path);
    await mkdir(path);
    await assert.rejects(f.tasks.setEnabled('root', false));
    assert.equal(await f.tasks.isEnabled('root'), true);
    assert.deepEqual(await readdir(path), []);
    assert.equal((await readdir(join(f.cwd, '.pstack/workspace-tasks'))).filter(name => name.endsWith('.tmp')).length, 0);
    await rm(path, { recursive: true });
    await writeFile(path, original);
    assert.equal(await f.tasks.setEnabled('root', false), false);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).enabled, false);
});
test('cold load retains busy admission even when execution ends during workspace resolution', async (t) => {
    const f = await fixture(t);
    let release, entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = () => resolve(); });
    f.states.set('root', { running: true, queue: [], pendingInput: [] });
    f.services.workingDirectory = { get: (session) => session.header.cwd,
        async ensure() { entered(); await gate; return f.cwd; } };
    const toggling = assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
    await ready;
    f.states.set('root', { running: false, queue: [], pendingInput: [] });
    required(release)();
    await toggling;
    assert.equal(await f.tasks.isEnabled('root'), false);
    assert.equal(await f.tasks.setEnabled('root', true), true);
    f.services.sessionController.state = async () => { throw new Error('unknown session state'); };
    assert.equal(await f.tasks.setEnabled('unknown', true), null);
});
for (const source of ['state', 'participants'])
    test(`execution starting after prepare (${source}) leaves disk and cache unchanged`, async (t) => {
        const f = await fixture(t);
        await f.tasks.setEnabled('root', true);
        await f.tasks.setEnabled('root', false);
        const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
        const directory = join(f.cwd, '.pstack/workspace-tasks');
        let reads = 0, participants = [], prepared, targetAtCheck;
        f.runtime.execution = () => ({ participants });
        f.services.sessionController.state = async () => {
            if (++reads === 3) {
                targetAtCheck = JSON.parse(await readFile(path, 'utf8')).enabled;
                const temporary = (await readdir(directory)).find(name => name.endsWith('.tmp'));
                prepared = JSON.parse(await readFile(join(directory, required(temporary)), 'utf8')).enabled;
                if (source === 'participants')
                    participants = [{ id: 'new-worker' }];
                return { running: source === 'state', queue: [], pendingInput: [] };
            }
            return { running: false, queue: [], pendingInput: [] };
        };
        await assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
        assert.equal(reads, 3);
        assert.equal(targetAtCheck, false);
        assert.equal(prepared, true);
        assert.equal(await f.tasks.isEnabled('root'), false);
        assert.equal(JSON.parse(await readFile(path, 'utf8')).enabled, false);
        assert.equal((await readdir(directory)).filter(name => name.endsWith('.tmp')).length, 0);
        participants = [];
        assert.equal(await f.tasks.setEnabled('root', true), true);
        assert.equal(JSON.parse(await readFile(path, 'utf8')).enabled, true);
    });
test('cached live tasks reject admission before a root state read can hide concurrent completion', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const task = await f.start(taskArgs);
    assert.equal(await f.tasks.setEnabled('root', true), true);
    f.runtime.execution = () => ({ participants: [] });
    let release, entered, blockRoot = true, rootReads = 0;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = () => resolve(); });
    f.services.sessionController.state = async ({ sessionId }) => {
        if (sessionId === 'root') {
            rootReads++;
            if (blockRoot) {
                entered();
                await gate;
            }
            return { running: false, queue: [], pendingInput: [] };
        }
        return f.states.get(sessionId);
    };
    const toggling = f.tasks.setEnabled('root', false).then(value => ({ kind: 'accepted', value }), error => ({ kind: 'rejected', code: error.code }));
    // A missing cache check would enter the gated root read instead of rejecting.
    const first = await Promise.race([toggling, ready.then(() => ({ kind: 'reading-state' }))]);
    const readsAtAdmission = rootReads;
    try {
        blockRoot = false;
        f.states.set(task.sessionId, { running: false, queue: [], pendingInput: [] });
        finishChild(f, task);
        assert.deepEqual(await f.tasks.taskSwitchLock('root'), { locked: false, reason: '' });
    }
    finally {
        required(release)();
    }
    assert.deepEqual(await toggling, { kind: 'rejected', code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.equal(first.kind, 'rejected');
    assert.equal(readsAtAdmission, 0);
    assert.equal(await f.tasks.isEnabled('root'), true);
    const persisted = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    assert.equal(persisted.enabled, true);
    assert.equal(persisted.tasks[0].status, 'completed');
});
test('cold admission reserves the queue before state reads so polling cannot erase a live task', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const task = await f.start(taskArgs);
    const cold = f.make();
    let release, entered, rootReads = 0;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = () => resolve(); });
    f.runtime.execution = () => ({ participants: [] });
    f.services.sessionController.state = async ({ sessionId }) => {
        if (sessionId === 'root') {
            if (++rootReads === 1) {
                entered();
                await gate;
            }
            return { running: false, queue: [], pendingInput: [] };
        }
        return f.states.get(sessionId);
    };
    const toggling = cold.setEnabled('root', false).then(value => ({ value }), error => ({ code: error.code }));
    await ready;
    let snapshot;
    try {
        f.states.set(task.sessionId, { running: false, queue: [], pendingInput: [] });
        finishChild(f, task);
        snapshot = await cold.taskSwitchLock('root');
    }
    finally {
        required(release)();
    }
    assert.equal(snapshot.locked, true);
    assert.deepEqual(await toggling, { code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.equal(await cold.isEnabled('root'), true);
    const persisted = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    assert.equal(persisted.enabled, true);
    assert.equal(persisted.tasks[0].status, 'running');
    assert.deepEqual(await cold.taskSwitchLock('root'), { locked: false, reason: '' });
    assert.equal(await cold.isEnabled('root'), true);
});
test('arrival state rejects promptly behind an older queued operation and never applies later', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    await f.tasks.setEnabled('root', false);
    let release, entered, reads = 0, firstDone = false;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = () => resolve(); });
    f.services.sessionController.state = async () => {
        if (++reads === 1) {
            entered();
            await gate;
            return { running: true, queue: [], pendingInput: [] };
        }
        return f.states.get('root');
    };
    const first = f.tasks.setEnabled('root', true).then(value => ({ value }), error => ({ code: error.code }))
        .finally(() => { firstDone = true; });
    await ready;
    let timer;
    try {
        f.states.set('root', { running: true, queue: [], pendingInput: [] });
        const second = f.tasks.setEnabled('root', true).then(value => ({ value }), error => ({ code: error.code }));
        const result = await Promise.race([second, new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('Busy admission waited for the older operation')), 250);
            })]);
        assert.deepEqual(result, { code: 'PSTACK_TASK_MODE_LOCKED' });
        assert.equal(firstDone, false);
        assert.equal(await f.tasks.setEnabled('root', false), false);
        f.states.set('root', { running: false, queue: [], pendingInput: [] });
    }
    finally {
        clearTimeout(timer);
        required(release)();
    }
    assert.deepEqual(await first, { code: 'PSTACK_TASK_MODE_LOCKED' });
    // This queued read drains the rejected operation without changing enabled.
    f.states.set('root', { running: false, queue: [], pendingInput: [] });
    await assert.rejects(f.tasks.list(f.root), /Task tools require/);
    assert.equal(await f.tasks.isEnabled('root'), false);
    assert.equal(JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8')).enabled, false);
});
test('HTTP mode keeps an isEnabled read failure locked even if its lock retry succeeds', async (t) => {
    const f = await fixture(t), mounts = [];
    await f.tasks.setEnabled('root', true);
    const isEnabled = f.tasks.isEnabled;
    let fail = true;
    f.tasks.isEnabled = async (id) => {
        if (fail) {
            fail = false;
            throw new Error('transient mode read failure');
        }
        return isEnabled(id);
    };
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.tasks);
    const poll = async () => {
        let status, value = {};
        await mounts[0].handler({ url: '/api/dsh-pstack/mode?session=root', method: 'GET' }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
        assert.equal(status, 200);
        return value;
    };
    const unknown = await poll();
    assert.equal(unknown.taskSwitchLocked, true);
    assert.match(unknown.taskSwitchLockedReason, /状态暂不可确认/);
    const recovered = await poll();
    assert.equal(recovered.taskMode, true);
    assert.equal(recovered.taskSwitchLocked, false);
    assert.equal(recovered.taskSwitchLockedReason, '');
});
test('arrival sampling calls state synchronously before an already queued idle microtask', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    await f.tasks.setEnabled('root', false);
    let running = true, reads = 0;
    f.services.sessionController.state = () => { reads++; return { running, queue: [], pendingInput: [] }; };
    queueMicrotask(() => { running = false; });
    const toggling = f.tasks.setEnabled('root', true);
    assert.equal(reads, 1);
    await assert.rejects(toggling, { code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.equal(await f.tasks.isEnabled('root'), false);
    assert.equal(JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8')).enabled, false);
});
test('cold toggle immediately rejects behind an older refresh that completes a live task', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const task = await f.start(taskArgs), cold = f.make();
    let release, entered, firstDone = false;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = () => resolve(); });
    f.services.workingDirectory = { get: (session) => session.header.cwd,
        async ensure() { entered(); await gate; return f.cwd; } };
    const listing = cold.list(f.root).finally(() => { firstDone = true; });
    await ready;
    try {
        await assert.rejects(cold.setEnabled('root', false), { code: 'PSTACK_TASK_MODE_LOCKED' });
        assert.equal(firstDone, false);
        f.states.set(task.sessionId, { running: false, queue: [], pendingInput: [] });
        finishChild(f, task);
    }
    finally {
        required(release)();
    }
    assert.equal((await listing)[0].status, 'completed');
    assert.equal(await cold.isEnabled('root'), true);
    assert.equal(JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8')).enabled, true);
    assert.equal(await cold.setEnabled('root', false), false);
});
test('a participant arriving in the final-check microtask prevents atomic publication', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    await f.tasks.setEnabled('root', false);
    let reads = 0, queued = false;
    const participants = [];
    f.services.sessionController.state = () => { reads++; return { running: false, queue: [], pendingInput: [] }; };
    f.runtime.execution = () => {
        const snapshot = { participants: [...participants] };
        if (reads === 3 && !queued) {
            queued = true;
            queueMicrotask(() => participants.push({ id: 'just-started' }));
        }
        return snapshot;
    };
    await assert.rejects(f.tasks.setEnabled('root', true), { code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.equal(queued, true);
    assert.equal(await f.tasks.isEnabled('root'), false);
    const directory = join(f.cwd, '.pstack/workspace-tasks');
    assert.equal(JSON.parse(await readFile(join(directory, 'root.json'), 'utf8')).enabled, false);
    assert.equal((await readdir(directory)).filter(name => name.endsWith('.tmp')).length, 0);
});
test('HTTP mode locks a malformed persisted enabled value and recovers after repair', async (t) => {
    const f = await fixture(t), mounts = [];
    await f.tasks.setEnabled('root', true);
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const original = await readFile(path, 'utf8');
    await writeFile(path, JSON.stringify({ ...JSON.parse(original), enabled: 'invalid' }));
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.make());
    const request = async (url, body = undefined, method = 'GET') => {
        let status, value = {};
        await mounts[0].handler({ url, method,
            async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
        return { status, value };
    };
    const unknown = await request('/api/dsh-pstack/mode?session=root');
    assert.equal(unknown.status, 200);
    assert.equal(unknown.value.taskSwitchLocked, true);
    assert.match(unknown.value.taskSwitchLockedReason, /状态暂不可确认/);
    assert.equal((await request('/api/dsh-pstack/task-mode', { session: 'root', enabled: false }, 'POST')).status, 503);
    await writeFile(path, original);
    const recovered = await request('/api/dsh-pstack/mode?session=root');
    assert.equal(recovered.value.taskMode, true);
    assert.equal(recovered.value.taskSwitchLocked, false);
});
for (const absence of ['missing', 'undefined', 'null'])
    test(`HTTP mode locks ${absence} coordinator state and task-mode refuses changes`, async (t) => {
        const f = await fixture(t), mounts = [];
        await f.tasks.setEnabled('root', true);
        const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
        const original = await readFile(path, 'utf8');
        const state = f.services.sessionController.state;
        if (absence === 'missing')
            delete f.services.sessionController.state;
        else
            f.services.sessionController.state = () => absence === 'null' ? null : undefined;
        f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
        registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.tasks);
        const request = async (url, body = undefined, method = 'GET') => {
            let status, value = {};
            await mounts[0].handler({ url, method,
                async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
            return { status, value };
        };
        const mode = await request('/api/dsh-pstack/mode?session=root');
        assert.equal(mode.status, 200);
        assert.equal(mode.value.taskMode, absence !== 'missing');
        assert.equal(mode.value.taskSwitchLocked, true);
        assert.match(mode.value.taskSwitchLockedReason, /状态暂不可确认/);
        const toggle = await request('/api/dsh-pstack/task-mode', { session: 'root', enabled: false }, 'POST');
        assert.equal(toggle.status, absence === 'missing' ? 503 : 409);
        assert.equal(toggle.value.ok, false);
        assert.equal(await f.tasks.isEnabled('root'), true);
        assert.equal(await readFile(path, 'utf8'), original);
        f.services.sessionController.state = state;
        assert.equal((await request('/api/dsh-pstack/mode?session=root')).value.taskSwitchLocked, false);
    });
for (const [label, snapshot] of Object.entries({
    empty: {}, missingRunning: { queue: [], pendingInput: [] }, missingQueue: { running: false, pendingInput: [] },
    missingPending: { running: false, queue: [] }, invalidRunning: { running: 'false', queue: [], pendingInput: [] },
    invalidQueue: { running: false, queue: {}, pendingInput: [] }, invalidPending: { running: false, queue: [], pendingInput: '' },
}))
    test(`malformed coordinator snapshot ${label} locks HTTP mode and leaves the store unchanged`, async (t) => {
        const f = await fixture(t), mounts = [];
        await f.tasks.setEnabled('root', true);
        const path = join(f.cwd, '.pstack/workspace-tasks/root.json'), original = await readFile(path, 'utf8');
        f.services.sessionController.state = () => snapshot;
        f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
        registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.tasks);
        let status, value = {};
        const response = { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } };
        await mounts[0].handler({ url: '/api/dsh-pstack/mode?session=root', method: 'GET' }, response);
        assert.equal(status, 200);
        assert.equal(value.taskSwitchLocked, true);
        assert.match(value.taskSwitchLockedReason, /状态暂不可确认/);
        await mounts[0].handler({ url: '/api/dsh-pstack/task-mode', method: 'POST',
            async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ session: 'root', enabled: false })); } }, response);
        assert.equal(status, 409);
        assert.equal(await f.tasks.isEnabled('root'), true);
        assert.equal(await readFile(path, 'utf8'), original);
    });
for (const unavailable of ['missing', 'setEnabled', 'isEnabled', 'taskSwitchLock', 'disabled', 'resolution']) {
    test(`unavailable task capability ${unavailable} locks mode and rejects mutations`, async (t) => {
        const f = await fixture(t), mounts = [];
        await f.tasks.setEnabled('root', true);
        const path = join(f.cwd, '.pstack/workspace-tasks/root.json'), original = await readFile(path, 'utf8');
        let tasks = f.tasks;
        if (unavailable === 'missing')
            tasks = undefined;
        else if (unavailable === 'disabled')
            tasks = { ...f.tasks, enabled: false };
        else if (unavailable === 'resolution') {
            tasks = f.make();
            delete f.services.sessionController;
            delete f.services.sessions;
            assert.equal((await tasks.taskSwitchLock('root')).locked, true);
        }
        else
            tasks = { ...f.tasks, [unavailable]: undefined };
        f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
        registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, tasks);
        let status, value = {};
        const response = { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } };
        await mounts[0].handler({ url: '/api/dsh-pstack/mode?session=root', method: 'GET' }, response);
        assert.equal(status, 200);
        assert.equal(value.taskSwitchLocked, true);
        assert.equal(value.taskModeAvailable, false);
        assert.match(value.taskSwitchLockedReason, /状态暂不可确认/);
        await mounts[0].handler({ url: '/api/dsh-pstack/task-mode', method: 'POST',
            async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ session: 'root', enabled: false })); } }, response);
        assert.equal(status, 503);
        assert.equal(await f.tasks.isEnabled('root'), true);
        assert.equal(await readFile(path, 'utf8'), original);
    });
}
test('HTTP mode locks participants appearing in its final execution snapshot', async (t) => {
    const f = await fixture(t), mounts = [];
    let reads = 0;
    f.runtime.execution = () => ({ participants: ++reads < 3 ? [] : [{ id: 'new-worker' }] });
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.tasks);
    let status, value = {};
    await mounts[0].handler({ url: '/api/dsh-pstack/mode?session=root', method: 'GET' }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
    assert.equal(status, 200);
    assert.equal(reads, 3);
    assert.equal(value.execution.participants.length, 1);
    assert.equal(value.taskSwitchLocked, true);
    assert.match(value.taskSwitchLockedReason, /任务执行中/);
});
for (const [label, snapshot] of Object.entries({ missing: undefined, null: null, empty: {}, object: { participants: {} }, string: { participants: 'worker' } })) {
    test(`unavailable execution snapshot ${label} locks HTTP mode and preserves enabled state`, async (t) => {
        const f = await fixture(t), mounts = [];
        await f.tasks.setEnabled('root', true);
        const path = join(f.cwd, '.pstack/workspace-tasks/root.json'), original = await readFile(path, 'utf8');
        if (label === 'missing')
            delete f.runtime.execution;
        else
            f.runtime.execution = () => snapshot;
        f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
        registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.tasks);
        let status, value = {};
        const response = { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } };
        await mounts[0].handler({ url: '/api/dsh-pstack/mode?session=root', method: 'GET' }, response);
        assert.equal(status, 200);
        assert.equal(value.execution, null);
        assert.equal(value.taskSwitchLocked, true);
        assert.match(value.taskSwitchLockedReason, /状态暂不可确认/);
        await mounts[0].handler({ url: '/api/dsh-pstack/task-mode', method: 'POST',
            async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ session: 'root', enabled: false })); } }, response);
        assert.equal(status, 409);
        assert.equal(await f.tasks.isEnabled('root'), true);
        assert.equal(await readFile(path, 'utf8'), original);
    });
}
for (const disappearance of ['services', 'not-found', 'exception', 'resolver']) {
    test(`cached coordinator ${disappearance} is revalidated before mode changes or same-value saves`, async (t) => {
        const f = await fixture(t), mounts = [];
        await f.tasks.setEnabled('root', true);
        const path = join(f.cwd, '.pstack/workspace-tasks/root.json'), original = await readFile(path, 'utf8');
        const controller = f.services.sessionController, sessions = f.services.sessions, resolve = controller.resolveAgent;
        delete f.services.sessions;
        if (disappearance === 'services')
            delete f.services.sessionController;
        else if (disappearance === 'not-found')
            controller.resolveAgent = async () => ({ error: { message: 'gone' } });
        else if (disappearance === 'exception')
            controller.resolveAgent = async () => { throw new Error('resolution failed'); };
        else
            delete controller.resolveAgent;
        f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
        registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, f.tasks);
        let status, value = {};
        const response = { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } };
        await mounts[0].handler({ url: '/api/dsh-pstack/mode?session=root', method: 'GET' }, response);
        assert.equal(status, 200);
        assert.equal(value.taskSwitchLocked, true);
        assert.match(value.taskSwitchLockedReason, /状态暂不可确认/);
        for (const enabled of [false, true]) {
            await mounts[0].handler({ url: '/api/dsh-pstack/task-mode', method: 'POST',
                async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ session: 'root', enabled })); } }, response);
            assert.equal(status, 409);
            await assert.rejects(f.tasks.setEnabled('root', enabled), { code: 'PSTACK_TASK_MODE_LOCKED' });
        }
        assert.equal(await f.tasks.isEnabled('root'), true);
        assert.equal(await readFile(path, 'utf8'), original);
        f.services.sessionController = controller;
        f.services.sessions = sessions;
        controller.resolveAgent = resolve;
        assert.equal(await f.tasks.setEnabled('root', true), true);
        assert.equal((await f.tasks.taskSwitchLock('root')).locked, false);
        assert.equal(await f.tasks.setEnabled('root', false), false);
    });
}
test('an execution snapshot becoming malformed in the final microtask prevents publication', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    let reads = 0, invalid = false;
    f.services.sessionController.state = () => { reads++; return { running: false, queue: [], pendingInput: [] }; };
    f.runtime.execution = () => {
        if (invalid)
            return {};
        if (reads === 3)
            queueMicrotask(() => { invalid = true; });
        return { participants: [] };
    };
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json'), original = await readFile(path, 'utf8');
    await assert.rejects(f.tasks.setEnabled('root', false), { code: 'PSTACK_TASK_MODE_LOCKED' });
    assert.equal(invalid, true);
    assert.equal(await f.tasks.isEnabled('root'), true);
    assert.equal(await readFile(path, 'utf8'), original);
    assert.equal((await readdir(join(f.cwd, '.pstack/workspace-tasks'))).some(name => name.endsWith('.tmp')), false);
});
function taskRoute(f, tasks = f.tasks) {
    const mounts = [];
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, f.runtime, tasks);
    return async (url = '/api/dsh-pstack/mode?session=root', body) => {
        let status, value = {};
        await mounts[0].handler({ url, method: body ? 'POST' : 'GET',
            async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
        return { status, value };
    };
}
for (const cached of [false, true])
    for (const identity of ['different', 'empty', 'header']) {
        test(`${cached ? 'cached' : 'cold'} coordinator rejects ${identity} resolved identity`, async (t) => {
            const f = await fixture(t);
            await f.tasks.setEnabled('root', true);
            const tasks = cached ? f.tasks : f.make(), path = join(f.cwd, '.pstack/workspace-tasks/root.json');
            const original = await readFile(path, 'utf8'), resolve = f.services.sessionController.resolveAgent;
            delete f.services.sessions;
            f.services.sessionController.resolveAgent = async () => ({ agent: { session: identity === 'different' ? { ...f.root.session, id: 'other' } : identity === 'empty' ? {} : { id: 'root' } } });
            const request = taskRoute(f, tasks), mode = await request();
            assert.equal(mode.status, 200);
            assert.equal(mode.value.taskSwitchLocked, true);
            assert.match(mode.value.taskSwitchLockedReason, /状态暂不可确认/);
            for (const enabled of [false, true]) {
                const result = await request('/api/dsh-pstack/task-mode', { session: 'root', enabled });
                assert.ok([409, 503].includes(required(result.status)));
            }
            assert.equal(await readFile(path, 'utf8'), original);
            assert.equal(await f.tasks.isEnabled('root'), true);
            f.services.sessionController.resolveAgent = resolve;
            assert.equal(await tasks.setEnabled('root', false), false);
        });
    }
test('cached changes and same-value saves use the freshly resolved session role', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json'), original = await readFile(path, 'utf8');
    delete f.services.sessions;
    f.services.sessionController.resolveAgent = async () => ({ agent: { session: {
                ...f.root.session, header: { ...f.root.session.header, origin: 'subagent' },
            } } });
    for (const enabled of [false, true])
        await assert.rejects(f.tasks.setEnabled('root', enabled), /only in coordinator/);
    assert.equal(await readFile(path, 'utf8'), original);
    assert.equal(await f.tasks.isEnabled('root'), true);
});
for (const [label, value] of Object.entries({ undefined: undefined, null: null, number: 0, string: 'true', object: {} })) {
    test(`HTTP mode locks non-boolean isEnabled result ${label}`, async (t) => {
        const f = await fixture(t), request = taskRoute(f, { ...f.tasks, isEnabled: async () => value });
        const mode = await request();
        assert.equal(mode.status, 200);
        assert.equal(mode.value.taskSwitchLocked, true);
        assert.equal(mode.value.taskModeAvailable, true);
        assert.match(mode.value.taskSwitchLockedReason, /状态暂不可确认/);
    });
}
for (const [label, value] of Object.entries({ undefined: undefined, null: null, empty: {}, wrongType: { locked: 'false' },
    missingReason: { locked: true }, emptyReason: { locked: true, reason: '' }, whitespace: { locked: true, reason: ' ' }, numberReason: { locked: true, reason: 1 },
}))
    test(`HTTP mode locks malformed taskSwitchLock result ${label}`, async (t) => {
        const f = await fixture(t), request = taskRoute(f, { ...f.tasks, taskSwitchLock: async () => value });
        const mode = await request();
        assert.equal(mode.status, 200);
        assert.equal(mode.value.taskSwitchLocked, true);
        assert.match(mode.value.taskSwitchLockedReason, /状态暂不可确认/);
    });
for (const id of ['', '../escape', 'a b'])
    test(`HTTP mode locks invalid session id ${JSON.stringify(id)}`, async (t) => {
        const f = await fixture(t);
        let calls = 0;
        const request = taskRoute(f, { ...f.tasks, isEnabled() { calls++; return false; }, taskSwitchLock() { calls++; return { locked: false, reason: '' }; } });
        const mode = await request(`/api/dsh-pstack/mode?session=${encodeURIComponent(id)}`);
        assert.equal(mode.status, 200);
        assert.equal(mode.value.taskSwitchLocked, true);
        assert.match(mode.value.taskSwitchLockedReason, /状态暂不可确认/);
        assert.equal(calls, 0);
    });
for (const phase of ['resolve', 'ensure-resolve', 'ensure'])
    test(`hung cold ${phase} is bounded and releases the mutation queue for recovery`, { timeout: 6000 }, async (t) => {
        const f = await fixture(t);
        await f.tasks.setEnabled('root', true);
        const tasks = f.make(), path = join(f.cwd, '.pstack/workspace-tasks/root.json'), original = await readFile(path, 'utf8');
        const resolve = f.services.sessionController.resolveAgent;
        let ensureSignal;
        if (phase === 'resolve')
            delete f.services.sessions;
        if (phase !== 'ensure')
            f.services.sessionController.resolveAgent = () => new Promise(() => { });
        if (phase !== 'resolve')
            f.services.workingDirectory = {
                get: (session) => session.header.cwd,
                ensure: phase === 'ensure' ? (_agent, signal) => { ensureSignal = signal; return new Promise(() => { }); } : async () => f.cwd,
            };
        const request = taskRoute(f, tasks);
        const within = async (action) => {
            let timer;
            try {
                return await Promise.race([action(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Cold lookup exceeded bound')), 1800); })]);
            }
            finally {
                clearTimeout(timer);
            }
        };
        const mode = await within(() => request());
        assert.equal(mode.status, 200);
        assert.equal(mode.value.taskSwitchLocked, true);
        assert.equal(mode.value.taskModeAvailable, true);
        assert.match(mode.value.taskSwitchLockedReason, /状态暂不可确认/);
        const toggle = await within(() => request('/api/dsh-pstack/task-mode', { session: 'root', enabled: false }));
        assert.ok([409, 503].includes(required(toggle.status)));
        assert.equal(await readFile(path, 'utf8'), original);
        assert.equal(await f.tasks.isEnabled('root'), true);
        if (phase === 'ensure')
            assert.equal(required(ensureSignal).aborted, true);
        f.services.sessionController.resolveAgent = resolve;
        delete f.services.workingDirectory;
        assert.equal(await within(() => tasks.isEnabled('root')), true);
        assert.equal(await within(() => tasks.setEnabled('root', false)), false);
    });
test('a rejected create cannot leave a dispatchable task or consume an id', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const dir = join(f.cwd, '.pstack/workspace-tasks'), file = join(dir, 'root.json');
    await rm(file);
    await mkdir(file);
    await assert.rejects(f.start(taskArgs));
    assert.deepEqual(await readdir(dir), ['root.json']);
    await rm(file, { recursive: true });
    assert.deepEqual(await f.tasks.list(f.root), []);
    assert.deepEqual(f.calls, []);
    assert.equal((await f.start(taskArgs)).id, 'task-1');
});
for (const [verdict, report, expected] of [
    ['VERIFIED', 'BLOCKED', 'failed'], ['VERIFIED', 'ISSUES', 'failed'],
    ['NOT_VERIFIED', 'PASS', 'failed'], [null, 'PASS', 'failed'],
    ['VERIFIED', '', 'failed'], ['VERIFIED', 'PASS? BLOCKED', 'failed'], ['VERIFIED_WITH_DEGRADATION', 'PASS\nWith evidence', 'completed'],
])
    test(`restored worker needs a current receipt and PASS report (${verdict}, ${report.split('\n')[0]})`, async (t) => {
        const f = await fixture(t);
        await f.tasks.setEnabled('root', true);
        const task = await f.start(taskArgs);
        finishChild(f, task);
        finishChild(f, task, verdict, report);
        f.states.get(task.sessionId).running = false;
        const restored = await f.make().get(f.root, task.id);
        assert.equal(restored.status, expected);
        if (expected === 'failed')
            assert.match(restored.error, /delivery not confirmed/);
        else
            assert.equal(restored.verdict, verdict);
    });
test('restored worker rejects a VERIFIED receipt followed by another tool call and PASS report', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const task = await f.start(taskArgs);
    finishChild(f, task);
    const session = f.agents.get(task.sessionId).session;
    session.events.splice(-2, 0, { type: 'tool/call', data: { callId: 'later', name: 'read' } }, { type: 'tool/result', data: { message: { source: { callId: 'later' }, content: [{ type: 'text', text: 'Changed evidence' }] } } });
    f.states.get(task.sessionId).running = false;
    const restored = await f.make().get(f.root, task.id);
    assert.equal(restored.status, 'failed');
    assert.match(restored.error, /delivery not confirmed.*pstack_closeout must be the last tool call/);
});
test('fresh active sessions can opt in, outstanding work blocks closeout without dispatch and successful delivery releases it', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    const holds = new Set();
    const settings = normalizeConfig({ taskConcurrency: 1, verificationCli: '', models: { 'feature-refactoring': 'inherit' } });
    const hooks = new Map();
    const runtime = registerSessionRuntime({ ...f.ctx, on: (key, fn) => hooks.set(key, fn) }, settings, {
        isActive: (session) => session.active, retain: (_, key) => holds.add(key), release: (_, key) => holds.delete(key),
    });
    const tasks = registerWorkspaceTasks(f.ctx, settings, runtime);
    assert.equal(runtime.query('root'), null);
    assert.deepEqual(runtime.execution('root'), { coordinator: '', participants: [] });
    assert.equal(runtime.execution('missing'), null);
    f.states.get('root').running = true;
    assert.equal((await tasks.taskSwitchLock('root')).locked, true);
    f.states.get('root').running = false;
    await tasks.setEnabled('root', true);
    assert.equal(runtime.query('root'), null);
    hooks.get('session/event')(f.root.session, { type: 'pstack/audit', data: { kind: 'task', taskId: 'parent-task',
            fingerprint: await projectFingerprint(f.cwd, settings.decisionLog) } });
    const a = await f.started(tasks.create(f.root, taskArgs), tasks), b = await tasks.create(f.root, taskArgs);
    assert.equal(holds.size, 1);
    assert.deepEqual(required(runtime.execution('root')).participants.map(p => p.label), ['task-1 执行中', 'task-2 排队中']);
    assert.equal(f.agents.get(a.sessionId).session.header.cwd, f.cwd);
    assert.equal(tasks.visible(f.agents.get(a.sessionId)), false);
    f.states.get(a.sessionId).pendingInput = ['confirm'];
    const report = await runtime.closeout(f.root, 'read-only');
    assert.equal(report.verdict, 'NOT_VERIFIED');
    assert.equal(report.issues.filter(i => i.kind === 'workspace').length, 2);
    assert.match(required(runtime.execution('root')).participants[0].label, /等待输入/);
    f.states.set(a.sessionId, { running: false, pendingInput: [], queue: [] });
    finishChild(f, a);
    const queued = await runtime.closeout(f.root, 'read-only');
    assert.equal(queued.verdict, 'NOT_VERIFIED');
    assert.equal(f.calls.filter(([name]) => name === 'create').length, 1);
    const started = await f.started(tasks.get(f.root, b.id), tasks);
    f.states.get(started.sessionId).running = false;
    finishChild(f, started);
    const done = await runtime.closeout(f.root, 'read-only');
    assert.deepEqual(done.issues, []);
    assert.equal(done.verdict, 'VERIFIED', JSON.stringify(done));
    assert.equal(holds.size, 0);
    assert.deepEqual(required(runtime.execution('root')).participants, []);
    const failed = await f.started(tasks.create(f.root, taskArgs), tasks);
    f.states.get(failed.sessionId).running = false;
    finishChild(f, failed, 'NOT_VERIFIED', 'BLOCKED');
    const blocked = await runtime.closeout(f.root, 'read-only');
    assert.equal(blocked.verdict, 'NOT_VERIFIED');
    assert.match(blocked.message, /BLOCKED/);
    hooks.get('session/event')(f.root.session, { type: 'pstack/audit', data: { kind: 'task', taskId: 'fresh-task',
            fingerprint: await projectFingerprint(f.cwd, settings.decisionLog) } });
    assert.equal((await runtime.closeout(f.root, 'read-only')).verdict, 'VERIFIED');
});
test('failed attempts are explicitly linked and only successful replacement clears the blocker', async (t) => {
    const f = await fixture(t);
    f.runtime.taskId = () => 'scope';
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs);
    const stop = (task, verdict) => {
        f.states.get(task.sessionId).running = false;
        finishChild(f, task, verdict);
    };
    stop(a, 'NOT_VERIFIED');
    await f.tasks.list(f.root);
    const issues = () => f.tasks.closeoutIssues(f.root.session, 'scope');
    assert.equal((await issues()).length, 1);
    const control = f.definitions.get('pstack_task_control').definition;
    const b = await f.started(control.execute({ taskId: a.id, action: 'retry' }, { agent: f.root, callId: 'retry-a' }));
    assert.equal(b.retryOf, a.id);
    assert.notEqual(b.sessionId, a.sessionId);
    await assert.rejects(f.tasks.retry(f.root, a.id), /successor/);
    stop(b, 'NOT_VERIFIED');
    assert.equal((await issues()).length, 2);
    const c = await f.started(f.tasks.retry(f.root, b.id));
    stop(c, 'VERIFIED');
    assert.deepEqual(await issues(), []);
    assert.deepEqual((await f.make().list(f.root)).map((row) => row.status), ['failed', 'failed', 'completed']);
    assert.deepEqual(await f.make().closeoutIssues(f.root.session, 'scope'), []);
});
test('batch aggregate counts only unrecovered failures: a verified retry clears the count and an unrecovered failure stays blocked', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const stop = (task, verdict) => {
        f.states.get(task.sessionId).running = false;
        finishChild(f, task, verdict);
    };
    // failed attempt -> retry -> verified completed retry
    const a = await f.start(taskArgs);
    stop(a, 'NOT_VERIFIED');
    await f.tasks.batch(f.root, { action: 'status' }); // finalize a to failed
    const b = await f.started(f.tasks.retry(f.root, a.id));
    stop(b, 'NOT_VERIFIED');
    await f.tasks.batch(f.root, { action: 'status' }); // finalize b to failed
    const c = await f.started(f.tasks.retry(f.root, b.id));
    stop(c, 'VERIFIED');
    const status = await f.tasks.batch(f.root, { action: 'status' });
    assert.equal(status.counts.total, 3);
    assert.equal(status.counts.completed, 1);
    assert.equal(status.counts.failed, 0, 'recovered failures must not count');
    assert.equal(status.counts.cancelled, 0);
    assert.equal(status.counts.unfinished, 0);
    assert.equal(status.status, 'ready');
    // Failed attempt rows remain visible for review even though recovered.
    assert.deepEqual(status.tasks.map((task) => task.status), ['failed', 'failed', 'completed']);
    const closed = await f.tasks.batch(f.root, { action: 'close' });
    assert.equal(closed.status, 'ready');
    assert.equal(closed.counts.failed, 0);
    // A fresh batch with an unrecovered failure remains blocked.
    const d = await f.start({ ...taskArgs, writeScopes: ['other'] });
    stop(d, 'NOT_VERIFIED');
    const blocked = await f.tasks.batch(f.root, { action: 'status' });
    assert.equal(blocked.counts.failed, 1);
    assert.equal(blocked.status, 'blocked');
});
test('module bounds, output pagination and a shared parent panel are independent of agent counts', async (t) => {
    const f = await fixture(t, { concurrency: 3 });
    await f.tasks.setEnabled('root', true);
    const start = (path, callId) => f.start({ ...taskArgs, writeScopes: [path] }, null, callId);
    const a = await start('lib/a/', 'first'), b = await start('lib/a/index.js', 'second'), c = await start('lib/ab', 'third');
    assert.deepEqual([a.status, b.status, c.status], ['running', 'queued', 'running']);
    const child = f.agents.get(a.sessionId).session;
    assert.equal(f.tasks.writeDenial(child, f.cwd, { path: 'lib/a/index.js' }), undefined);
    assert.ok(f.tasks.writeDenial(child, f.cwd, { path: 'lib/ab/index.js' }));
    assert.ok(f.tasks.writeDenial(child, f.cwd, { path: '../other.js' }));
    assert.equal(f.make().isWorker(child.id), true);
    child.append('assistant/message', { message: { content: [{ type: 'text', text: 'abcdef'.repeat(50000) }] } });
    f.services.sessionController.wait = async () => ({ state: f.states.get(child.id), output: { records: ['x'.repeat(300000)] } });
    const waited = await f.tasks.wait(f.root, { timeoutSeconds: 1 });
    assert.ok(JSON.stringify(waited).length < 1500);
    assert.ok(JSON.stringify(await f.tasks.get(f.root, a.id)).length < 2500);
    assert.deepEqual(await f.tasks.output(f.root, { taskId: a.id, offset: 1, limit: 3 }), { taskId: a.id, text: 'bcd', nextOffset: 4 });
    assert.equal(required((await f.tasks.panel('root', 'first'))).agents.length, 3);
    assert.equal(await f.tasks.panel('root', 'second'), null);
    assert.equal((await f.start({ title: 'unscoped', prompt: 'shared' })).status, 'queued');
});
test('two slots dispatch the third session after turn end without polling by the parent', async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    const [a, b, c] = await Promise.all(['a', 'b', 'c'].map(path => f.start({ ...taskArgs, writeScopes: [path] })));
    assert.deepEqual([a.status, b.status, c.status], ['running', 'running', 'queued']);
    f.states.get(a.sessionId).running = false;
    finishChild(f, a);
    f.ctx.hooks.get('session/event')(f.agents.get(a.sessionId).session, { type: 'turn/end' });
    const file = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
        const data = JSON.parse(await readFile(file, 'utf8'));
        if (data.tasks[2].status === 'running') {
            assert.deepEqual(data.tasks.map((task) => task.status), ['completed', 'running', 'running']);
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.fail('third session did not start');
});
test('module fingerprints ignore adjacent work but bind changes inside the module', async (t) => {
    const f = await fixture(t);
    await mkdir(join(f.cwd, 'lib'));
    const hash = () => projectFingerprint(f.cwd, '.pstack/task-sessions/worker.tsv', ['lib']);
    const before = await hash();
    await writeFile(join(f.cwd, 'outside.js'), 'other worker');
    assert.equal(await hash(), before);
    await writeFile(join(f.cwd, 'lib/inside.js'), 'this worker');
    assert.notEqual(await hash(), before);
});
async function lab(t, count, ids = ['board-A']) {
    const f = await fixture(t, { concurrency: count });
    await f.tasks.setEnabled('root', true);
    const resourcePools = [{ name: 'board', candidates: ids }];
    const workers = [];
    for (let i = 0; i < count; i++) {
        const task = await f.start({ ...taskArgs, writeScopes: ['module-' + i], resourcePools }, null, 'lab-' + i);
        assert.equal(task.status, 'running');
        assert.equal(task.resource.state, 'unrequested');
        const agent = f.agents.get(task.sessionId);
        const run = (args, signal) => f.definitions.get('pstack_resource').definition.execute(args, { agent, signal });
        workers.push({ task, agent, acquire: (timeoutSeconds = 2, signal) => run({ action: 'acquire', timeoutSeconds }, signal),
            release: (lease) => run({ action: 'release', leaseId: lease.leaseId }) });
    }
    return { ...f, workers };
}
test('two boards serve three ready sessions, independent preparation and review do not occupy boards', async (t) => {
    const f = await lab(t, 3, ['board-A', 'board-B']);
    const [a, b, c] = f.workers;
    const { options } = f.definitions.get('pstack_resource');
    assert.equal(options.when({ agent: f.root }), false);
    assert.equal(options.when({ agent: a.agent }), true);
    assert.equal(options.when({ agent: { session: { ...a.agent.session, header: { origin: 'subagent' } } } }), false);
    assert.match(required(f.calls.find(call => call[0] === 'prompt'))[1].content[0].text, /pstack_resource/);
    const [one, two] = await Promise.all([a.acquire(), b.acquire()]);
    assert.deepEqual([one.resources[0].id, two.resources[0].id], ['board-A', 'board-B']);
    await assert.rejects(a.release(two), /foreign/);
    const third = c.acquire();
    assert.deepEqual((await f.tasks.list(f.root)).map((item) => item.resource.state), ['held', 'held', 'waiting']);
    const panel = await f.tasks.panel('root', 'lab-0');
    assert.match(required(panel).agents[2].label, /等待资源/);
    assert.match(required(panel).agents[1].label, /占用 board-B/);
    assert.equal((await f.tasks.closeoutIssues(b.agent.session)).length, 1);
    await b.release(two);
    const handoff = await third;
    assert.equal(handoff.resources[0].id, 'board-B');
    assert.notEqual(handoff.leaseId, two.leaseId);
    assert.deepEqual(await f.tasks.closeoutIssues(b.agent.session), []);
    assert.equal(f.states.get(b.task.sessionId).running, true);
    await c.release(handoff);
    await a.release(one);
});
test('FIFO handoff continues while the coordinator is blocked in sessionController.wait', async (t) => {
    const f = await lab(t, 3);
    const [a, b, c] = f.workers;
    const one = await a.acquire();
    let unblock, entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { unblock = resolve; });
    f.services.sessionController.wait = async () => { entered(); await gate; };
    const parent = f.tasks.wait(f.root, { taskId: b.task.id, timeoutSeconds: 1 });
    await ready;
    try {
        const second = b.acquire(), third = c.acquire();
        await a.release(one);
        const next = await second;
        assert.equal(next.status, 'acquired');
        assert.equal((await f.tasks.get(f.root, c.task.id)).resource.state, 'waiting');
        await b.release(next);
        await c.release(await third);
    }
    finally {
        required(unblock)();
        await parent;
    }
});
test('interrupted or timed-out waiters hold nothing, unconfirmed cancellation retains the lease', async (t) => {
    const f = await lab(t, 3);
    const [a, b, c] = f.workers;
    const lease = await a.acquire();
    const abort = new AbortController();
    const waiting = b.acquire(2, abort.signal);
    await f.tasks.list(f.root);
    abort.abort(new Error('stop waiting'));
    await assert.rejects(waiting, /stop waiting/);
    assert.equal((await c.acquire(0.01)).status, 'busy');
    const cancel = f.services.sessionController.cancel;
    f.services.sessionController.cancel = async () => ({ accepted: false });
    await assert.rejects(f.tasks.cancel(f.root, a.task.id), /rejected/);
    assert.equal((await c.acquire(0)).status, 'busy');
    f.services.sessionController.cancel = cancel;
    const third = c.acquire();
    await f.tasks.cancel(f.root, a.task.id);
    const successor = await third;
    assert.equal(successor.status, 'acquired');
    await c.release(successor);
    const audit = await f.tasks.audit(f.root, {});
    assert.deepEqual(audit.requests.map((r) => r.state), ['reclaimed', 'cancelled', 'timeout', 'timeout', 'released']);
    assert.equal(audit.metrics[0].reclaimed, 1);
    assert.equal(audit.metrics[0].held, 0);
    await assert.rejects(a.release(lease), /active assignment/);
});
test('reload preserves a live lease and idle without release fails delivery and reclaims the board', async (t) => {
    const f = await lab(t, 2);
    const [a, b] = f.workers;
    const first = await a.acquire();
    const restored = f.make();
    assert.equal((await b.acquire(0)).status, 'busy');
    assert.equal((await a.acquire()).leaseId, first.leaseId);
    assert.equal((await restored.closeoutIssues(b.agent.session)).length, 1);
    finishChild(f, a.task);
    f.states.get(a.task.sessionId).running = false;
    const grant = b.acquire();
    const failed = await restored.get(f.root, a.task.id);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /尚未释放/);
    await b.release(await grant);
    const retry = await restored.retry(f.root, a.task.id);
    assert.deepEqual(retry.resourcePools, a.task.resourcePools);
    assert.equal(retry.resource.state, 'unrequested');
});
test('a worker can rotate through different resources, blocked bundles hold no partial allocations', async (t) => {
    const f = await fixture(t, { concurrency: 3 });
    await f.tasks.setEnabled('root', true);
    const pools = [
        { name: 'license', candidates: ['license:1'] },
        { name: 'deploy', candidates: ['env:staging'], guardTools: ['deploy_staging'] },
    ];
    const create = async (path, resourcePools) => {
        const task = await f.start({ ...taskArgs, writeScopes: [path], resourcePools });
        const agent = f.agents.get(task.sessionId);
        const run = (args) => f.definitions.get('pstack_resource').definition.execute(args, { agent });
        return { agent, acquire: (pools) => run({ action: 'acquire', pools, timeoutSeconds: 2 }),
            release: (lease) => run({ action: 'release', leaseId: lease.leaseId }) };
    };
    const a = await create('code', pools);
    const b = await create('review', pools);
    const c = await create('docs', [{ name: 'environment', candidates: ['env:staging'] }]);
    const guarded = () => f.tasks.resourceDenial(a.agent.session, { name: 'deploy_staging', agent: a.agent });
    await assert.rejects(a.acquire(['undeclared']), /Unknown/);
    const seat = await a.acquire(['license']);
    assert.match(required(guarded()), /deploy/);
    await assert.rejects(a.acquire(['deploy']), /Release/);
    const both = b.acquire(['license', 'deploy']);
    const environment = await c.acquire(['environment']);
    assert.equal(environment.resources[0].id, 'env:staging');
    await a.release(seat);
    assert.match((await f.tasks.closeoutIssues(a.agent.session))[0].message, /deploy/);
    await c.release(environment);
    const bundle = await both;
    assert.deepEqual(bundle.resources.map((item) => item.id), ['license:1', 'env:staging']);
    await b.release(bundle);
    const deployment = await a.acquire(['deploy']);
    assert.equal(guarded(), undefined);
    await assert.rejects(a.release(seat), /stale/);
    await a.release(deployment);
    assert.match(required(guarded()), /deploy/);
    assert.deepEqual(await f.tasks.closeoutIssues(a.agent.session), []);
});
for (const capacity of [1, 2])
    test(`four ready sessions contend for ${capacity} units and leave a durable schedule`, async (t) => {
        const ids = Array.from({ length: capacity }, (_, i) => 'slot-' + i);
        const f = await lab(t, 4, ids);
        // All four requests enter the coordinator lock before this snapshot. No
        // holder releases until we observe the other workers blocked.
        const requests = f.workers.map(worker => worker.acquire(30));
        const snapshot = await f.tasks.list(f.root);
        assert.deepEqual(snapshot.map((t) => t.resource.state), f.workers.map((_, i) => i < capacity ? 'held' : 'waiting'));
        const panel = await f.tasks.panel('root', 'lab-0');
        assert.equal(required(panel).resourceMetrics[0].waiting, 4 - capacity);
        assert.equal(required(panel).resourceMetrics[0].held, capacity);
        for (const [i, worker] of f.workers.entries()) {
            const lease = await requests[i];
            assert.equal(lease.resources[0].id, ids[i % capacity]);
            const release = await worker.release(lease);
            assert.equal(release.requestId, lease.requestId);
            assert.equal(release.heldMs, release.releasedAt - lease.since);
        }
        const audit = await f.make().audit(f.root, {});
        assert.equal(audit.requests.length, 4);
        assert.equal(new Set(audit.requests.map((row) => row.leaseId)).size, 4);
        const [metrics] = audit.metrics;
        assert.equal(metrics.peak, capacity);
        assert.equal(metrics.conflicts, 4 - capacity);
        assert.equal(metrics.waiting + metrics.held, 0);
        assert.ok(metrics.utilization >= 0 && metrics.utilization <= 100);
        for (const [i, row] of audit.requests.entries()) {
            assert.equal(row.state, 'released');
            assert.equal(row.waitMs, i < capacity ? 0 : row.since - row.requestedAt);
            if (i >= capacity)
                assert.ok(row.since >= audit.requests[i - capacity].releasedAt);
        }
    });
test('failed reviews reach a bounded retry limit without hiding the blocker', async (t) => {
    const f = await fixture(t);
    f.runtime.taskId = () => 'attempts';
    f.runtime.query = () => ({ verification: { verdict: 'ISSUES', summary: 'missing validation', findings: ['getter'] } });
    await f.tasks.setEnabled('root', true);
    let task = await f.start(taskArgs);
    for (let i = 0; i <= 2; i++) {
        finishChild(f, task, 'NOT_VERIFIED', 'ISSUES');
        f.states.get(task.sessionId).running = false;
        const failed = await f.tasks.get(f.root, task.id);
        assert.equal(failed.recovery.remaining, 2 - i);
        assert.equal(failed.diagnostics.review, 'ISSUES');
        if (i === 2)
            break;
        task = await f.started(f.tasks.retry(f.root, task.id));
        assert.match(required(f.calls.findLast(call => call[0] === 'prompt'))[1].content[0].text, /missing validation/);
    }
    await assert.rejects(f.make().retry(f.root, task.id), /Retry limit/);
    const issues = await f.tasks.closeoutIssues(f.root.session, 'attempts');
    assert.deepEqual(issues.filter(i => i.recovery).map(i => required(i.recovery).action), ['report-blocked']);
});
test('module review distinguishes pre-existing work, peer writes and missing attribution', async (t) => {
    const { assignmentEvidence } = await import('../lib/review-evidence.mjs');
    const f = await fixture(t);
    await mkdir(join(f.cwd, 'lib'));
    for (const name of ['edit', 'remove', 'keep'])
        await writeFile(join(f.cwd, 'lib', name), 'existing');
    await f.tasks.setEnabled('root', true);
    const task = await f.start(taskArgs);
    await f.start({ ...taskArgs, writeScopes: ['peer'] });
    await writeFile(join(f.cwd, 'lib/edit'), 'changed');
    await writeFile(join(f.cwd, 'lib/new'), 'added');
    await rm(join(f.cwd, 'lib/remove'));
    await writeFile(join(f.cwd, 'peer'), 'other task');
    const job = await f.make().reviewContext(f.agents.get(task.sessionId).session, []);
    assert.equal(required(job).peers[0].writeScopes[0], 'peer');
    const files = [];
    const fingerprint = await projectFingerprint(f.cwd, task.auditLog, task.writeScopes, files);
    const write = { path: 'lib/edit', beforeHash: new Map(required(job).baseline.files).get('lib/edit'),
        afterHash: new Map(files).get('lib/edit'), actor: 'writer', route: 'model' };
    required(job).writingEvidence.push(write);
    const changes = assignmentEvidence(job, files, fingerprint).changes;
    assert.deepEqual(changes.map((c) => [c.path, c.change, c.attributed]), [
        ['lib/edit', 'modified', true], ['lib/remove', 'deleted', false], ['lib/new', 'added', false],
    ]);
    write.afterHash = 'different';
    assert.equal(assignmentEvidence(job, files, fingerprint).changes[0].attributed, false);
});
test('restart marks disconnected waiters without assigning their units or counting offline time', async (t) => {
    const f = await lab(t, 2);
    const [a, b] = f.workers;
    const lease = await a.acquire();
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const data = JSON.parse(await readFile(path, 'utf8'));
    data.tasks[1].resourceHistory = [{ requestId: 'old', state: 'queued', requestedAt: 100, queuedAt: 100, pools: ['board'] }];
    await writeFile(path, JSON.stringify(data));
    const restored = f.make();
    const audit = await restored.audit(f.root, {});
    assert.deepEqual(audit.requests.map((r) => r.state), ['held', 'interrupted']);
    assert.equal(audit.metrics[0].waitMs, 0);
    assert.equal(audit.metrics[0].waiting, 0);
    assert.equal((await b.acquire(0)).status, 'busy');
    await a.release(lease);
    const final = await f.make().audit(f.root, {});
    assert.deepEqual(final.requests.map((r) => r.state), ['released', 'interrupted', 'timeout']);
});
test('same-file tasks run concurrently when both mark the exact file preemptive', async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    const args = { title: 'Edit shared', prompt: 'Touch the shared file.', writeScopes: ['lib/shared.js'], preemptiveFiles: ['lib/shared.js'] };
    const a = await f.start(args);
    const b = await f.start(args);
    assert.equal(a.status, 'running');
    assert.equal(b.status, 'running');
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 2);
    assert.deepEqual(a.resourcePools, [{ name: 'file:lib/shared.js', candidates: ['file:lib/shared.js'] }]);
    assert.deepEqual(a.preemptiveFiles, ['lib/shared.js']);
    assert.deepEqual(b.resourcePools, [{ name: 'file:lib/shared.js', candidates: ['file:lib/shared.js'] }]);
});
test('shared exact files serialize when not both preemptive', async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    // Same exact file, neither marked preemptive: serialized.
    const a = await f.start({ title: 'A', prompt: 'x', writeScopes: ['lib/shared.js'] });
    const b = await f.start({ title: 'B', prompt: 'x', writeScopes: ['lib/shared.js'] });
    assert.equal(a.status, 'running');
    assert.equal(b.status, 'queued');
    // One side marks the exact file preemptive, the other does not: serialized.
    const c = await f.start({ title: 'C', prompt: 'x', writeScopes: ['lib/shared.js'], preemptiveFiles: ['lib/shared.js'] });
    assert.equal(c.status, 'queued');
});
test('directory scope overlaps an exact preemptive file and stays serialized', async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    // Directory scope against a preemptive exact file: directory/prefix overlap stays serialized.
    const d = await f.start({ title: 'D', prompt: 'x', writeScopes: ['lib'] });
    const e = await f.start({ title: 'E', prompt: 'x', writeScopes: ['lib/a.js'], preemptiveFiles: ['lib/a.js'] });
    assert.equal(d.status, 'running');
    assert.equal(e.status, 'queued');
});
test('preemptive files become implicit file pools and reach the worker prompt and record', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const task = await f.start({ title: 'Edit shared', prompt: 'Touch lib/a.js.', writeScopes: ['lib/a.js'],
        preemptiveFiles: ['lib/a.js'], resourcePools: [{ name: 'deploy', candidates: ['env:staging'] }] });
    assert.equal(task.status, 'running');
    assert.deepEqual(task.resourcePools, [
        { name: 'file:lib/a.js', candidates: ['file:lib/a.js'] },
        { name: 'deploy', candidates: ['env:staging'] },
    ]);
    assert.deepEqual(task.preemptiveFiles, ['lib/a.js']);
    const prompt = required(f.calls.find(call => call[0] === 'prompt' && call[1].sessionId === task.sessionId))[1];
    assert.match(prompt.content[0].text, /Preemptive files: \["lib\/a\.js"\]/);
    assert.match(prompt.content[0].text, /file:lib\/a\.js/);
    // The worker prompt must carry the same release-before-acquire and full-set
    // guidance the write denial enforces: release any held lease first, then
    // acquire every matching file:<path> pool together in one acquire.
    assert.match(prompt.content[0].text, /release it first, then acquire the required set together/);
    assert.match(prompt.content[0].text, /pools naming ALL matching file:<path> pools together/);
    const marker = JSON.parse(await readFile(join(f.cwd, '.pstack/task-sessions', task.sessionId + '.json'), 'utf8'));
    assert.deepEqual(marker.preemptiveFiles, ['lib/a.js']);
    assert.equal(marker.resourcePools[0].name, 'file:lib/a.js');
});
test('preemptive file writes require the file lease, then succeed with it', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const task = await f.start({ title: 'Edit', prompt: 'x', writeScopes: ['lib/a.js'], preemptiveFiles: ['lib/a.js'] });
    const child = f.agents.get(task.sessionId).session;
    const denied = f.tasks.writeDenial(child, f.cwd, { file_path: 'lib/a.js' });
    assert.match(required(denied), /file:lib\/a\.js/);
    assert.match(required(f.tasks.writeDenial(child, f.cwd, { file_path: 'other.js' })), /模块范围/);
    const agent = f.agents.get(task.sessionId);
    const lease = await f.definitions.get('pstack_resource').definition.execute({ action: 'acquire', pools: ['file:lib/a.js'], timeoutSeconds: 2 }, { agent });
    assert.equal(lease.status, 'acquired');
    assert.deepEqual(lease.resources.map((item) => item.name), ['file:lib/a.js']);
    assert.equal(f.tasks.writeDenial(child, f.cwd, { file_path: 'lib/a.js' }), undefined);
});
test('missing preemptive paths gate descendant writes until the file lease is held', async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    // A nonexistent `missing` path is allowed as a preemptive file, but if it
    // becomes a directory any write beneath it must still require the lease.
    const args = { title: 'Edit missing subtree', prompt: 'x', writeScopes: ['missing'], preemptiveFiles: ['missing'] };
    const a = await f.start(args);
    const b = await f.start(args);
    assert.equal(a.status, 'running');
    assert.equal(b.status, 'running');
    const childA = f.agents.get(a.sessionId).session;
    const childB = f.agents.get(b.sessionId).session;
    assert.match(required(f.tasks.writeDenial(childA, f.cwd, { file_path: 'missing/sub.txt' })), /file:missing/);
    assert.match(required(f.tasks.writeDenial(childB, f.cwd, { file_path: 'missing/other.txt' })), /file:missing/);
    // Holding the file:missing lease unblocks that task's own descendant writes.
    const lease = await f.definitions.get('pstack_resource').definition.execute({ action: 'acquire', pools: ['file:missing'], timeoutSeconds: 2 }, { agent: f.agents.get(a.sessionId) });
    assert.equal(lease.status, 'acquired');
    assert.equal(f.tasks.writeDenial(childA, f.cwd, { file_path: 'missing/sub.txt' }), undefined);
    assert.ok(f.tasks.writeDenial(childB, f.cwd, { file_path: 'missing/other.txt' }));
});
test('nested preemptive files each require their own lease before a descendant write', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    // Both `missing` and `missing/sub.txt` are preemptive files, so a write to the
    // descendant matches both and must hold every applicable lease, not just one.
    const task = await f.start({ title: 'Edit nested subtree', prompt: 'x',
        writeScopes: ['missing', 'missing/sub.txt'], preemptiveFiles: ['missing', 'missing/sub.txt'] });
    assert.equal(task.status, 'running');
    const child = f.agents.get(task.sessionId).session;
    const agent = f.agents.get(task.sessionId);
    const run = (value) => f.definitions.get('pstack_resource').definition.execute(value, { agent });
    // No lease: denied, naming both missing pools.
    assert.match(required(f.tasks.writeDenial(child, f.cwd, { file_path: 'missing/sub.txt' })), /file:missing\/sub\.txt/);
    assert.match(required(f.tasks.writeDenial(child, f.cwd, { file_path: 'missing/sub.txt' })), /file:missing/);
    // Holding only the parent lease still denies the nested file.
    const parent = await run({ action: 'acquire', pools: ['file:missing'], timeoutSeconds: 2 });
    assert.equal(parent.status, 'acquired');
    assert.match(required(f.tasks.writeDenial(child, f.cwd, { file_path: 'missing/sub.txt' })), /file:missing\/sub\.txt/);
    await run({ action: 'release', leaseId: parent.leaseId });
    // Holding only the nested lease still denies for the parent guard.
    const nested = await run({ action: 'acquire', pools: ['file:missing/sub.txt'], timeoutSeconds: 2 });
    assert.equal(nested.status, 'acquired');
    assert.match(required(f.tasks.writeDenial(child, f.cwd, { file_path: 'missing/sub.txt' })), /file:missing/);
    await run({ action: 'release', leaseId: nested.leaseId });
    // Acquiring both at once permits the descendant write.
    const both = await run({ action: 'acquire', pools: ['file:missing', 'file:missing/sub.txt'], timeoutSeconds: 2 });
    assert.equal(both.status, 'acquired');
    assert.equal(f.tasks.writeDenial(child, f.cwd, { file_path: 'missing/sub.txt' }), undefined);
});
test('partial preemptive lease denial explains release-then-acquire-all and the full set still succeeds', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const task = await f.start({ title: 'Edit nested subtree', prompt: 'x',
        writeScopes: ['missing', 'missing/sub.txt'], preemptiveFiles: ['missing', 'missing/sub.txt'] });
    assert.equal(task.status, 'running');
    const child = f.agents.get(task.sessionId).session;
    const agent = f.agents.get(task.sessionId);
    const run = (value) => f.definitions.get('pstack_resource').definition.execute(value, { agent });
    // Holding only the parent lease leaves the nested pool missing. The denial must
    // not recommend acquiring just the missing pool while a lease is held; it must
    // name the full required set and require releasing the current lease first.
    const parent = await run({ action: 'acquire', pools: ['file:missing'], timeoutSeconds: 2 });
    assert.equal(parent.status, 'acquired');
    const denied = f.tasks.writeDenial(child, f.cwd, { file_path: 'missing/sub.txt' });
    // The unconditional trailing "写入后立即 release" must not satisfy the
    // regression: pin the release-first guidance phrase and prove it precedes the
    // acquire instruction, so removing releaseFirst guidance fails these asserts.
    const releaseFirst = required(denied).indexOf('请先调用 pstack_resource release 释放当前租约，再');
    const acquire = required(denied).indexOf('action=acquire');
    assert.ok(releaseFirst !== -1, 'denial must carry the release-first guidance');
    assert.ok(acquire !== -1, 'denial must carry the acquire guidance');
    assert.ok(releaseFirst < acquire, 'denial must order RELEASE before ACQUIRE');
    // The acquire instruction must name the complete required set together, both
    // in prose and in the exact pools argument, not just the missing pool.
    assert.match(required(denied), /全部所需池 file:missing、file:missing\/sub\.txt/);
    assert.match(required(denied), /pools=\["file:missing","file:missing\/sub\.txt"\]/);
    // Documented success path: release the current lease, then acquire the full set together.
    await run({ action: 'release', leaseId: parent.leaseId });
    const both = await run({ action: 'acquire', pools: ['file:missing', 'file:missing/sub.txt'], timeoutSeconds: 2 });
    assert.equal(both.status, 'acquired');
    assert.equal(f.tasks.writeDenial(child, f.cwd, { file_path: 'missing/sub.txt' }), undefined);
});
test('two tasks on one preemptive file queue for the lease and hand off', async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    const args = { title: 'Edit shared', prompt: 'x', writeScopes: ['lib/a.js'], preemptiveFiles: ['lib/a.js'] };
    const a = await f.start(args);
    const b = await f.start(args);
    assert.equal(a.status, 'running');
    assert.equal(b.status, 'running');
    const run = (agent, value) => f.definitions.get('pstack_resource').definition.execute(value, { agent });
    const one = await run(f.agents.get(a.sessionId), { action: 'acquire', pools: ['file:lib/a.js'], timeoutSeconds: 2 });
    assert.equal(one.status, 'acquired');
    // A single file unit is held, so the second task cannot acquire yet.
    assert.equal((await run(f.agents.get(b.sessionId), { action: 'acquire', pools: ['file:lib/a.js'], timeoutSeconds: 0 })).status, 'busy');
    // Queue the second request, then release the first; the lease hands off.
    const waiting = run(f.agents.get(b.sessionId), { action: 'acquire', pools: ['file:lib/a.js'], timeoutSeconds: 2 });
    await run(f.agents.get(a.sessionId), { action: 'release', leaseId: one.leaseId });
    const two = await waiting;
    assert.equal(two.status, 'acquired');
    assert.equal(two.resources[0].id, 'file:lib/a.js');
    assert.notEqual(two.leaseId, one.leaseId);
    await run(f.agents.get(b.sessionId), { action: 'release', leaseId: two.leaseId });
});
test('rapid intake groups tasks into one batch across coordinator turns', async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs);
    assert.equal(a.status, 'running');
    assert.equal(a.batchId, 'batch-1');
    const turn2 = f.make();
    const b = await f.started(turn2.create(f.root, { ...taskArgs, writeScopes: ['other'] }), turn2);
    assert.equal(b.status, 'running');
    assert.equal(b.batchId, 'batch-1');
    const status = await turn2.batch(f.root, { action: 'status' });
    assert.equal(status.batchId, 'batch-1');
    assert.equal(status.status, 'open');
    assert.equal(status.counts.total, 2);
    assert.equal(status.counts.unfinished, 2);
    assert.deepEqual(status.tasks.map((task) => task.id).sort(), ['task-1', 'task-2']);
});
test('batch aggregate reports per-preemptive-file task ids and completion state', async (t) => {
    const f = await fixture(t, { concurrency: 2 });
    await f.tasks.setEnabled('root', true);
    const args = { title: 'Edit shared', prompt: 'x', writeScopes: ['lib/a.js'], preemptiveFiles: ['lib/a.js'] };
    const a = await f.start(args);
    const b = await f.start(args);
    const status = await f.tasks.batch(f.root, { action: 'status' });
    assert.equal(status.batchId, 'batch-1');
    assert.equal(status.counts.total, 2);
    assert.deepEqual(status.files, [{ path: 'lib/a.js', tasks: [{ id: a.id, status: 'running' }, { id: b.id, status: 'running' }] }]);
    assert.match(status.reviewScope, /batch-1/);
    assert.match(status.reviewScope, /lib\/a\.js/);
});
test('batch close refuses while a task is unfinished and lists pending ids', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs);
    assert.equal(a.status, 'running');
    await assert.rejects(f.tasks.batch(f.root, { action: 'close' }), /still running.*task-1/);
    const data = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    assert.equal(data.activeBatchId, 'batch-1');
});
test('batch close clears the active batch and the next create opens a new one', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs);
    f.states.set(a.sessionId, { running: false, queue: [], pendingInput: [] });
    finishChild(f, a);
    const closed = await f.tasks.batch(f.root, { action: 'close' });
    assert.equal(closed.batchId, 'batch-1');
    assert.equal(closed.status, 'ready');
    assert.equal(closed.counts.total, 1);
    assert.equal(closed.counts.completed, 1);
    const data = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    assert.equal(data.activeBatchId, null);
    const b = await f.start({ ...taskArgs, writeScopes: ['other'] });
    assert.equal(b.batchId, 'batch-2');
    assert.equal(b.status, 'running');
});
test('batch close surfaces failed tasks as blocked without hiding them', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs);
    f.states.set(a.sessionId, { running: false, queue: [], pendingInput: [] });
    finishChild(f, a, 'NOT_VERIFIED', 'BLOCKED');
    const closed = await f.tasks.batch(f.root, { action: 'close' });
    assert.equal(closed.status, 'blocked');
    assert.equal(closed.counts.failed, 1);
    assert.equal(closed.tasks[0].status, 'failed');
    assert.match(closed.reviewScope, /task-1/);
});
test('batch tool is coordinator-only and rejects worker agents', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs);
    const definition = f.definitions.get('pstack_task_batch').definition;
    await assert.rejects(definition.execute({ action: 'status' }, { agent: f.agents.get(a.sessionId) }), /Task tools require/);
    const status = await definition.execute({ action: 'status' }, { agent: f.root });
    assert.equal(status.batchId, 'batch-1');
});
test('preemptiveFiles validation rejects non-exact, escaping and secret paths', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    await assert.rejects(f.start({ ...taskArgs, writeScopes: ['lib'], preemptiveFiles: ['lib/a.js'] }), /exact writeScopes entries/);
    await assert.rejects(f.start({ ...taskArgs, writeScopes: ['lib/a.js'], preemptiveFiles: ['../lib/a.js'] }), /relative paths/);
    await assert.rejects(f.start({ ...taskArgs, writeScopes: ['lib/a.js'], preemptiveFiles: ['.git/config'] }), /module path/);
});
test('an existing directory cannot be a preemptiveFile and contained files keep directory-scope semantics', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    await mkdir(join(f.cwd, 'lib'));
    // A directory scope is not an exact file: reject it as preemptive.
    await assert.rejects(f.start({ ...taskArgs, writeScopes: ['lib'], preemptiveFiles: ['lib'] }), /exact files, not directories/);
    // An explicit trailing slash is always a non-file spelling, even for a file.
    await assert.rejects(f.start({ ...taskArgs, writeScopes: ['lib/a.js'], preemptiveFiles: ['lib/a.js/'] }), /trailing slash/);
    // The directory scope alone remains a normal scope: a contained file edit is
    // allowed without any file lease, and no directory lease can be smuggled in.
    const scoped = await f.start({ ...taskArgs, writeScopes: ['lib'] });
    assert.deepEqual(scoped.preemptiveFiles, []);
    const child = f.agents.get(scoped.sessionId).session;
    assert.equal(f.tasks.writeDenial(child, f.cwd, { path: 'lib/a.js' }), undefined);
});
test('decomposed filenames normalize to NFC so an NFC file lease satisfies writeDenial', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const decomposed = 'cafe\u0301.js';
    const nfc = decomposed.normalize('NFC');
    const task = await f.start({ title: 'Unicode file', prompt: 'x',
        writeScopes: [decomposed], preemptiveFiles: [decomposed] });
    assert.equal(task.status, 'running');
    assert.deepEqual(task.preemptiveFiles, [nfc]);
    assert.deepEqual(task.resourcePools[0], { name: `file:${nfc}`, candidates: [`file:${nfc}`] });
    const child = f.agents.get(task.sessionId).session;
    // The decomposed spelling still requires the lease and matches once acquired.
    assert.match(required(f.tasks.writeDenial(child, f.cwd, { file_path: decomposed })), /file:/);
    const agent = f.agents.get(task.sessionId);
    const lease = await f.definitions.get('pstack_resource').definition.execute({ action: 'acquire', pools: [`file:${nfc}`], timeoutSeconds: 2 }, { agent });
    assert.equal(lease.status, 'acquired');
    assert.equal(f.tasks.writeDenial(child, f.cwd, { file_path: decomposed }), undefined);
});
test('a failed batch close retains the active batch in cache and on a repaired reload', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs);
    f.states.set(a.sessionId, { running: false, queue: [], pendingInput: [] });
    finishChild(f, a);
    await f.tasks.list(f.root); // finalize and persist the completed child
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const original = await readFile(path, 'utf8');
    await rm(path);
    await mkdir(path);
    await assert.rejects(f.tasks.batch(f.root, { action: 'close' }));
    // The cached activeBatchId survives the failed close (not cleared in memory).
    assert.equal((await f.tasks.batch(f.root, { action: 'status' })).batchId, 'batch-1');
    // After repairing the store, a fresh load still sees the same active batch.
    await rm(path, { recursive: true });
    await writeFile(path, original);
    assert.equal((await f.make().batch(f.root, { action: 'status' })).batchId, 'batch-1');
});
test('preemptiveFiles rejects leading/trailing whitespace but a normal file still works', async (t) => {
    const f = await fixture(t, { concurrency: 3 });
    await f.tasks.setEnabled('root', true);
    // resourcePools() trims identifiers, so a trailing-space file:<path> lease no
    // longer equals the untrimmed name writeDenial() compares. Reject it up front.
    await assert.rejects(f.start({ ...taskArgs, writeScopes: ['report.txt '], preemptiveFiles: ['report.txt '] }), /leading or trailing whitespace/);
    await assert.rejects(f.start({ ...taskArgs, writeScopes: [' report.txt'], preemptiveFiles: [' report.txt'] }), /leading or trailing whitespace/);
    // Whitespace can also appear only after normalization: `report.txt /.` passes
    // a raw trim but collapses to a trailing-space file name.
    await assert.rejects(f.start({ ...taskArgs, writeScopes: ['report.txt /.'], preemptiveFiles: ['report.txt /.'] }), /leading or trailing whitespace/);
    // Internal spaces remain valid and the implicit file pool stays exact.
    const spaced = await f.start({ title: 'Edit spaced file', prompt: 'x',
        writeScopes: ['my report.txt'], preemptiveFiles: ['my report.txt'] });
    assert.equal(spaced.status, 'running');
    assert.deepEqual(spaced.preemptiveFiles, ['my report.txt']);
    assert.deepEqual(spaced.resourcePools, [{ name: 'file:my report.txt', candidates: ['file:my report.txt'] }]);
    // A plain file still works end to end.
    const plain = await f.start({ title: 'Edit plain file', prompt: 'x',
        writeScopes: ['report.txt'], preemptiveFiles: ['report.txt'] });
    assert.equal(plain.status, 'running');
    assert.deepEqual(plain.preemptiveFiles, ['report.txt']);
    assert.deepEqual(plain.resourcePools, [{ name: 'file:report.txt', candidates: ['file:report.txt'] }]);
});
test('cold batch status observes without dispatching queued work and a later operation resumes', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const a = await f.start({ ...taskArgs, writeScopes: ['module-a'] });
    const b = await f.start({ ...taskArgs, writeScopes: ['module-b'] });
    assert.equal(a.status, 'running');
    assert.equal(b.status, 'queued');
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
    // Persist a tree whose only unfinished task is a queued shared task with no
    // live peer. A free scheduler slot means any unintended dispatch is visible.
    const file = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const data = JSON.parse(await readFile(file, 'utf8'));
    data.tasks.find((task) => task.id === a.id).status = 'completed';
    await writeFile(file, JSON.stringify(data, null, 2) + '\n');
    // A second service instance cold-loads the tree to report batch status.
    const cold = f.make();
    const status = await cold.batch(f.root, { action: 'status' });
    assert.equal(status.batchId, 'batch-1');
    assert.equal(status.counts.total, 2);
    assert.equal(status.counts.completed, 1);
    assert.equal(status.counts.unfinished, 1);
    // The cold load must not schedule the queued worker, directly or via wake.
    await new Promise(resolve => setTimeout(resolve, 900));
    assert.equal(JSON.parse(await readFile(file, 'utf8')).tasks.find((task) => task.id === b.id).status, 'queued');
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
    // A subsequent normal operation still progresses the queued task.
    const listed = await cold.list(f.root);
    assert.equal((await f.started(listed.find((task) => task.id === b.id), cold)).status, 'running');
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 2);
});
for (const outcome of ['release', 'cancel', 'throw', 'cancel-waits-for-write'])
    test(`native edit keeps its file lease through ${outcome}`, { timeout: 4000 }, async (t) => {
        const f = await fixture(t);
        const hooks = new Map();
        const runtime = registerSessionRuntime({ ...f.ctx, on: (key, fn) => hooks.set(key, fn) }, f.settings, { isActive: (session) => session.active });
        runtime.attachWorkspaceTasks(f.tasks);
        await f.tasks.setEnabled('root', true);
        const args = { ...taskArgs, writeScopes: ['shared.js'], preemptiveFiles: ['shared.js'] };
        const a = await f.start(args), b = await f.start(args);
        const agent = f.agents.get(a.sessionId);
        const resource = (task, request) => f.definitions.get('pstack_resource').definition.execute(request, { agent: f.agents.get(task.sessionId) });
        const acquire = { action: 'acquire', timeoutSeconds: 0 };
        const lease = await resource(a, acquire);
        const release = { action: 'release', leaseId: lease.leaseId };
        const exec = { agent, name: 'edit', arguments: { file_path: 'shared.js' } };
        const run = (next) => hooks.get('tools/execute')(exec, next);
        const entered = deferred(), gate = deferred();
        const writing = run(async () => {
            entered.resolve();
            await gate.promise;
            if (outcome === 'throw')
                throw new Error('native edit failed');
            return { isError: false };
        });
        await entered.promise;
        await assert.rejects(resource(a, release), /active file write/);
        if (outcome === 'cancel')
            assert.equal((await f.tasks.cancel(f.root, a.id)).status, 'cancelling');
        assert.equal((await resource(b, acquire)).status, 'busy');
        assert.equal((await f.tasks.get(f.root, a.id)).resource.state, 'held');
        if (outcome === 'cancel-waits-for-write') {
            const cancel = f.services.sessionController.cancel;
            f.services.sessionController.cancel = async (request) => {
                gate.resolve();
                await writing;
                return cancel(request);
            };
            assert.equal((await f.tasks.cancel(f.root, a.id)).status, 'cancelled');
        }
        gate.resolve();
        if (outcome === 'throw')
            await assert.rejects(writing, /native edit failed/);
        else
            await writing;
        if (outcome.startsWith('cancel'))
            assert.equal((await f.tasks.get(f.root, a.id)).status, 'cancelled');
        else
            await resource(a, release);
        assert.equal((await resource(b, acquire)).status, 'acquired');
        await assert.rejects(run(() => assert.fail('stale write dispatched')), /禁止写入|file:shared.js/);
    });
test('a full closed batch frees all 32 slots and keeps task lookup and history across reload', async (t) => {
    const f = await fixture(t, { fail: 'session' });
    await f.tasks.setEnabled('root', true);
    for (let n = 0; n < 32; n++)
        assert.equal((await f.start(taskArgs)).status, 'failed');
    await assert.rejects(f.start(taskArgs), /at most 32/);
    const closed = await f.tasks.batch(f.root, { action: 'close' });
    assert.equal(closed.counts.failed, 32);
    const data = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    assert.deepEqual(data.tasks, []);
    assert.deepEqual(data.archivedBatches, ['batch-1']);
    const restored = f.make();
    assert.deepEqual(await restored.list(f.root), []);
    assert.equal((await restored.get(f.root, 'task-1')).error, 'session failed');
    assert.deepEqual(await restored.batch(f.root, { action: 'status', batchId: 'batch-1' }), closed);
    const next = await f.started(restored.create(f.root, taskArgs), restored);
    assert.equal(next.id, 'task-33');
    assert.equal(next.batchId, 'batch-2');
    await assert.rejects(restored.batch(f.root, { action: 'close', batchId: 'batch-1' }), /active batch/);
    await restored.batch(f.root, { action: 'close' });
    const tool = f.definitions.get('pstack_task_batch').definition;
    assert.deepEqual(await tool.execute({ action: 'history' }, { agent: f.root }), { batchIds: ['batch-2', 'batch-1'], nextOffset: null });
});
test('retry of an archived failure restores the retry chain and closeout evidence after reload', async (t) => {
    const f = await fixture(t);
    f.runtime.taskId = () => 'review-turn';
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs);
    f.states.get(a.sessionId).running = false;
    finishChild(f, a, 'NOT_VERIFIED', 'BLOCKED');
    await f.tasks.batch(f.root, { action: 'close' });
    assert.equal((await f.tasks.closeoutIssues(f.root.session, 'review-turn')).length, 1);
    const b = await f.started(f.tasks.retry(f.root, a.id));
    f.states.get(b.sessionId).running = false;
    finishChild(f, b);
    const receipt = f.agents.get(b.sessionId).session.events.find((event) => event.type === 'tool/result');
    receipt.data.message.content[0].text = JSON.stringify({ verdict: 'VERIFIED', writingEvidence: [{ path: 'lib/main.js', route: 'fixture' }] });
    await f.tasks.batch(f.root, { action: 'close' });
    const restored = f.make();
    assert.deepEqual(await restored.closeoutIssues(f.root.session, 'review-turn'), []);
    assert.equal((await restored.get(f.root, a.id)).retriedBy, b.id);
    assert.equal((await restored.get(f.root, b.id)).retryOf, a.id);
    assert.equal(restored.proofs('root', 'review-turn')[0].path, 'lib/main.js');
    await assert.rejects(restored.retry(f.root, a.id), /successor/);
});
test('pre-archive stores migrate inline closed batches and preserve the next batch number', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const file = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const data = JSON.parse(await readFile(file, 'utf8'));
    delete data.archivedBatches;
    data.tasks = [{ id: 'task-1', batchId: 'batch-1', status: 'completed', result: 'legacy result' }];
    data.nextId = 2;
    await writeFile(file, JSON.stringify(data));
    const old = f.make();
    assert.deepEqual((await old.batch(f.root, { action: 'history' })).batchIds, ['batch-1']);
    const restored = f.make();
    assert.equal((await restored.get(f.root, 'task-1')).result, 'legacy result');
    const next = await f.started(restored.create(f.root, taskArgs), restored);
    assert.equal(next.batchId, 'batch-2');
});
test('long normalized paths share compact exclusive pools across workers and restart', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const path = 'src/' + 'nested/'.repeat(20) + 'café.js';
    const args = (file) => ({ ...taskArgs, writeScopes: [file], preemptiveFiles: [file] });
    const a = await f.start(args(path)), b = await f.start(args(path.normalize('NFD')));
    const pool = a.resourcePools[0].name;
    assert.match(pool, /^file-sha256:[a-f0-9]{64}$/);
    assert.equal(b.resourcePools[0].name, pool);
    assert.ok(required(f.calls.find(([name]) => name === 'prompt'))[1].content[0].text.includes(JSON.stringify({ [path]: pool })));
    const run = (task, request) => f.definitions.get('pstack_resource').definition.execute(request, { agent: f.agents.get(task.sessionId) });
    const request = { action: 'acquire', pools: [pool], timeoutSeconds: 0 };
    const held = await run(a, { ...request, pools: ['file:' + path] });
    assert.equal(held.resources[0].name, pool);
    const restored = f.make();
    await restored.isEnabled('root');
    const deny = (task) => restored.writeDenial(f.agents.get(task.sessionId).session, f.cwd, { path });
    assert.equal(deny(a), undefined);
    assert.ok(required(deny(b)).includes(pool));
    assert.equal((await run(b, request)).status, 'busy');
    await run(a, { action: 'release', leaseId: held.leaseId });
    assert.equal((await run(b, request)).status, 'acquired');
    assert.equal(deny(b), undefined);
    await assert.rejects(restored.create(f.root, { ...taskArgs, resourcePools: [{ name: 'x'.repeat(129), candidates: ['board'] }] }), /Invalid resource/);
});
test('workspace Stop sends sibling cancellations without waiting for a stalled child', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const a = await f.start(taskArgs), b = await f.start({ ...taskArgs, writeScopes: ['docs'] });
    const controller = f.services.sessionController, cancel = controller.cancel;
    const started = deferred(), gate = deferred();
    controller.cancel = async (request) => {
        if (request.sessionId === a.sessionId)
            await gate.promise;
        else
            started.resolve();
        return cancel(request);
    };
    f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    await started.promise;
    assert.equal(f.states.get(a.sessionId).running, true);
    assert.equal(f.states.get(b.sessionId).running, false);
    gate.resolve();
    assert.deepEqual((await f.tasks.list(f.root)).map((task) => task.status), ['cancelled', 'cancelled']);
});
async function fullFixture(t, options = {}) {
    const f = await fixture(t, { concurrency: 0, ...options });
    await f.tasks.setEnabled('root', true);
    const controller = f.services.sessionController;
    const prompt = controller.prompt;
    controller.prompt = (request) => {
        f.states.get(request.sessionId).running = true;
        return prompt(request);
    };
    const run = (name, agent, args, extra = {}) => f.definitions.get(name).definition.execute(args, {
        agent, signal: new AbortController().signal, ...extra
    });
    // Existing scheduler fixtures start with a prepared workflow. The public
    // coordinator tool below never receives the workflow fields.
    const dispatch = (title, extra = {}) => f.tasks.full.dispatch(f.root, { title, prompt: title, ...extra }, title);
    const work = (task, args) => run('pstack_work', f.agents.get(task.sessionId), args);
    const check = (task) => run('pstack_check', f.agents.get(task.sessionId), { suite: 'node' });
    f.services.tools.execute = async (request) => {
        const cmd = JSON.parse(request.calls[0].arguments).command;
        assert.match(cmd, /sandbox-exec|bwrap/);
        assert.match(cmd, /node (?:--test|task-check\.mjs')$/);
        return { results: [{ result: { isError: false, value: { exitCode: 0, stdout: { text: 'tests 1 passed' } } } }] };
    };
    const stop = (task) => {
        const session = f.agents.get(task.sessionId).session;
        session.append('turn/end', { reason: { kind: 'completed' } });
        f.states.get(task.sessionId).running = false;
    };
    const view = () => f.tasks.full.center('root');
    const sync = () => f.tasks.list(f.root);
    const plan = (task, path, extra = {}) => work(task, { action: 'register', plan: 'edit', writeScopes: [path], ...extra });
    // Scheduler fixtures without a Node test file use a mocked task assertion.
    const checkTask = (task, script = 'node task-check.mjs') => run('pstack_check', f.agents.get(task.sessionId), { suite: 'custom', script });
    const finishTask = (task, script = 'node task-check.mjs') => finish(task, script);
    const finish = async (task, script) => {
        if (script)
            await checkTask(task, script);
        else
            await check(task);
        await work(task, { action: 'report', verdict: 'PASS', evidence: 'suite passed' });
        stop(task);
        await sync();
    };
    const start = async (title, extra = {}) => f.started(dispatch(title, extra));
    const control = (goalId, args, actor) => f.tasks.full.control('root', { goalId, ...args }, actor);
    return { ...f, dispatch, start, work, check, checkTask, plan, stop, view, sync, finish, finishTask, control };
}
async function snapshotFixture(t, native = false) {
    const f = await fullFixture(t);
    const file = 'draft.txt', path = join(f.cwd, file);
    const original = 'user draft before the task\n';
    await writeFile(path, original);
    if (native)
        intakeRequest(f, 'Update draft.txt');
    const task = native ? await forward(f) : await f.start('Update draft.txt');
    if (!native)
        await f.plan(task, file);
    const session = f.agents.get(task.sessionId).session;
    const write = (content, beforeWrite) => f.tasks.withWriteLease(session, f.cwd, { file_path: file, content }, async () => {
        if (beforeWrite)
            await beforeWrite();
        await writeFile(path, content);
    }, 'write');
    const read = () => readFile(path, 'utf8');
    const row = async (service = f.tasks) => {
        const goal = (await service.full.center('root')).goals.find((g) => g.id === task.goalId);
        return required(goal.tasks.find((item) => item.id === task.id));
    };
    const control = (action, snapshotId, service = f.tasks) => service.full.centerControl('root', { action, goalId: task.goalId, revision: task.revision, taskId: task.id, snapshotId });
    assert.equal((await row()).snapshot, undefined);
    await write('first edit');
    const snapshot = required((await row()).snapshot);
    assert.ok(snapshot.id);
    assert.equal(snapshot.count, 1);
    assert.equal(snapshot.state, 'saved');
    return { f, task, path, original, write, read, row, control, id: snapshot.id };
}
test('task snapshots: an uncommitted cancellation cannot release the original bytes', async (t) => {
    const { f, row, read, control, id } = await snapshotFixture(t);
    const file = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const data = await readFile(file);
    await rm(file);
    await mkdir(file);
    try {
        await assert.rejects(control('cancel'));
        assert.equal((await row()).snapshot?.id, id);
        assert.equal(await read(), 'first edit');
    }
    finally {
        await rm(file, { recursive: true });
        await writeFile(file, data);
    }
});
test('task snapshots: ordinary cancellation keeps the last edit and releases its snapshot', async (t) => {
    const { f, row, read, write, control } = await snapshotFixture(t);
    await write('last edit');
    await control('cancel');
    assert.equal((await row()).status, 'cancelled');
    assert.equal((await row()).snapshot, undefined);
    assert.equal(await read(), 'last edit');
    await f.unload();
    assert.equal((await row(f.make())).snapshot, undefined);
});
for (const retry of ['cancel', 'cancel-rollback']) {
    test('task snapshots: a rejected stop leaves the user free to retry ' + retry, async (t) => {
        const { f, row, original, read, control, id } = await snapshotFixture(t);
        const cancel = f.services.sessionController.cancel;
        f.services.sessionController.cancel = async () => ({ accepted: false });
        await assert.rejects(control('cancel-rollback', id), /rejected cancellation/);
        assert.equal((await row()).snapshot?.state, 'saved');
        assert.equal(await read(), 'first edit');
        f.services.sessionController.cancel = cancel;
        await control(retry, id);
        assert.equal((await row()).status, 'cancelled');
        assert.equal((await row()).snapshot, undefined);
        assert.equal(await read(), retry === 'cancel' ? 'first edit' : original);
    });
}
for (const interrupt of [true, false]) {
    test('task snapshots: exact edit receipts protect edits before tool return, external change=' + interrupt, async (t) => {
        const { f, task, row, original, read, path, control, id } = await snapshotFixture(t);
        const session = f.agents.get(task.sessionId).session;
        await f.tasks.withWriteLease(session, f.cwd, { file_path: 'draft.txt', old_string: 'first', new_string: 'second' }, async () => {
            await writeFile(path, 'second edit');
            if (interrupt)
                await writeFile(path, 'user edit');
        }, 'edit');
        await assert.rejects(control('cancel-rollback', id), /快照已变化/);
        const current = required((await row()).snapshot).id;
        await control('cancel-rollback', current);
        assert.equal(await read(), interrupt ? 'user edit' : original);
        assert.equal((await row()).snapshot?.state, interrupt ? 'conflict' : undefined);
        if (interrupt)
            await control('keep-files', current);
    });
}
test('task snapshots: pause and restart preserve the first preimage through repeated writes', async (t) => {
    const { f, task, row, original, read, write, control } = await snapshotFixture(t);
    await write('second edit');
    const id = required((await row()).snapshot).id;
    await control('pause');
    assert.equal((await row()).paused, true);
    await f.unload();
    const restored = f.make();
    const snapshot = required((await row(restored)).snapshot);
    assert.equal(snapshot.id, id);
    assert.equal(snapshot.count, 1);
    await assert.rejects(restored.full.control('root', { action: 'cancel-rollback', goalId: task.goalId,
        revision: task.revision, taskId: task.id, snapshotId: id }));
    await assert.rejects(control('cancel-rollback', 'stale-' + id, restored));
    assert.equal(await read(), 'second edit');
    await control('cancel-rollback', id, restored);
    assert.equal(await read(), original);
    assert.equal((await row(restored)).status, 'cancelled');
    assert.equal((await row(restored)).snapshot, undefined);
});
for (const native of [false, true])
    test('task snapshots: rollback waits for the in-flight write, native=' + native, { timeout: 8000 }, async (t) => {
        const { f, task, row, original, read, write, control } = await snapshotFixture(t, native);
        const entered = deferred(), gate = deferred();
        const writing = write('last in-flight edit', async () => { entered.resolve(); await gate.promise; });
        try {
            await Promise.race([entered.promise, writing.then(() => assert.fail('write skipped'))]);
            const id = required((await row()).snapshot).id;
            await control('cancel-rollback', id);
            const current = await row();
            assert.equal(current.status, 'cancelling');
            assert.equal(current.snapshot?.state, 'pending');
            assert.equal(await read(), 'first edit');
        }
        finally {
            gate.resolve();
            await writing;
        }
        await waitForFull(f, g => g.tasks.some((item) => item.id === task.id && item.status === 'cancelled' && !item.snapshot), task.goalId);
        assert.equal(await read(), original);
    });
test('task snapshots: changing foreground mode keeps the background baseline and protects a later Lite edit', async (t) => {
    const { f, row, path, read, control, id } = await snapshotFixture(t, true);
    const skill = foregroundMode(f);
    await skill('pstack');
    await skill('pstack-off');
    await f.tasks.withWriteLease(f.root.session, f.cwd, { file_path: 'draft.txt', content: 'Lite' }, () => writeFile(path, 'Lite'), 'write');
    await skill('pstack');
    assert.equal((await row()).snapshot?.id, id);
    await control('cancel-rollback', id);
    assert.equal((await row()).snapshot?.state, 'conflict');
    assert.equal(await read(), 'Lite');
    await control('keep-files', id);
});
test('task snapshots: failed delivery keeps recovery data and rollback protects a newer user edit', async (t) => {
    const { f, task, row, read, path, control, id } = await snapshotFixture(t);
    await f.work(task, { action: 'report', verdict: 'BLOCKED', evidence: 'service unavailable' });
    f.stop(task);
    await f.sync();
    assert.equal((await row()).status, 'failed');
    assert.equal((await row()).snapshot?.id, id);
    await writeFile(path, 'new user edit');
    try {
        await control('rollback', id);
    }
    catch (error) {
        assert.ok(error instanceof Error);
    }
    const conflict = required((await row()).snapshot);
    assert.equal(conflict.state, 'conflict');
    assert.ok(conflict.issue);
    assert.equal(await read(), 'new user edit');
    await control('keep-files', conflict.id);
    assert.equal((await row()).snapshot, undefined);
    assert.equal(await read(), 'new user edit');
});
test('task snapshots: successful native worker delivery releases its original bytes', async (t) => {
    const { f, task, row, read } = await snapshotFixture(t, true);
    await naturalReply(f, task, 'Updated draft.txt');
    assert.equal((await row()).status, 'completed');
    assert.equal((await row()).snapshot, undefined);
    assert.equal(await read(), 'first edit');
    await f.unload();
    assert.equal((await row(f.make())).snapshot, undefined);
});
test('Full intake commits ten independent Lite jobs without waiting, deduplicates and guards design', async (t) => {
    const f = await fullFixture(t);
    const requests = Array.from({ length: 10 }, (_, i) => 'goal' + i);
    const receipts = await Promise.all(requests.map(title => f.dispatch(title)));
    assert.equal((await f.dispatch(requests[0])).goalId, receipts[0].goalId);
    const tasks = await Promise.all(receipts.map(r => f.started(r)));
    assert.equal(tasks.filter(t => t.mode === 'lite' && t.status === 'running').length, 10);
    assert.equal(f.calls.filter(([kind]) => kind === 'wait').length, 0);
    assert.equal((await f.view()).goals.length, 10);
    const agent = f.agents.get(tasks[0].sessionId);
    assert.equal(f.tasks.visible(agent), false);
    for (const name of ['bash', 'write', 'workflow', 'subagent', 'pstack_implement', 'pstack_task_create']) {
        assert.ok(f.tasks.full.denial({ agent, name }, agent.session), name);
    }
    assert.ok(f.tasks.full.denial({ agent: f.root, name: 'wait_agent' }, f.root.session));
    assert.ok(f.tasks.writeDenial(agent.session, f.cwd, { path: 'a' }));
    await f.plan(tasks[0], 'a');
    assert.equal(f.tasks.writeDenial(agent.session, f.cwd, { path: 'a' }), undefined);
    assert.ok(f.tasks.writeDenial(agent.session, f.cwd, { path: 'b' }));
    await f.plan(tasks[0], 'b');
    assert.equal(f.tasks.writeDenial(agent.session, f.cwd, { path: 'b' }), undefined);
    await assert.rejects(f.work(tasks[0], { action: 'report', verdict: 'PASS', evidence: 'self report' }), /evidence/);
    const restored = f.make();
    assert.equal((await restored.full.center('root')).goals.length, 10);
    assert.equal(restored.assignment(agent.session).mode, 'lite');
});
test('Full plans serialize cross-goal conflicts and resume on release, with independent acceptance and repair', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('A'), b = await f.start('B');
    const agent = f.agents.get(a.sessionId);
    agent.session.append('sandbox/mode', { mode: 'workspace-write' });
    const mode = () => agent.session.events.findLast((e) => e.type === 'sandbox/mode').data.mode;
    const filters = new Set();
    agent.ctx = { get: (name) => name === 'tools' ? { restrict({ deny }) {
                filters.add(deny);
                return () => filters.delete(deny);
            } } : undefined };
    await f.plan(a, 'src');
    assert.equal((await f.plan(b, 'src/a')).parked, 'resources');
    f.stop(b);
    await f.sync();
    assert.equal((await f.view()).goals[1].tasks[0].status, 'parked');
    await f.finish(a);
    const group = (await f.view()).goals[0];
    assert.equal(group.status, 'acceptance');
    const acceptance = await f.started(group.tasks.at(-1));
    assert.equal(acceptance.sessionId, a.sessionId);
    assert.equal(mode(), 'read-only');
    assert.ok([...filters].some(d => d.includes('write')));
    const waiting = (await f.view()).goals[1].tasks[0];
    assert.equal(waiting.status, 'parked');
    assert.deepEqual(waiting.blockers, [acceptance.id]);
    assert.equal(acceptance.mode, 'standard');
    assert.ok(f.tasks.writeDenial(f.agents.get(acceptance.sessionId).session, f.cwd, { path: 'src' }));
    await f.work(acceptance, { action: 'report', verdict: 'ISSUES', taskId: a.id, evidence: 'broken contract' });
    f.stop(acceptance);
    await f.sync();
    assert.equal((await f.started((await f.view()).goals[1].tasks[0])).status, 'running');
    await f.control(b.goalId, { action: 'cancel-goal' });
    const repair = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(repair.role, 'repair');
    assert.equal(repair.sessionId, a.sessionId);
    assert.equal(mode(), 'workspace-write');
    assert.ok(![...filters].some(d => d.includes('write')));
    assert.ok(f.tasks.writeDenial(agent.session, f.cwd, { path: 'src' }));
    await f.plan(repair, 'other');
    await f.finish(repair);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(review.sessionId, a.sessionId);
    assert.equal(mode(), 'read-only');
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'integration passed', coverage: ['integration passed'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    assert.equal((await f.view()).goals[0].status, 'verified');
});
test('Full upgrade can only be approved by the user, does not occupy a slot and cannot enable recursive workers', async (t) => {
    const f = await fullFixture(t, { concurrency: 1 });
    const a = await f.start('upgrade');
    await f.work(a, { action: 'upgrade', question: 'Need review' });
    f.stop(a);
    await f.sync();
    const b = await f.start('next');
    const request = { action: 'decide', approvalId: (await f.view()).goals[0].approvals[0].id, answer: 'approve' };
    await assert.rejects(f.control(a.goalId, request), /User approval/);
    await f.control(a.goalId, request, 'user');
    await assert.rejects(f.control(a.goalId, request, 'user'), /Stale/);
    await f.control(b.goalId, { action: 'cancel', taskId: b.id });
    const resumed = await f.started((await f.view()).goals[0].tasks[0]);
    assert.equal(resumed.mode, 'standard');
    assert.equal(resumed.sessionId, a.sessionId);
    const owner = f.agents.get(a.sessionId);
    assert.ok(f.tasks.full.denial({ agent: owner, name: 'pstack_task_create' }, owner.session));
    await f.plan(a, 'src');
    assert.equal(f.tasks.full.denial({ agent: owner, name: 'pstack_implement' }, owner.session), undefined);
    assert.ok(f.tasks.full.denial({ agent: { session: { id: 'nested' } }, name: 'subagent' }, owner.session));
});
test('Full question delegation, denial, amendments and cyclic dependencies', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('two', { tasks: [taskArgs, taskArgs] });
    const [a, b] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    await f.work(a, { action: 'upgrade', question: 'May I?' });
    f.stop(a);
    await f.sync();
    const decision = (await f.view()).goals[0].approvals[0];
    await f.control(a.goalId, { action: 'decide', approvalId: decision.id, answer: 'reject' }, 'user');
    await f.started((await f.view()).goals[0].tasks[0]);
    await assert.rejects(f.work(a, { action: 'upgrade', question: 'Again?' }), /declined/);
    await f.work(a, { action: 'question', question: 'Choose contract', choices: ['JSON', 'YAML'] });
    f.stop(a);
    await f.sync();
    const approvalId = (await f.view()).goals[0].approvals.at(-1).id;
    await f.control(a.goalId, { action: 'delegate', approvalId }, 'user');
    await f.control(a.goalId, { action: 'decide', approvalId, answer: 'JSON' });
    await f.started((await f.view()).goals[0].tasks[0]);
    await f.plan(a, 'src', { dependencies: [b.id] });
    await assert.rejects(f.plan(b, 'docs', { dependencies: [a.id] }), /Cyclic/);
    await f.control(a.goalId, { action: 'revise', taskIds: [a.id], prompt: 'Change scope' });
    const revised = (await f.view()).goals[0];
    assert.equal(revised.revision, 2);
    assert.equal(revised.tasks.filter((row) => row.revision === 2).length, 2);
    await f.started(revised.tasks.at(-1));
});
test('Full acceptance requires fresh proof per criterion and declared project suites', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('stale');
    await f.plan(a, 'src');
    await f.finish(a);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    await f.check(review);
    const report = { action: 'report', verdict: 'PASS', evidence: 'checked' };
    await assert.rejects(f.work(review, report), /coverage/);
    await writeFile(join(f.cwd, 'changed.js'), 'change');
    await assert.rejects(f.work(review, { ...report, coverage: ['proof'] }), /evidence|changed/);
    await f.check(review);
    await assert.rejects(f.work(review, { ...report, coverage: ['proof'] }), /changed/);
    await writeFile(join(f.cwd, 'package.json'), JSON.stringify({ scripts: { 'test:integration': 'node --test' } }));
    const b = await f.start('manifest');
    await f.plan(b, 'docs');
    await f.finish(b);
    const other = await f.started((await f.view()).goals[1].tasks.at(-1));
    await f.check(other);
    await assert.rejects(f.work(other, { ...report, coverage: ['proof'] }), /mandatory/);
});
test('Full acceptance bounds repair cycles and stops after two unsuccessful repairs', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('defect');
    await f.plan(a, 'src');
    await f.finish(a);
    for (let n = 0; n < 3; n++) {
        const review = await f.started((await f.view()).goals[0].tasks.at(-1));
        assert.equal(review.role, 'acceptance');
        await f.work(review, { action: 'report', verdict: 'ISSUES', taskId: a.id, evidence: 'broken' });
        f.stop(review);
        await f.sync();
        if (n === 2)
            break;
        const repair = await f.started((await f.view()).goals[0].tasks.at(-1));
        await f.plan(repair, 'src');
        await f.finish(repair);
    }
    const goal = (await f.view()).goals[0];
    assert.equal(goal.repairs, 2);
    assert.equal(goal.status, 'failed');
});
test('Full revisions expire pending approvals, pause and cancellation are scoped, stop-all is user-only', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('approval');
    await f.work(a, { action: 'upgrade', question: 'Need review' });
    f.stop(a);
    await f.sync();
    const approvalId = (await f.view()).goals[0].approvals[0].id;
    await f.control(a.goalId, { action: 'revise', taskIds: [a.id], prompt: 'new scope' });
    await assert.rejects(f.control(a.goalId, { action: 'decide', approvalId, answer: 'approve' }, 'user'), /Stale/);
    await f.started((await f.view()).goals[0].tasks.at(-1));
    const b = await f.start('independent');
    await f.control(b.goalId, { action: 'pause', taskId: b.id });
    assert.equal((await f.view()).goals[1].tasks[0].paused, true);
    await f.control(b.goalId, { action: 'resume', taskId: b.id });
    await f.started((await f.view()).goals[1].tasks[0]);
    await f.control(a.goalId, { action: 'cancel-goal' });
    assert.equal(f.states.get(b.sessionId).running, true);
    const c = await f.start('also active');
    await assert.rejects(f.control(null, { action: 'stop-all' }), /User approval/);
    const result = await f.control(null, { action: 'stop-all' }, 'user');
    assert.deepEqual(result.paused, [b.goalId, c.goalId]);
    const { goals } = await f.view();
    assert.equal(goals[0].status, 'cancelled');
    assert.ok(goals.slice(1).every((g) => g.tasks.every((t) => t.paused && t.status === 'parked')));
    await f.control(b.goalId, { action: 'resume', taskId: b.id });
    assert.equal((await f.started((await f.view()).goals[1].tasks[0])).status, 'running');
    assert.equal(f.states.get(c.sessionId).running, false);
});
test('Full routes incompatible declared interfaces to the coordinator and requires a new plan', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('contract', { tasks: [taskArgs, taskArgs] });
    const [a, b] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    await f.plan(a, 'api', { interfaces: ['load(id)'] });
    const result = await f.plan(b, 'ui', { interfaces: ['load(name)'] });
    assert.equal(result.parked, 'approval');
    f.stop(b);
    await f.sync();
    const decision = (await f.view()).goals[0].approvals[0];
    assert.equal(decision.authority, 'parent');
    assert.equal(decision.kind, 'conflict');
    await f.control(goal.goalId, { action: 'decide', approvalId: decision.id, answer: 'Use load(id)' });
    const resumed = await f.started((await f.view()).goals[0].tasks[1]);
    const session = f.agents.get(resumed.sessionId).session;
    assert.ok(f.tasks.writeDenial(session, f.cwd, { path: 'ui/a' }));
    await f.plan(resumed, 'ui', { interfaces: ['load(id)'] });
    assert.equal(f.tasks.writeDenial(session, f.cwd, { path: 'ui/a' }), undefined);
});
test('Full isolates the user message, combines matching questions and keeps the parent free on abort', async (t) => {
    const f = await fullFixture(t);
    f.tasks.full.notice(f.root, [{ source: { kind: 'user' }, content: [{ type: 'text', text: 'Implement original private wording' }] }]);
    const goal = await f.dispatch('interpreted task', { tasks: [taskArgs, taskArgs] });
    const [a, b] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    for (const [, request] of f.calls.filter(([kind]) => kind === 'prompt')) {
        assert.doesNotMatch(request.content[0].text, /original private wording/);
    }
    f.ctx.hooks.get('session/event')(f.root.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } });
    for (const task of [a, b]) {
        await f.work(task, { action: 'question', question: 'Which format?', choices: ['JSON', 'YAML'] });
        f.stop(task);
    }
    await f.sync();
    const group = (await f.view()).goals[0];
    assert.equal(group.original, 'Implement original private wording');
    assert.equal(group.approvals.length, 1);
    assert.equal(group.approvals[0].authority, 'user');
    assert.deepEqual(group.approvals[0].taskIds, [a.id, b.id]);
    await f.control(goal.goalId, { action: 'decide', approvalId: group.approvals[0].id, answer: 'JSON' }, 'user');
    const resumed = await Promise.all((await f.view()).goals[0].tasks.map((task) => f.started(task)));
    assert.ok(resumed.every(task => task.status === 'running'));
});
test('Full approvals use native DSH answers and reject task center decision injection', async (t) => {
    const f = await fullFixture(t), mounts = [];
    f.services.webServer = { register(spec) { mounts.push(spec); return () => { }; } };
    registerConfigRoute(f.ctx, f.settings, undefined, undefined, f.tasks);
    const asked = deferred(), reply = deferred();
    f.services.userQuestions = { ask(request) { asked.resolve(request); return reply.promise; } };
    const a = await f.start('approval UI');
    await f.work(a, { action: 'upgrade', question: 'Request /pstack' });
    f.stop(a);
    await f.sync();
    const request = async (body = undefined, headers = {}) => {
        let status, value = {};
        await mounts[0].handler({ url: '/api/dsh-pstack/goals?session=root', method: body ? 'POST' : 'GET',
            headers, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, { writeHead(code) { status = code; }, end(data) { value = JSON.parse(data); } });
        return { status, value };
    };
    const group = (await request()).value.goals[0];
    const body = { session: 'root', goalId: group.id, revision: group.revision, action: 'decide',
        approvalId: group.approvals[0].id, answer: 'approve' };
    const headers = { 'x-pstack-action': 'task-center' };
    assert.equal((await request(body)).status, 403);
    assert.equal((await request(body, { ...headers, 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await request(body, headers)).status, 409);
    assert.equal((await request({ ...body, action: 'delegate' }, headers)).status, 409);
    assert.equal((await request({ ...body, action: 'reopen', revision: 0 }, headers)).status, 409);
    const { agent, questions: [item] } = await asked.promise;
    assert.equal(agent, f.root);
    assert.equal(item.intent.kind, 'approval');
    assert.match(item.detail, /Request \/pstack/);
    assert.match(item.detail, /Standard/);
    assert.equal(group.tasks[0].mode, 'lite');
    const next = await f.start('new work during pending approval');
    assert.equal(next.status, 'running');
    reply.resolve({ answers: [{ id: item.id, selected: [item.intent.approve] }] });
    const worker = await waitForFull(f, (group) => group.tasks[0].status === 'running' && group.tasks[0]);
    assert.equal(worker.mode, 'standard');
    assert.equal((await f.view()).goals[0].approvals[0].actor, 'user');
});
async function waitForFull(f, select, goalId) {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
        const goals = (await f.view()).goals;
        const result = select(goalId ? goals.find((g) => g.id === goalId) : goals[0]);
        if (result)
            return result;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail('Background transition timed out');
}
test('Full native approval dismissal, redisplay and stale answers never grant access', async (t) => {
    const f = await fullFixture(t);
    const prompts = [], reply = deferred();
    f.services.userQuestions = { ask(request) {
            prompts.push(request);
            const [item] = request.questions;
            if (prompts.length === 1)
                return { answers: [{ id: item.id, selected: [], custom: 'approve' }] };
            return reply.promise;
        } };
    const task = await f.start('approval dismissal');
    await f.work(task, { action: 'upgrade', question: 'Need review' });
    f.stop(task);
    await f.sync();
    const a = await waitForFull(f, (g) => g.approvals[0].dismissed && g.approvals[0]);
    await f.sync();
    assert.equal(prompts.length, 1);
    assert.equal(a.status, 'pending');
    await f.tasks.full.centerControl('root', { action: 'reopen', goalId: task.goalId, approvalId: a.id });
    await waitForFull(f, () => prompts.length === 2);
    await f.control(task.goalId, { action: 'cancel-goal' });
    assert.ok(prompts[1].signal.aborted);
    const [item] = prompts[1].questions;
    reply.resolve({ answers: [{ id: item.id, selected: [item.intent.approve] }] });
    await f.sync();
    const group = (await f.view()).goals[0];
    assert.equal(group.tasks[0].mode, 'lite');
    assert.equal(group.approvals[0].status, 'cancelled');
});
test('Full native questions accept custom text, explicit delegation and user-only upgrades', async (t) => {
    const f = await fullFixture(t);
    let index = 0;
    f.services.userQuestions = { ask({ questions: [item] }) {
            const choices = [{ selected: [], custom: 'XML' }, { selected: [item.options.at(-1).label] },
                { selected: [item.intent?.reject] }];
            return { answers: [{ id: item.id, ...choices[index++] }] };
        } };
    const task = await f.start('ordinary questions');
    const ask = async (question, action = 'question') => {
        await f.work(task, { action, question });
        f.stop(task);
        await f.sync();
    };
    await ask('Format?');
    await waitForFull(f, (g) => g.tasks[0].status === 'running' && g.approvals[0].answer === 'XML');
    await ask('Who decides?');
    const approval = await waitForFull(f, (g) => g.delegate && g.approvals[1]);
    assert.equal(approval.authority, 'parent');
    await f.control(task.goalId, { action: 'decide', approvalId: approval.id, answer: 'parent' });
    await waitForFull(f, (g) => g.tasks[0].status === 'running');
    await ask('Review?', 'upgrade');
    const worker = await waitForFull(f, (g) => g.approvals[2]?.status === 'rejected' && g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(worker.mode, 'lite');
});
test('Full native questions keep a recommended worker choice separate from delegation', async (t) => {
    const f = await fullFixture(t);
    f.services.userQuestions = { ask: ({ questions: [item] }) => ({ answers: [{ id: item.id, selected: ['JSON'] }] }) };
    const task = await f.start('format choice');
    await f.work(task, { action: 'question', question: 'Format?', choices: ['JSON (Recommended)', 'CSV'] });
    f.stop(task);
    await f.sync();
    const goal = await waitForFull(f, g => g.tasks[0].status === 'running' ? g : undefined);
    assert.equal(goal.approvals[0].answer, 'JSON');
    assert.equal(goal.approvals[0].actor, 'user');
    assert.ok(!goal.delegate);
});
test('Full stop-all uses native confirmation and excludes later arrivals', async (t) => {
    const f = await fullFixture(t);
    const asked = deferred(), reply = deferred();
    f.services.userQuestions = { ask(request) { asked.resolve(request); return reply.promise; } };
    const original = await f.start('before');
    const stopping = f.tasks.full.centerControl('root', { action: 'stop-all' });
    const { questions: [item] } = await asked.promise;
    assert.match(item.id, /^pstack-approval-pause-all-/);
    assert.equal(item.intent.approve, '确认全部暂停');
    assert.equal(f.states.get(original.sessionId).running, true);
    const next = await f.start('after');
    reply.resolve({ answers: [{ id: item.id, selected: [item.intent.approve] }] });
    assert.deepEqual((await stopping).paused, [original.goalId]);
    assert.equal((await f.view()).goals[0].tasks[0].paused, true);
    assert.equal(f.states.get(next.sessionId).running, true);
});
test('Full stop-all fences late prompt admission and keeps queued workers paused', { timeout: 6000 }, async (t) => {
    const f = await fullFixture(t, { concurrency: 1 });
    const controller = f.services.sessionController;
    const prompt = controller.prompt;
    const entered = deferred(), gate = deferred();
    controller.prompt = async (request) => {
        entered.resolve(request.sessionId);
        await gate.promise;
        return prompt(request);
    };
    await f.dispatch('late prompt', { tasks: [taskArgs, taskArgs] });
    const sessionId = await entered.promise;
    await f.control(null, { action: 'stop-all' }, 'user');
    const [starting, queued] = (await f.view()).goals[0].tasks;
    assert.equal(starting.status, 'cancelling');
    assert.equal(queued.paused, true);
    gate.resolve();
    await waitForFull(f, (g) => g.tasks.every((t) => t.status === 'parked' && t.paused));
    assert.equal(f.states.get(sessionId).running, false);
    assert.equal(f.calls.filter(([name]) => name === 'create').length, 1);
});
test('Full stop-all retains the write lease until the edit drains and restores the saved plan', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('writer');
    await f.plan(a, 'src');
    const held = deferred(), gate = deferred();
    const write = f.tasks.withWriteLease(f.agents.get(a.sessionId).session, f.cwd, { file_path: 'src/x.js' }, async () => {
        held.resolve();
        await gate.promise;
    });
    await held.promise;
    await f.control(null, { action: 'stop-all' }, 'user');
    assert.equal((await f.view()).goals[0].tasks[0].status, 'cancelling');
    gate.resolve();
    await write;
    await waitForFull(f, (g) => g.tasks[0].paused);
    await f.control(a.goalId, { action: 'resume', taskId: a.id });
    const resumed = await waitForFull(f, (g) => g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(resumed.plan, 'edit');
    assert.deepEqual(resumed.writeScopes, ['src']);
});
function foregroundMode(f) {
    const session = f.root.session;
    const listeners = new Map(), state = createModeState();
    const mode = registerModeTracking({ ...f.ctx, on: (key, fn) => listeners.set(key, fn) }, f.settings, state);
    assert.ok('isActive' in mode);
    f.runtime.isLite = mode.isLite;
    session.deriveMessages = () => session.events.filter((e) => e.type === 'user/message').map((e) => e.data);
    return async (name) => {
        const message = { role: 'user', source: { kind: 'skill-invocation', form: 'instructions', name },
            content: [{ type: 'text', text: '/' + name }] };
        f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
        session.append('user/message', message);
        await listeners.get('session/event')(session, session.events.at(-1));
        session.active = mode.isActive(session);
        return state.query(session.id, { taskMode: await f.tasks.isEnabled(session.id) }).sessionMode;
    };
}
function endBackgroundWorker(f, task) {
    f.stop(task);
    const session = f.agents.get(task.sessionId).session;
    f.ctx.hooks.get('session/event')(session, session.events.at(-1));
}
test('Full background workers reach acceptance without polling and notify the parent once after verification', { timeout: 10000 }, async (t) => {
    const f = await fullFixture(t);
    // Only observe the passive UI projection. No list, get, wait or sync operation.
    const observe = (select) => waitForFull(f, select);
    await f.dispatch('integrated', { tasks: [taskArgs, taskArgs] });
    const workers = await observe((g) => g.tasks.every((row) => row.status === 'running') && g.tasks);
    for (const task of workers) {
        await f.plan(task, task.id);
        await f.check(task);
        await f.work(task, { action: 'report', verdict: 'PASS', evidence: 'local tests' });
        endBackgroundWorker(f, task);
    }
    const reviewer = await observe((g) => g.tasks.find((t) => t.role === 'acceptance' && t.status === 'running'));
    assert.ok(workers.every((worker) => worker.sessionId !== reviewer.sessionId));
    await f.check(reviewer);
    await f.work(reviewer, { action: 'report', verdict: 'PASS', coverage: ['both modules'], evidence: 'integration' });
    finishChild(f, reviewer);
    endBackgroundWorker(f, reviewer);
    const verified = await observe((g) => g.status === 'verified' && g.notified && g);
    assert.equal(verified.tasks.length, 3);
    assert.equal(f.calls.filter(([key]) => key === 'wait').length, 0);
    const prompts = f.calls.filter(([key, req]) => key === 'prompt' && req.sessionId === 'root');
    assert.equal(prompts.length, 1);
    assert.match(prompts[0][1].content[0].text, /"status":"verified"/);
    assert.match(prompts[0][1].content[0].text, /integration/);
});
test('Full keeps queued work and acceptance running after /pstack-off without waking the Lite chat', { timeout: 15000 }, async (t) => {
    const f = await fullFixture(t, { concurrency: 1 });
    const skill = foregroundMode(f);
    assert.equal(await skill('pstack'), 'full');
    const goal = await f.dispatch('integrated', { tasks: [taskArgs, taskArgs] });
    const first = await f.started(goal.tasks[0]);
    assert.equal(goal.tasks[1].status, 'queued');
    await f.plan(first, 'one');
    assert.equal(await skill('pstack-off'), 'lite');
    assert.equal(f.tasks.visible(f.root), false);
    assert.equal((await f.tasks.taskSwitchLock('root')).locked, true);
    await assert.rejects(f.tasks.list(f.root), /Task tools require/);
    // Only read the passive task center until re-entry. No parent refresh should drive the queue.
    const pass = async (task) => {
        await f.check(task);
        await f.work(task, { action: 'report', verdict: 'PASS', evidence: 'local tests' });
        endBackgroundWorker(f, task);
    };
    await pass(first);
    const second = await waitForFull(f, g => g.tasks[1].status === 'running' && g.tasks[1]);
    assert.equal(second.id, goal.tasks[1].id);
    await f.plan(second, 'two');
    await pass(second);
    const review = await waitForFull(f, g => g.tasks.find((task) => task.role === 'acceptance' && task.status === 'running'));
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'PASS', coverage: ['both modules'], evidence: 'integration' });
    finishChild(f, review);
    endBackgroundWorker(f, review);
    const verified = await waitForFull(f, g => g.status === 'verified' ? g : undefined);
    assert.equal(verified.notified, undefined);
    assert.equal(f.calls.some(([kind, req]) => kind === 'prompt' && req.sessionId === 'root'), false);
    assert.equal(await skill('pstack'), 'full');
    assert.equal(f.tasks.visible(f.root), true);
    assert.equal((await f.tasks.get(f.root, first.id)).status, 'completed');
    assert.equal((await f.view()).goals[0].id, goal.goalId);
});
test('Full interrupted test cannot reuse earlier passing evidence', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('repeat');
    await f.plan(task, 'src');
    await f.check(task);
    f.services.tools.execute = async () => ({ results: [] });
    await assert.rejects(f.check(task), /No terminal test result/);
    await assert.rejects(f.work(task, { action: 'report', verdict: 'PASS', evidence: 'old' }), /evidence/);
    const checks = (await f.view()).goals[0].tasks[0].checks;
    assert.deepEqual(checks.map((item) => item.passed), [true, false]);
});
test('Full dependencies follow retries for cycle checks and amendments', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('retry graph', { tasks: [taskArgs, taskArgs] });
    const [a, b] = await Promise.all(goal.tasks.map((task) => f.started(task)));
    await f.plan(b, 'ui', { dependencies: [a.id] });
    f.stop(b);
    await f.work(a, { action: 'report', verdict: 'BLOCKED', evidence: 'host unavailable' });
    f.stop(a);
    await f.sync();
    await f.control(goal.goalId, { action: 'retry', taskId: a.id });
    const next = await f.started((await f.view()).goals[0].tasks.at(-1));
    await assert.rejects(f.plan(next, 'api', { dependencies: [b.id] }), /Cyclic/);
    await f.control(goal.goalId, { action: 'revise', taskIds: [next.id], prompt: 'new endpoint' });
    const revised = (await f.view()).goals[0];
    assert.equal(revised.tasks.find((task) => task.id === b.id).status, 'cancelled');
    assert.equal(revised.tasks.filter((task) => task.revision === 2).length, 2);
    await Promise.all(revised.tasks.filter((task) => task.revision === 2).map((task) => f.started(task)));
});
// --- CR regression tests (19bccea..HEAD Full-mode findings) ---
test('Full cancelling one task progresses the goal and acceptance covers the remaining deliverable', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('partial cancel', { tasks: [taskArgs, taskArgs] });
    const [a, b] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    await f.control(goal.goalId, { action: 'cancel', taskId: a.id });
    // A cancelled sibling must not block the goal.
    assert.notEqual((await f.view()).goals[0].status, 'blocked');
    assert.equal((await f.view()).goals[0].tasks.find((row) => row.id === a.id).status, 'cancelled');
    await f.plan(b, 'src');
    await f.finish(b);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(review.role, 'acceptance');
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'integration passed', coverage: ['integration passed'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    assert.equal((await f.view()).goals[0].status, 'verified');
});
test('Full cancelling every worker cancels the goal without opening an empty acceptance', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('all cancelled', { tasks: [taskArgs, taskArgs] });
    const [a, b] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    await f.control(goal.goalId, { action: 'cancel', taskId: a.id });
    await f.control(goal.goalId, { action: 'cancel', taskId: b.id });
    const group = (await f.view()).goals[0];
    assert.equal(group.status, 'cancelled');
    assert.equal(group.tasks.filter((t) => t.role === 'acceptance').length, 0);
});
test('Full failed deliverable still fails the goal while siblings complete', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('failed blocks', { tasks: [taskArgs, taskArgs] });
    const [a, b] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    await f.work(a, { action: 'report', verdict: 'BLOCKED', evidence: 'host unavailable' });
    f.stop(a);
    await f.plan(b, 'src');
    await f.finish(b);
    assert.equal((await f.view()).goals[0].status, 'failed');
});
test('Full cancel-goal failure keeps the goal retryable and a later stop succeeds', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('stubborn');
    const cancel = f.services.sessionController.cancel;
    let failures = 0;
    f.services.sessionController.cancel = async (request) => {
        if (failures++ < 1)
            return { accepted: false };
        return cancel(request);
    };
    await assert.rejects(f.control(a.goalId, { action: 'cancel-goal' }), /rejected cancellation/);
    const mid = (await f.view()).goals[0];
    assert.notEqual(mid.status, 'cancelled');
    assert.equal(mid.tasks[0].status, 'cancelling');
    await f.control(a.goalId, { action: 'cancel-goal' });
    const done = (await f.view()).goals[0];
    assert.equal(done.status, 'cancelled');
    assert.equal(done.tasks[0].status, 'cancelled');
});
test('Full failed task cancellation is retryable and releases its scheduler slot', async (t) => {
    const f = await fullFixture(t, { concurrency: 1 });
    const a = await f.start('slot holder');
    const b = await f.start('waiting');
    assert.equal(b.status, 'queued');
    const cancel = f.services.sessionController.cancel;
    let failures = 0;
    f.services.sessionController.cancel = async (request) => {
        if (failures++ < 1)
            return { accepted: false };
        return cancel(request);
    };
    await assert.rejects(f.control(a.goalId, { action: 'cancel', taskId: a.id }), /rejected cancellation/);
    assert.equal((await f.view()).goals.find((g) => g.id === a.goalId).tasks[0].status, 'cancelling');
    await f.control(a.goalId, { action: 'cancel', taskId: a.id });
    const resumed = await f.started(f.tasks.get(f.root, b.id));
    assert.equal(resumed.status, 'running');
});
test('Full coordinators sharing a cwd serialize overlapping grants and resume after release', async (t) => {
    const f = await fullFixture(t);
    const bSession = { id: 'coord-B', header: { cwd: f.cwd, agentPreset: 'fixture' }, active: true, events: [],
        append(type, data) { this.events.push({ type, data }); }, snapshotEvents() { return this.events; } };
    f.agents.set('coord-B', { session: bSession });
    f.states.set('coord-B', { running: false, queue: [], pendingInput: [] });
    await f.tasks.setEnabled('coord-B', true);
    const dispatch = (agent, title) => f.tasks.full.dispatch(agent, { title, prompt: title }, title);
    const poll = async (agent, id) => {
        let task = await f.tasks.get(agent, id);
        const deadline = Date.now() + 3000;
        while (task.status === 'starting') {
            assert.ok(Date.now() < deadline, `startup timed out for ${id}`);
            await new Promise(r => setTimeout(r, 5));
            task = await f.tasks.get(agent, id);
        }
        return task;
    };
    const coordB = f.agents.get('coord-B');
    const a = await poll(f.root, (await dispatch(f.root, 'A')).tasks[0].id);
    const b = await poll(coordB, (await dispatch(coordB, 'B')).tasks[0].id);
    assert.equal(a.status, 'running');
    assert.equal(b.status, 'running');
    await f.plan(a, 'src');
    const blocked = await f.plan(b, 'src/a');
    assert.equal(blocked.parked, 'resources');
    assert.deepEqual(blocked.blockers, [a.id]);
    // B parks automatically once its worker idles. Observe the persisted tree
    // only: no manual list/get may drive the release below.
    const file = join(f.cwd, '.pstack', 'workspace-tasks', 'coord-B.json');
    const observe = async (id, want) => {
        const deadline = Date.now() + 3000;
        let status;
        while (Date.now() < deadline) {
            const data = JSON.parse(await readFile(file, 'utf8'));
            status = data.tasks.find((t) => t.id === id)?.status;
            if (status === want)
                return status;
            await new Promise(r => setTimeout(r, 10));
        }
        return status;
    };
    f.stop(b);
    assert.equal(await observe(b.id, 'parked'), 'parked');
    // Release A so the second coordinator can grant the overlapping scope.
    await f.control(a.goalId, { action: 'cancel', taskId: a.id });
    assert.equal(await observe(b.id, 'running'), 'running');
});
test('Full granted workers block overlapping legacy retries while disjoint work runs', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('granted full');
    await f.plan(a, 'src');
    // Legacy retry overlapping the granted Full worker must wait.
    const overlapping = await f.tasks.create(f.root, { ...taskArgs, writeScopes: ['src'] });
    assert.equal(overlapping.status, 'queued');
    // Disjoint legacy work may run concurrently.
    const disjoint = await f.started(f.tasks.create(f.root, { ...taskArgs, writeScopes: ['docs'] }));
    assert.equal(disjoint.status, 'running');
    // Release the Full worker and the overlapping legacy task proceeds.
    await f.control(a.goalId, { action: 'cancel', taskId: a.id });
    const deadline = Date.now() + 3000;
    let resumed = await f.tasks.get(f.root, overlapping.id);
    while (resumed.status !== 'running') {
        assert.ok(Date.now() < deadline, 'overlapping legacy retry never started');
        await new Promise(r => setTimeout(r, 5));
        resumed = await f.tasks.get(f.root, overlapping.id);
    }
    assert.equal(resumed.status, 'running');
});
test('Full revision preserves an unaffected pending approval and expires affected ones', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('approval isolation', { tasks: [taskArgs, taskArgs] });
    const [a, b] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    await f.work(a, { action: 'upgrade', question: 'May I?' });
    f.stop(a);
    await f.work(b, { action: 'question', question: 'Choose format', choices: ['JSON', 'YAML'] });
    f.stop(b);
    await f.sync();
    const before = (await f.view()).goals[0];
    const upgrade = before.approvals.find((x) => x.kind === 'upgrade');
    const question = before.approvals.find((x) => x.kind === 'question');
    assert.equal(upgrade.taskIds[0], a.id);
    assert.equal(question.taskIds[0], b.id);
    await f.control(goal.goalId, { action: 'revise', taskIds: [a.id], prompt: 'amend A' });
    const revised = (await f.view()).goals[0];
    assert.equal(revised.revision, 2);
    // B's question approval is preserved (same id, still pending), not re-asked.
    const kept = revised.approvals.find((x) => x.id === question.id);
    assert.ok(kept, 'unaffected approval was dropped');
    assert.equal(kept.status, 'pending');
    assert.equal(kept.revision, 2);
    // A's affected upgrade approval is expired and cannot bypass consent.
    const expired = revised.approvals.find((x) => x.id === upgrade.id);
    assert.equal(expired.status, 'expired');
    await assert.rejects(f.control(goal.goalId, { action: 'decide', approvalId: upgrade.id, answer: 'approve' }, 'user'), /Stale/);
    // One answer resumes B without a second approval.
    await f.control(goal.goalId, { action: 'decide', approvalId: question.id, answer: 'JSON' }, 'user');
    const resumed = await f.started(f.tasks.get(f.root, b.id));
    assert.equal(resumed.status, 'running');
    await f.control(goal.goalId, { action: 'cancel-goal' });
});
test('Full revision preserves task-specific acceptance criteria', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('criteria', { tasks: [
            { title: 'A', prompt: 'Edit A', criteria: ['a-only'] },
            { title: 'B', prompt: 'Edit B', criteria: ['b-only'] },
        ] });
    const [a] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    await f.control(goal.goalId, { action: 'revise', taskIds: [a.id], prompt: 'amend' });
    await f.started((await f.view()).goals[0].tasks.at(-1));
    const data = JSON.parse(await readFile(join(f.cwd, '.pstack', 'workspace-tasks', 'root.json'), 'utf8'));
    const replacement = data.tasks.find((t) => t.title === 'A' && t.revision === 2);
    assert.ok(replacement, 'replacement task missing');
    assert.notEqual(replacement.id, a.id);
    assert.deepEqual(replacement.criteria, ['a-only']);
    await f.control(goal.goalId, { action: 'cancel-goal' });
});
test('Full acceptance rejects ISSUES with an unknown taskId without blocking the goal', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('owner');
    await f.plan(a, 'src');
    await f.finish(a);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    await assert.rejects(f.work(review, { action: 'report', verdict: 'ISSUES', taskId: 'task-missing', evidence: 'broken' }), /deliverable.*top-level taskId.*task-1/);
    const group = (await f.view()).goals[0];
    assert.equal(group.status, 'acceptance');
    assert.equal(group.tasks.at(-1).status, 'running');
    // A valid completed owner still opens a repair.
    await f.work(review, { action: 'report', verdict: 'ISSUES', taskId: a.id, evidence: 'broken' });
    f.stop(review);
    await f.sync();
    await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal((await f.view()).goals[0].repairs, 1);
    await f.control(a.goalId, { action: 'cancel-goal' });
});
test('cargo zero-test targets do not fail a run with passing unit tests', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'pstack-cargo-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const task = { auditLog: '.pstack/task-sessions/cargo.tsv', writeScopes: [] };
    const exec = { agent: {}, signal: new AbortController().signal, callId: 'cargo-check' };
    const tool = (stdout) => ({ execute: async () => ({ results: [{ result: { isError: false, value: { exitCode: 0, stdout: { text: stdout } } } }] }) });
    const withTests = await runCheck(tool('running 3 tests\ntest tests::add ... ok\ntest tests::sub ... ok\ntest result: ok. 3 passed; 0 failed; 0 ignored\n\nrunning 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored\n'), exec, cwd, task, 'cargo');
    assert.equal(withTests.passed, true);
    const noTests = await runCheck(tool('running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored\n'), exec, cwd, task, 'cargo');
    assert.equal(noTests.passed, false);
    // Other suites keep their zero-test rejection.
    const nodeEmpty = await runCheck(tool('tests 0\npass 0\nfail 0\n'), exec, cwd, task, 'node');
    assert.equal(nodeEmpty.passed, false);
});
test('cargo retains long output and distinguishes passing tests from empty suites', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'pstack-cargo-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const task = { auditLog: '.pstack/task-sessions/cargo.tsv', writeScopes: [] };
    const exec = { agent: {}, signal: new AbortController().signal, callId: 'cargo-check' };
    const tool = (stdout, stderr = '') => ({ execute: async () => ({ results: [{ result: { isError: false,
                        value: { exitCode: 0, stdout: { text: stdout }, stderr: { text: stderr } } } }] }) });
    // A trailing empty doc-test target must not hide a passing unit test.
    const longPassing = 'test tests::unit ... ok\n' + 'warning: noise\n'.repeat(200) +
        'running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored\n';
    const cargo = await runCheck(tool(longPassing), exec, cwd, task, 'cargo');
    assert.equal(cargo.passed, true);
    assert.equal(cargo.output, longPassing);
    // The empty marker is followed by >2400 chars of stderr, so truncation would
    // hide it; the run must still reject.
    const empty = 'running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored\n';
    const stderr = 'warning: tail\n'.repeat(300);
    assert.equal((await runCheck(tool(empty, stderr), exec, cwd, task, 'cargo')).passed, false);
});
test('unscoped legacy writers conflict symmetrically with granted Full writers and readers', () => {
    const legacy = { writeScopes: [] }; // no goalId: owns the whole directory
    const fullWriter = { goalId: 'G', granted: true, writeScopes: ['src'] };
    const fullReader = { goalId: 'G', granted: true, writeScopes: [], readFiles: ['docs'] };
    for (const [a, b] of [[legacy, fullWriter], [fullWriter, legacy], [legacy, fullReader], [fullReader, legacy]]) {
        assert.equal(scopedConflict(a, b), true);
    }
    const scopedLegacy = { writeScopes: ['docs'] };
    assert.equal(scopedConflict(scopedLegacy, fullWriter), false);
    assert.equal(scopedConflict(fullWriter, scopedLegacy), false);
});
test('Full stop-all keeps tasks paused across restart until explicitly resumed', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('before');
    const b = await f.start('second');
    const result = await f.control(null, { action: 'stop-all' }, 'user');
    assert.deepEqual(result.paused, [a.goalId, b.goalId]);
    const restored = f.make();
    const goals = (await restored.full.center('root')).goals;
    assert.equal(goals.length, 2);
    assert.ok(goals.every((g) => g.status === 'paused'));
    assert.ok(goals.every((g) => g.tasks.every((t) => t.status === 'parked' && t.paused)));
    const summary = restored.full.status('root');
    assert.equal(required(summary).active, 0);
    assert.equal(required(summary).paused, 2);
    assert.equal(required(summary).canStop, false);
    assert.deepEqual(restored.participants('root'), []);
    assert.match((await restored.taskSwitchLock('root')).reason, /已暂停/);
    assert.deepEqual(await restored.full.centerControl('root', { action: 'stop-all' }), { paused: [] });
    await restored.full.centerControl('root', { action: 'resume', goalId: a.goalId, taskId: a.id });
    assert.equal((await f.started((await restored.full.center('root')).goals[0].tasks[0], restored)).status, 'running');
    assert.equal(f.states.get(b.sessionId).running, false);
    const resumed = restored.full.status('root');
    assert.equal(required(resumed).active, 1);
    assert.equal(required(resumed).paused, 1);
    assert.equal(required(resumed).canStop, true);
    assert.deepEqual(restored.participants('root').map((p) => p.id), [a.sessionId]);
    assert.deepEqual((await restored.full.control('root', { action: 'stop-all' }, 'user')).paused, [a.goalId]);
    assert.equal(required(restored.full.status('root')).canStop, false);
});
test('legacy writers serialize against a granted Full worker in another coordinator sharing cwd', async (t) => {
    const f = await fullFixture(t);
    const bSession = { id: 'coord-B', header: { cwd: f.cwd, agentPreset: 'fixture' }, active: true, events: [],
        append(type, data) { this.events.push({ type, data }); }, snapshotEvents() { return this.events; } };
    f.agents.set('coord-B', { session: bSession });
    f.states.set('coord-B', { running: false, queue: [], pendingInput: [] });
    await f.tasks.setEnabled('coord-B', true);
    const coordB = f.agents.get('coord-B');
    const a = await f.start('granted full');
    await f.plan(a, 'src');
    const pollStart = async (agent, id) => {
        let task = await f.tasks.get(agent, id);
        const deadline = Date.now() + 3000;
        while (task.status === 'starting') {
            assert.ok(Date.now() < deadline, `startup timed out for ${id}`);
            await new Promise(r => setTimeout(r, 5));
            task = await f.tasks.get(agent, id);
        }
        return task;
    };
    // Overlapping legacy work must wait on the granted Full worker in the peer tree.
    const overlapping = await f.tasks.create(coordB, { ...taskArgs, writeScopes: ['src'] });
    assert.equal(overlapping.status, 'queued');
    // Disjoint legacy work runs immediately.
    const disjoint = await pollStart(coordB, (await f.tasks.create(coordB, { ...taskArgs, writeScopes: ['docs'] })).id);
    assert.equal(disjoint.status, 'running');
    // Release the Full worker; the overlapping legacy task resumes automatically.
    await f.control(a.goalId, { action: 'cancel', taskId: a.id });
    const file = join(f.cwd, '.pstack', 'workspace-tasks', 'coord-B.json');
    const deadline = Date.now() + 3000;
    let status;
    while (Date.now() < deadline) {
        const data = JSON.parse(await readFile(file, 'utf8'));
        status = data.tasks.find((t) => t.id === overlapping.id)?.status;
        if (status === 'running')
            break;
        await new Promise(r => setTimeout(r, 10));
    }
    assert.equal(status, 'running');
});
// A second Full coordinator in the same workspace directory. Its tree shares the
// root cwd, so a task there can be parked on a scope held by the root tree.
function addCoordinator(f, id) {
    const session = { id, header: { cwd: f.cwd, agentPreset: 'fixture' }, active: true, events: [],
        append(type, data) { this.events.push({ type, data }); }, snapshotEvents() { return this.events; } };
    f.agents.set(id, { session });
    f.states.set(id, { running: false, queue: [], pendingInput: [] });
    return f.agents.get(id);
}
// Dispatch a Full goal on a peer coordinator, mirroring fullFixture.dispatch but
// against an arbitrary agent.
async function dispatchPeer(f, agent, title) {
    return f.tasks.full.dispatch(agent, { title, prompt: title }, title);
}
async function pollPeer(f, agent, id) {
    let task = await f.tasks.get(agent, id);
    const deadline = Date.now() + 3000;
    while (task.status === 'starting') {
        assert.ok(Date.now() < deadline, `startup timed out for ${id}`);
        await new Promise(resolve => setTimeout(resolve, 5));
        task = await f.tasks.get(agent, id);
    }
    return task;
}
// Read the peer's persisted tree only: no list/get/wait may drive the release.
async function persistedStatus(file, id) {
    const data = JSON.parse(await readFile(file, 'utf8'));
    return data.tasks.find((task) => task.id === id)?.status;
}
async function awaitStatus(file, id, want, timeout = 3000) {
    const deadline = Date.now() + timeout;
    let status;
    while (Date.now() < deadline) {
        status = await persistedStatus(file, id);
        if (status === want)
            return status;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    return status;
}
test('closeout observation of a completion wakes a parked same-cwd coordinator', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const coordB = addCoordinator(f, 'coord-B');
    await f.tasks.setEnabled('coord-B', true);
    // A owns `src`; B queues on the same scope and stays parked until it releases.
    const a = await f.started(f.tasks.create(f.root, { ...taskArgs, writeScopes: ['src'] }));
    assert.equal(a.status, 'running');
    const b = await f.tasks.create(coordB, { ...taskArgs, writeScopes: ['src'] });
    assert.equal(b.status, 'queued');
    const bFile = join(f.cwd, '.pstack', 'workspace-tasks', 'coord-B.json');
    // Let B's own intake wake fire while A still runs, so only the closeout
    // observation can resume it afterwards.
    await new Promise(resolve => setTimeout(resolve, 900));
    assert.equal(await persistedStatus(bFile, b.id), 'queued');
    // Complete A only through the closeout observation path: no list/get/wait.
    f.states.set(a.sessionId, { running: false, queue: [], pendingInput: [] });
    finishChild(f, a);
    await f.tasks.closeoutIssues(f.root.session, a.id);
    // B must resume automatically once A's completion is persisted.
    assert.equal(await awaitStatus(bFile, b.id, 'running'), 'running');
});
test('failed launch wakes a parked same-cwd coordinator', async (t) => {
    const f = await fullFixture(t);
    const coordB = addCoordinator(f, 'coord-B');
    await f.tasks.setEnabled('coord-B', true);
    // Hold the legacy launch open so B can park while A is still starting.
    const entered = deferred(), gate = deferred();
    let firstChild;
    const basePrompt = f.services.sessionController.prompt;
    f.services.sessionController.prompt = (request) => {
        if (!firstChild) {
            firstChild = request.sessionId;
            entered.resolve();
            return gate.promise.then(() => { throw new Error('prompt rejected'); });
        }
        return basePrompt(request);
    };
    const a = await f.tasks.create(f.root, { ...taskArgs, writeScopes: ['src'] });
    await entered.promise;
    assert.equal(a.status, 'starting');
    // B parks on the scope still held by the starting legacy writer.
    const b = await pollPeer(f, coordB, (await dispatchPeer(f, coordB, 'blocked')).tasks[0].id);
    await f.plan(b, 'src/a');
    f.stop(b);
    const bFile = join(f.cwd, '.pstack', 'workspace-tasks', 'coord-B.json');
    assert.equal(await awaitStatus(bFile, b.id, 'parked'), 'parked');
    // Fail A's launch; its persisted failure must wake B to re-grant on its own.
    gate.resolve();
    assert.equal(await awaitStatus(bFile, b.id, 'running'), 'running');
});
test('deferred cancellation finalized after a write drains wakes a parked peer', async (t) => {
    const f = await fullFixture(t);
    const coordB = addCoordinator(f, 'coord-B');
    await f.tasks.setEnabled('coord-B', true);
    const a = await f.start('owner');
    await f.plan(a, 'src');
    const b = await pollPeer(f, coordB, (await dispatchPeer(f, coordB, 'blocked')).tasks[0].id);
    await f.plan(b, 'src/a');
    f.stop(b);
    const bFile = join(f.cwd, '.pstack', 'workspace-tasks', 'coord-B.json');
    assert.equal(await awaitStatus(bFile, b.id, 'parked'), 'parked');
    // Hold an active write on A, then cancel while the write is still held.
    const workerSession = f.agents.get(a.sessionId).session;
    const writeHeld = deferred(), writeGate = deferred();
    const lease = f.tasks.withWriteLease(workerSession, f.cwd, { file_path: 'src/x.js' }, async () => {
        writeHeld.resolve();
        await writeGate.promise;
    });
    await writeHeld.promise;
    await f.control(a.goalId, { action: 'cancel', taskId: a.id });
    // A is cancelling (still LIVE) with its write held. Let the early peer wake
    // fire and prove B stays parked, then drain the write to finalize the cancel.
    await new Promise(resolve => setTimeout(resolve, 900));
    assert.equal(await persistedStatus(bFile, b.id), 'parked');
    writeGate.resolve();
    await lease;
    // The finalized cancellation must wake B without any manual list/get/wait.
    assert.equal(await awaitStatus(bFile, b.id, 'running'), 'running');
});
test('two coordinators saving terminal transitions in one tick both wake and resume queued peers', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const coordB = addCoordinator(f, 'coord-B');
    await f.tasks.setEnabled('coord-B', true);
    // Holders first, so the cross-tree conflicts park the waiters deterministically:
    // root owns 'src', coord-B owns 'docs', and each has a queued task blocked on
    // the other coordinator's scope.
    const a = await f.started(f.tasks.create(f.root, { ...taskArgs, writeScopes: ['src'] }));
    const bHolder = await pollPeer(f, coordB, (await f.tasks.create(coordB, { ...taskArgs, writeScopes: ['docs'] })).id);
    const aWait = await f.tasks.create(f.root, { ...taskArgs, writeScopes: ['docs'] });
    const b = await f.tasks.create(coordB, { ...taskArgs, writeScopes: ['src'] });
    assert.equal(a.status, 'running');
    assert.equal(bHolder.status, 'running');
    assert.equal(aWait.status, 'queued');
    assert.equal(b.status, 'queued');
    // Both children finish in the same tick. Mock setTimeout so the coalesced
    // peer wake cannot fire between the two saves: both terminal transitions are
    // persisted before any peer is woken, which is exactly the dropped-notification
    // case the coalesced save timer must handle.
    f.states.set(a.sessionId, { running: false, queue: [], pendingInput: [] });
    f.states.set(bHolder.sessionId, { running: false, queue: [], pendingInput: [] });
    finishChild(f, a);
    finishChild(f, bHolder);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
        await Promise.all([
            f.tasks.closeoutIssues(f.root.session, a.id),
            f.tasks.closeoutIssues(coordB.session, bHolder.id),
        ]);
        // Fire the coalesced peer wake, then the refresh timers it schedules.
        t.mock.timers.tick(0);
        t.mock.timers.tick(750);
    }
    finally {
        t.mock.timers.reset();
    }
    // Both replacements must start automatically: neither coordinator may be
    // skipped as the excluded saver, so no manual list/get/wait drives the release.
    const rootFile = join(f.cwd, '.pstack', 'workspace-tasks', 'root.json');
    const bFile = join(f.cwd, '.pstack', 'workspace-tasks', 'coord-B.json');
    assert.equal(await awaitStatus(rootFile, aWait.id, 'running'), 'running');
    assert.equal(await awaitStatus(bFile, b.id, 'running'), 'running');
});
test('Full cancelling a prerequisite fails its dependent and the goal instead of parking forever', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('dependency cancel', { tasks: [taskArgs, taskArgs, taskArgs] });
    const [a, b, c] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    // B depends on A; A is still unfinished, so B parks until A completes.
    await f.plan(b, 'ui', { dependencies: [a.id] });
    f.stop(b);
    await f.sync();
    assert.equal((await f.view()).goals[0].tasks.find((t) => t.id === b.id).status, 'parked');
    // Cancel A: B can never proceed, so it must be failed and the goal must fail.
    await f.control(goal.goalId, { action: 'cancel', taskId: a.id });
    const group = (await f.view()).goals[0];
    assert.equal(group.status, 'failed');
    const dependent = group.tasks.find((t) => t.id === b.id);
    assert.equal(dependent.status, 'failed');
    assert.match(dependent.error, /Dependency cancelled/);
    // An independent sibling with no cancelled dependency still progresses.
    assert.equal(group.tasks.find((t) => t.id === c.id).status, 'running');
});
test('Full coordination-01 yields a shared cart to an urgent fix, keeps the homepage moving and resumes safely', async (t) => {
    const f = await fullFixture(t);
    const shop = shopFixture();
    t.after(() => rm(shop, { recursive: true, force: true }));
    const cart = 'cart.mjs', page = 'index.html';
    for (const name of [cart, page])
        await writeFile(join(f.cwd, name), await readFile(join(shop, name)));
    const edit = (task, name, update) => f.tasks.withWriteLease(f.agents.get(task.sessionId).session, f.cwd, { file_path: name }, async () => {
        const path = join(f.cwd, name);
        await writeFile(path, update(await readFile(path, 'utf8')));
    });
    const verify = async (task, evidence) => {
        const goal = async () => (await f.view()).goals.find((g) => g.id === task.goalId);
        await f.finishTask(task);
        assert.equal((await goal()).tasks.length, 1, evidence);
        assert.equal((await goal()).status, 'verified');
    };
    const assign = async (prompt, id) => {
        intakeRequest(f, prompt);
        return selectRoute(f, await forward(f, { managed: true }, id), 'direct', { criteria: [prompt] });
    };
    const parent = (name, args) => f.definitions.get('pstack_task_' + name).definition.execute(args, { agent: f.root });
    const a = await assign('Add stock totals and fix availability', 'a');
    await f.plan(a, cart);
    await edit(a, cart, text => text + 'export const units = items => items.reduce((n, x) => n + x.stock, 0)\n');
    const b = await assign('Fix the shipping threshold', 'b');
    const pending = await f.plan(b, cart);
    assert.equal(pending.parked, 'resources');
    assert.deepEqual(pending.blockers, [a.id]);
    f.stop(b);
    await f.sync();
    assert.equal((await f.tasks.get(f.root, b.id)).status, 'parked');
    assert.ok(f.tasks.writeDenial(f.agents.get(b.sessionId).session, f.cwd, { path: cart }));
    const c = await assign('Update the homepage title', 'c');
    assert.equal((await f.plan(c, page)).parked, undefined);
    await edit(c, page, text => text.replaceAll('小店周报', '小店库存周报'));
    assert.equal((await f.tasks.get(f.root, b.id)).status, 'parked');
    intakeRequest(f, 'Pause task A');
    assert.deepEqual((await parent('status', { taskId: b.id })).blockers, [a.id]);
    await parent('control', { action: 'pause', taskId: a.id });
    const promoted = await f.started(f.tasks.get(f.root, b.id));
    assert.equal(promoted.status, 'running');
    assert.equal(promoted.sessionId, b.sessionId);
    assert.ok(f.tasks.writeDenial(f.agents.get(a.sessionId).session, f.cwd, { path: cart }));
    await edit(promoted, cart, text => text.replace('amount > 6000', 'amount >= 6000'));
    await verify(promoted, 'shipping');
    assert.equal((await f.view()).goals[0].tasks[0].paused, true);
    intakeRequest(f, 'Resume task A');
    assert.equal((await parent('status', { taskId: a.id })).paused, true);
    await parent('control', { action: 'resume', taskId: a.id });
    const resumed = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(resumed.sessionId, a.sessionId);
    assert.equal(resumed.id, a.id);
    await edit(resumed, cart, text => {
        assert.match(text, /amount >= 6000/);
        assert.equal(text.match(/export const units/g)?.length, 1);
        return text.replace('item.stock >= 0', 'item.stock > 0');
    });
    const result = await import(pathToFileURL(join(f.cwd, cart)).href);
    const items = JSON.parse(await readFile(join(shop, 'items.json'), 'utf8'));
    assert.equal(result.units(items), 5);
    assert.deepEqual(items.map(result.available), [true, false, true]);
    assert.deepEqual([5999, 6000].map(result.shipping), [500, 0]);
    const html = await readFile(join(f.cwd, page), 'utf8');
    assert.match(html, /<title>小店库存周报<\/title>/);
    assert.match(html, /<h1>小店库存周报<\/h1>/);
    await verify(c, 'homepage');
    await verify(resumed, 'stock');
    assert.deepEqual((await f.view()).goals.map((g) => g.status), ['verified', 'verified', 'verified']);
});
test('Full writer barrier prevents multi-scope starvation while keeping disjoint scopes parallel', async (t) => {
    const f = await fullFixture(t);
    const a1 = await f.start('A1');
    const wide = await f.start('Wide');
    const b1 = await f.start('B1');
    const c1 = await f.start('C1');
    // A1 holds src/a. Wide needs both src/a and src/b, so it parks on resources.
    assert.equal((await f.plan(a1, 'src/a')).parked, undefined);
    const widePlan = await f.work(wide, { action: 'register', plan: 'refactor a+b', writeScopes: ['src/a', 'src/b'] });
    assert.equal(widePlan.parked, 'resources');
    assert.deepEqual(widePlan.blockers, [a1.id]);
    f.stop(wide);
    await f.sync();
    const wideView = (await f.view()).goals[1].tasks[0];
    assert.equal(wideView.status, 'parked');
    assert.equal(wideView.barrier, true);
    // Disjoint scope src/c is unaffected by Wide's barrier and runs immediately.
    assert.equal((await f.plan(c1, 'src/c')).parked, undefined);
    // B1 wants src/b. Without a writer barrier B1 would jump ahead of Wide and
    // keep Wide starved forever as alternating src/a and src/b tasks arrive.
    const b1Plan = await f.plan(b1, 'src/b');
    assert.equal(b1Plan.parked, 'resources');
    assert.deepEqual(b1Plan.blockers, [wide.id]);
    f.stop(b1);
    await f.sync();
    // Complete A1 and its acceptance: Wide must now acquire both scopes before B1.
    await f.finish(a1);
    const a1Acceptance = await f.started((await f.view()).goals[0].tasks.at(-1));
    await f.check(a1Acceptance);
    await f.work(a1Acceptance, { action: 'report', verdict: 'PASS', evidence: 'ok', coverage: ['ok'] });
    finishChild(f, a1Acceptance);
    f.stop(a1Acceptance);
    await f.sync();
    assert.equal((await f.started((await f.view()).goals[1].tasks[0])).status, 'running');
    const b1Waiting = (await f.view()).goals[2].tasks[0];
    assert.equal(b1Waiting.status, 'parked');
    assert.deepEqual(b1Waiting.blockers, [wide.id]);
    // Once Wide and its acceptance complete, B1 acquires src/b and runs.
    await f.finish(wide);
    const wideAcceptance = await f.started((await f.view()).goals[1].tasks.at(-1));
    await f.check(wideAcceptance);
    await f.work(wideAcceptance, { action: 'report', verdict: 'PASS', evidence: 'ok', coverage: ['ok'] });
    finishChild(f, wideAcceptance);
    f.stop(wideAcceptance);
    await f.sync();
    assert.equal((await f.started((await f.view()).goals[2].tasks[0])).status, 'running');
});
test('Full writer barrier never deadlocks unsatisfied dependencies and activates once prerequisites complete', async (t) => {
    const f = await fullFixture(t);
    const goal = await f.dispatch('dep barrier', { tasks: [
            { title: 'dep', prompt: 'build base' },
            { title: 'dependent', prompt: 'extend base' },
        ] });
    const [dep, dependent] = await Promise.all(goal.tasks.map((row) => f.started(row)));
    const other = await f.start('Other');
    const late = await f.start('Late');
    // Dependent registers first on [src/a, src/b] while waiting for dep.
    // Because its dependency is unmet, it must NOT raise a writer barrier.
    const depntPlan = await f.work(dependent, { action: 'register', plan: 'use base', writeScopes: ['src/a', 'src/b'], dependencies: [dep.id] });
    assert.equal(depntPlan.parked, 'resources');
    assert.deepEqual(depntPlan.blockers, [dep.id]);
    f.stop(dependent);
    await f.sync();
    assert.equal((await f.view()).goals[0].tasks.find((item) => item.id === dependent.id).barrier, false);
    // Both dep (on src/a) and unrelated other (on src/b) must run without deadlock.
    assert.equal((await f.plan(dep, 'src/a')).parked, undefined);
    assert.equal((await f.plan(other, 'src/b')).parked, undefined);
    // Once dep finishes, dependent's prerequisites are satisfied, but other still
    // holds src/b. Dependent now activates its writer barrier and blocks late.
    await f.finish(dep);
    const depntWaiting = (await f.view()).goals[0].tasks.find((item) => item.id === dependent.id);
    assert.equal(depntWaiting.status, 'parked');
    assert.equal(depntWaiting.barrier, true);
    assert.deepEqual(depntWaiting.blockers, [other.id]);
    const latePlan = await f.plan(late, 'src/a');
    assert.equal(latePlan.parked, 'resources');
    assert.deepEqual(latePlan.blockers, [dependent.id]);
});
test('Full writer barrier clears on pause and unblocks waiting tasks immediately', async (t) => {
    const f = await fullFixture(t);
    const a1 = await f.start('A1');
    const wide = await f.start('Wide');
    const b1 = await f.start('B1');
    await f.plan(a1, 'src/a');
    await f.work(wide, { action: 'register', plan: 'refactor a+b', writeScopes: ['src/a', 'src/b'] });
    f.stop(wide);
    await f.sync();
    const b1Plan = await f.plan(b1, 'src/b');
    assert.equal(b1Plan.parked, 'resources');
    assert.deepEqual(b1Plan.blockers, [wide.id]);
    f.stop(b1);
    await f.sync();
    // Pausing Wide drops its barrier so B1 can immediately take src/b.
    await f.control(wide.goalId, { action: 'pause', taskId: wide.id }, 'user');
    assert.equal((await f.started((await f.view()).goals[2].tasks[0])).status, 'running');
});
test('Full writer barrier blocks overlapping cross-coordinator and legacy writers', async (t) => {
    const f = await fullFixture(t);
    const coordB = addCoordinator(f, 'coord-B');
    await f.tasks.setEnabled('coord-B', true);
    const a1 = await f.start('A1');
    const wide = await f.start('Wide');
    await f.plan(a1, 'src/a');
    await f.work(wide, { action: 'register', plan: 'refactor a+b', writeScopes: ['src/a', 'src/b'] });
    f.stop(wide);
    await f.sync();
    // Peer coordinator registers on src/b -> blocked by Wide's barrier across cwd.
    const bReceipt = await dispatchPeer(f, coordB, 'PeerB');
    const peerB = await pollPeer(f, coordB, bReceipt.tasks[0].id);
    const peerPlan = await f.plan(peerB, 'src/b');
    assert.equal(peerPlan.parked, 'resources');
    assert.deepEqual(peerPlan.blockers, [wide.id]);
    // A queued legacy writer overlapping src/b also waits behind Wide's barrier,
    // while a disjoint legacy writer on src/d starts immediately.
    const legacyBlocked = await f.tasks.create(f.root, { ...taskArgs, writeScopes: ['src/b'] });
    assert.equal(legacyBlocked.status, 'queued');
    // Wait for startup to persist its final state before tearing down the store.
    const legacyFree = await f.started(f.tasks.create(f.root, { ...taskArgs, writeScopes: ['src/d'] }));
    assert.equal(legacyFree.status, 'running');
});
test('Full re-registering scopes wakes a parked peer coordinator waiting on the released grant', async (t) => {
    const f = await fullFixture(t);
    const coordB = addCoordinator(f, 'coord-B');
    await f.tasks.setEnabled('coord-B', true);
    const a = await f.start('A');
    const bReceipt = await dispatchPeer(f, coordB, 'WideB');
    const wideB = await pollPeer(f, coordB, bReceipt.tasks[0].id);
    // Coord A holds src/a; Coord B waits on src/a + src/b with an active barrier.
    assert.equal((await f.plan(a, 'src/a')).parked, undefined);
    const bPlan = await f.work(wideB, { action: 'register', plan: 'refactor a+b', writeScopes: ['src/a', 'src/b'] });
    assert.equal(bPlan.parked, 'resources');
    assert.deepEqual(bPlan.blockers, [a.id]);
    f.stop(wideB);
    const bFile = join(f.cwd, '.pstack', 'workspace-tasks', 'coord-B.json');
    assert.equal(await awaitStatus(bFile, wideB.id, 'parked'), 'parked');
    // Wait past B's own turn/end wakeup window so B has no live tasks or timers
    // left; only A releasing its grant can wake B afterwards.
    await new Promise(resolve => setTimeout(resolve, 900));
    assert.equal(await persistedStatus(bFile, wideB.id), 'parked');
    // Coord A expands its plan to include src/c, releasing its grant on src/a and
    // parking behind B's barrier. B must wake automatically without manual refresh.
    const expanded = await f.work(a, { action: 'register', plan: 'expand to c', writeScopes: ['src/c'] });
    assert.equal(expanded.parked, 'resources');
    assert.deepEqual(expanded.blockers, [wideB.id]);
    f.stop(a);
    assert.equal(await awaitStatus(bFile, wideB.id, 'running'), 'running');
});
test('Full BLOCKED evidence survives unavailable pools and is not a delivery', async (t) => {
    const f = await fullFixture(t), a = await f.start('Linux package');
    await f.plan(a, 'src', { resourcePools: [{ name: 'board', candidates: ['arm32'] }] });
    await f.work(a, { action: 'report', verdict: 'BLOCKED', evidence: 'No target runtime' });
    f.stop(a);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.status, 'failed');
    assert.equal(goal.tasks[0].error, 'No target runtime');
    assert.equal(goal.tasks[0].verdict, 'BLOCKED');
    assert.equal(goal.tasks[0].outcome, 'failed');
    await f.control(goal.id, { action: 'retry', taskId: a.id }, 'user');
    const next = (await f.view()).goals[0].tasks.at(-1);
    assert.equal(next.retryOf, a.id);
    assert.deepEqual(next.writeScopes, []);
    assert.equal(next.report, undefined);
});
test('Full optional pools accept an empty list and need no artificial lease', async (t) => {
    const f = await fullFixture(t), a = await f.start('offline');
    await f.plan(a, 'lib', { resourcePools: [] });
    await f.plan(a, 'lib', { resourcePools: [{ name: 'optional', candidates: ['phone'] }] });
    await f.finish(a);
    assert.equal((await f.view()).goals[0].tasks[0].status, 'completed');
});
test('Full permits host inventory but neither remote execution nor unleased device access', async (t) => {
    const f = await fullFixture(t), a = await f.start('inventory');
    const agent = f.agents.get(a.sessionId);
    const deny = (name) => f.tasks.full.denial({ agent, name }, agent.session);
    for (const name of ['remote_list_hosts', 'remote_list_sessions', 'remote_read_session', 'remote_list_workspaces',
        'remote_list_presets', 'remote_list_host_web_services', 'remote_get_operation'])
        assert.equal(deny(name), undefined);
    for (const name of ['remote_send_message', 'remote_create_session', 'remote_download_file', 'remote_upload_file',
        'remote_interrupt_session', 'remote_select_preset', 'remote_create_worktree'])
        assert.ok(deny(name));
    for (const name of ['remote_exec', 'bash', 'mobile_run_task', 'browser_click'])
        assert.ok(deny(name));
});
test('Full runtime checks bind evidence to host output and quote scripts inside the sandbox', async (t) => {
    const f = await fullFixture(t), a = await f.start('artifact');
    await f.plan(a, 'src');
    const check = f.definitions.get('pstack_check').definition;
    const exec = { agent: f.agents.get(a.sessionId), callId: 'probe', signal: new AbortController().signal };
    let command = "", output = 'probe ready';
    f.services.tools.execute = async (request) => {
        command = JSON.parse(request.calls[0].arguments).command;
        return { results: [{ result: { value: { exitCode: 0, stdout: { text: output } } } }] };
    };
    const correction = await check.execute({ suite: 'node', script: 'pwd' }, exec);
    assert.equal(correction.code, 'PSTACK_ARGUMENTS');
    assert.match(correction.reason, /do not accept/);
    assert.equal(command, '');
    const args = { suite: 'runtime', script: "printf '%s' ready" };
    const proof = await check.execute(args, exec);
    assert.equal(proof.passed, true);
    assert.match(proof.outputHash, /^[a-f0-9]{64}$/);
    assert.match(command, /PSTACK_TASK_TMP=.*PSTACK_TASK_BUILD=.*bash -eu -o pipefail -c/);
    assert.ok(!command.includes(args.script));
    output = 'exit=1 elapsed=1s\n' + 'log tail '.repeat(400) + '\nexit=0';
    const masked = await check.execute(args, exec);
    assert.equal(masked.passed, false);
    assert.equal(masked.shellExitCode, 0);
    assert.equal(masked.exitCode, 1);
    output = '';
    assert.equal((await check.execute(args, exec)).passed, false);
    await assert.rejects(f.work(a, { action: 'report', verdict: 'PASS', evidence: 'ready' }), /passing/);
});
test('Full missing required capability rejects the whole intake before launch', async (t) => {
    const f = await fullFixture(t);
    await assert.rejects(f.dispatch('inventory', { requiredCapabilities: ['remoteInventory'] }), /PSTACK_CAPABILITY_MISSING/);
    assert.equal((await f.view()).goals?.length ?? 0, 0);
});
test('Full isolated verification needs neither a dummy scope nor a pool', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('inspect');
    await f.finish(task);
});
test('Full checks reject missing manifests and reuse only requested current proof', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('proof');
    const run = (suite) => f.definitions.get('pstack_check').definition.execute({ suite, reuse: true }, { agent: f.agents.get(task.sessionId) });
    assert.equal((await run('npm')).code, 'PSTACK_NO_MANIFEST');
    await writeFile(join(f.cwd, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
    assert.equal((await run('check')).code, 'PSTACK_NO_SCRIPT');
    await f.check(task);
    assert.equal((await run('node')).reused, true);
    const tree = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    assert.deepEqual(tree.tasks[0].checks.map((c) => c.suite), ['node']);
    await writeFile(join(f.cwd, 'changed.txt'), 'new input');
    assert.equal((await run('node')).reused, undefined);
    await f.plan(task, 'src');
    assert.equal((await run('node')).reused, undefined);
    assert.equal((await run('node')).reused, undefined);
});
test('Full worker issues are distinct from infrastructure failures', async (t) => {
    const f = await fullFixture(t), a = await f.start('product');
    await f.work(a, { action: 'report', verdict: 'ISSUES', evidence: 'Broken playback' });
    f.stop(a);
    await f.sync();
    const row = (await f.view()).goals[0].tasks[0];
    assert.equal(row.outcome, 'issues');
    assert.equal(row.reportVerdict, 'ISSUES');
    assert.equal(row.executionStatus, 'failed');
    assert.equal((await f.view()).goals[0].status, 'failed');
    const counts = f.tasks.full.status('root');
    assert.equal(required(counts).failed, 1);
    assert.equal(required(counts).active + required(counts).blocked, 0);
});
test('Full Linux fallback stops repeated empty discovery before another shell call', async (t) => {
    const f = await fullFixture(t), a = await f.start('Linux artifact');
    let calls = 0;
    f.services.tools.execute = async () => {
        calls++;
        return { results: [{ result: { value: { exitCode: 0, stdout: { text: 'tests 0' } } } }] };
    };
    for (let i = 0; i < 2; i++)
        assert.equal((await f.check(a)).passed, false);
    assert.equal((await f.check(a)).code, 'PSTACK_EMPTY_SUITE');
    assert.equal(calls, 2);
});
test('Full build runs in scratch with private Gradle state and no external network', async (t) => {
    const f = await fullFixture(t), task = await f.start('build');
    f.services.tools.execute = async (request) => {
        const command = JSON.parse(request.calls[0].arguments).command;
        assert.match(command, /GRADLE_USER_HOME=.*PSTACK_TASK_BUILD.*GRADLE_RO_DEP_CACHE/s);
        assert.match(command, /--unshare-net|deny network/);
        assert.doesNotMatch(command, /allow network/);
        return { results: [{ result: { value: { exitCode: 0, stdout: { text: 'built' } } } }] };
    };
    const result = await f.definitions.get('pstack_check').definition.execute({ suite: 'build', script: 'make' }, { agent: f.agents.get(task.sessionId) });
    assert.ok(result.passed);
});
test('Full revision replaces obsolete commands and criteria while retaining the audit history', async (t) => {
    const f = await fullFixture(t), a = await f.start('test package', { prompt: 'obsolete', criteria: ['device'] });
    await f.control(a.goalId, { action: 'revise', taskIds: [a.id], prompt: 'offline only', criteria: ['local'] });
    const goal = (await f.view()).goals[0];
    const next = await f.started(goal.tasks.at(-1));
    assert.deepEqual(goal.versions[0].criteria, ['device']);
    await f.finish(next);
    const data = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    const replacement = data.tasks.find((t) => t.id === next.id);
    assert.equal(replacement.prompt, 'offline only');
    assert.equal(typeof replacement.capabilities.isolatedShell, 'boolean');
    assert.equal(typeof data.tasks.at(-1).capabilities.remoteInventory, 'boolean');
    assert.deepEqual(replacement.criteria, ['local']);
    assert.doesNotMatch(data.tasks.at(-1).prompt, /obsolete|device/);
});
test('Full typed dispatch supports mixed work, revision inheritance and legacy defaults', async (t) => {
    const f = await fullFixture(t);
    const receipt = await f.dispatch('mixed', { tasks: [
            { title: '测试新打出的 Linux 包', prompt: 'offline' },
            { title: 'patch', prompt: 'fix' },
            { title: 'read', prompt: 'inspect', taskType: 'research' },
        ] });
    assert.deepEqual(receipt.tasks.map((t) => t.taskType), ['test', 'development', 'research']);
    const a = await f.started(receipt.tasks[0]);
    await f.control(a.goalId, { action: 'revise', taskIds: [a.id], prompt: 'retest' });
    assert.equal((await f.view()).goals[0].tasks.at(-1).taskType, 'test');
    await assert.rejects(f.dispatch('bad type', { taskType: 'other' }), /Unknown taskType/);
});
test('Full findings require fresh terminal evidence and independent report acceptance', async (t) => {
    const f = await fullFixture(t);
    await writeFile(join(f.cwd, 'package.json'), JSON.stringify({ scripts: { 'test:integration': 'node --test' } }));
    const task = await f.start('测试新打出的 Linux 包');
    const report = { action: 'report', verdict: 'ISSUES', evidence: 'No build metadata' };
    await assert.rejects(f.work(task, report), /coverage/);
    report.coverage = ['Missing commit field'];
    await assert.rejects(f.work(task, report), /terminal/);
    const native = f.services.tools.execute;
    f.services.tools.execute = async () => ({ results: [{ result: { value: {
                        exitCode: 1, stdout: { text: 'missing manifest' },
                    } } }] });
    assert.equal((await f.check(task)).passed, false);
    f.services.tools.execute = native;
    await f.work(task, report);
    f.stop(task);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.tasks[0].status, 'completed');
    assert.equal(goal.tasks[0].outcome, 'issues');
    assert.equal(goal.status, 'acceptance');
    const review = await f.started(goal.tasks.at(-1));
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'confirmed', coverage: ['verified manifest'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    const accepted = (await f.view()).goals[0];
    assert.equal(accepted.status, 'verified');
    assert.equal(accepted.productVerdict, 'ISSUES');
    assert.equal(accepted.repairs, 0);
});
test('Full report types reject stale findings and never waive development checks for writers', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('review', { taskType: 'review' });
    await f.check(task);
    await writeFile(join(f.cwd, 'change.txt'), 'changed');
    const report = { action: 'report', verdict: 'ISSUES', evidence: 'problem', coverage: ['found'] };
    await assert.rejects(f.work(task, report), /terminal/);
    await f.plan(task, 'src');
    await f.work(task, report);
    f.stop(task);
    await f.sync();
    assert.equal((await f.view()).goals[0].tasks[0].status, 'failed');
});
test('Full historical failures use only current unreplaced tasks and classify BLOCKED reports as failed', async () => {
    const { goalStatus } = await import('../lib/workspace-goals.mjs');
    const goal = { id: 'G-2', revision: 2, status: 'blocked' };
    const task = { goalId: goal.id, revision: 2, status: 'failed', verdict: 'ISSUES' };
    const tree = { data: { tasks: [{ ...task, revision: 1 }, task] } };
    assert.equal(goalStatus(tree, goal), 'failed');
    delete task.verdict;
    task.report = { verdict: 'BLOCKED' };
    assert.equal(goalStatus(tree, goal), 'failed');
    task.retriedBy = 'new';
    tree.data.tasks.push({ ...task, id: 'new', retriedBy: undefined, verdict: 'BLOCKED' });
    assert.equal(goalStatus(tree, goal), 'failed');
    assert.equal(goal.status, 'blocked');
});
test('Full long assignments retain constraints and expose originals only to the assigned worker', async (t) => {
    const { goalBrief } = await import('../lib/workspace-goals.mjs');
    const f = await fullFixture(t);
    const prompt = '禁止修改用户文件。\n' + 'git log -1\n'.repeat(150) + 'Never deploy.';
    const task = await f.start('测试包', { prompt, criteria: ['verify SHA'] });
    const data = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    const brief = goalBrief({ data }, data.tasks[0]);
    assert.ok(brief.length < prompt.length / 2);
    assert.match(brief, /禁止修改用户文件/);
    assert.match(brief, /Never deploy/);
    assert.match(brief, /verify SHA/);
    assert.equal((await f.work(task, { action: 'details' })).prompt, prompt);
});
test('Full package checks discover a named remote once, respect offline limits and still run locally', async (t) => {
    const f = await fullFixture(t);
    const local = f.services.tools.execute, names = [];
    f.services.tools.get = (name) => name === 'remote_list_hosts';
    f.services.tools.execute = async (request) => {
        const call = request.calls[0];
        names.push(call.name);
        if (call.name === 'bash')
            return local(request);
        if (call.name === 'remote_list_workspaces')
            assert.deepEqual(JSON.parse(call.arguments), { hostId: 'host-1' });
        const value = call.name === 'remote_list_hosts' ? { hosts: [{ name: 'builder', hostId: 'host-1' }] }
            : { workspaces: [{ workspaceId: 'repo', path: 'SECRET' }] };
        return { results: [{ result: { value } }] };
    };
    const a = await f.start('测试新包', { prompt: '打包机 builder，允许 Gradle --offline 重试' });
    const result = await f.check(a);
    assert.deepEqual(result.remote, { status: 'workspaces', hostIds: ['host-1'], workspaceIds: ['repo'] });
    await f.check(a);
    await f.check(await f.start('测试本地包', { constraints: ['禁止远程访问'] }));
    assert.deepEqual(names, ['remote_list_hosts', 'remote_list_workspaces', 'bash', 'bash', 'bash']);
});
test('Full deployment guard refuses the old invocation and matches only a complete manifest revision', async (t) => {
    const { artifactScript, checkScript } = await import('../lib/workspace-checks.mjs');
    const { execFileSync, spawnSync } = await import('node:child_process');
    assert.throws(() => checkScript('runtime', 'set +e\ntimeout 40 ./ci/h133-deploy.sh old.tar.gz'), /DEPLOY_DENIED/);
    assert.doesNotThrow(() => checkScript('inspect', 'cat ci/h133-deploy.sh'));
    assert.throws(() => artifactScript('../bad.tar.gz', 'board'), /ARTIFACT_INPUT/);
    const f = await fullFixture(t);
    const opts = { cwd: f.cwd, env: { ...process.env, PSTACK_TASK_TMP: f.cwd } };
    const git = (...args) => execFileSync('git', args, opts).toString().trim();
    git('init', '-q');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '--allow-empty', '-qm', 'fixture');
    const head = git('rev-parse', 'HEAD');
    for (const revision of [head, head.slice(0, 8), 'source-archive', '0'.repeat(40)]) {
        await writeFile(join(f.cwd, 'manifest.txt'), 'commit: ' + revision + '\n');
        execFileSync('tar', ['-czf', 'package.tar.gz', 'manifest.txt'], opts);
        const script = checkScript('artifact', artifactScript('package.tar.gz', 'board'));
        const result = spawnSync('/bin/sh', ['-c', script], opts);
        assert.equal(result.status, revision === head ? 0 : 4, result.stderr.toString());
    }
});
test('Full command failures survive set +e, prefixed statuses and successful log tails', async (t) => {
    const { checkScript } = await import('../lib/workspace-checks.mjs');
    const { spawnSync } = await import('node:child_process');
    const script = checkScript('runtime', 'set +e; (exit 19); echo tail');
    assert.equal(spawnSync('/bin/sh', ['-c', script]).status, 19);
    const f = await fullFixture(t), task = await f.start('exit codes');
    f.services.tools.execute = async () => ({ results: [{ result: { value: { exitCode: 0,
                        stdout: { text: 'build_exit=0 arm_exit=1 nc_exit=1 deploy_exit=255\n' + 'tail'.repeat(800) } } } }] });
    const check = await f.definitions.get('pstack_check').definition.execute({ suite: 'runtime', script: 'echo x' }, { agent: f.agents.get(task.sessionId) });
    assert.equal(check.passed, false);
    assert.deepEqual(check.failures.map((c) => c.exitCode), [1, 1, 255]);
});
test('Full blocked acceptance keeps passing checks and can identify the reviewed worker evidence without borrowing its proof', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('research', { taskType: 'research', criteria: ['project', 'proposals'] });
    const session = f.agents.get(task.sessionId).session;
    const seq = session.events.length;
    session.events.push({ type: 'tool/call', seq, data: { name: 'read', callId: 'read', arguments: '{"path":"package.json"}' } }, { type: 'tool/result', seq: seq + 1, data: { message: { toolCallId: 'read', content: [{ type: 'text', text: '1: package' }] } } });
    await f.finish(task);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    const check = await f.check(review);
    const report = { action: 'report', verdict: 'BLOCKED', evidence: 'missing proposals',
        coverage: { C1: 'worker ev-' + (seq + 1), C2: 'missing text' } };
    await assert.rejects(f.work(review, { ...report, verdict: 'PASS' }), /unknown evidence ev-/);
    await assert.rejects(f.work(review, { ...report, coverage: { ...report.coverage, C1: 'ev-999' } }), /unknown evidence ev-999/);
    await f.work(review, { ...report, stages: [
            { name: 'project', verdict: 'PASS', evidence: 'checked', checkId: check.id },
            { name: 'proposals', verdict: 'BLOCKED', evidence: 'missing text' },
        ] });
    f.stop(review);
    await f.sync();
    const stored = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    const result = stored.tasks.at(-1);
    assert.equal(result.report.verdict, 'BLOCKED');
    assert.equal(result.report.coverageById.C1, report.coverage.C1);
    assert.equal(result.report.stages[0].verdict, 'PASS');
    assert.equal(stored.goals[0].status, 'failed');
});
test('Full blocked acceptance retries in place and respects a later host restriction on repair', async (t) => {
    const f = await fullFixture(t), task = await f.start('retry review');
    const session = f.agents.get(task.sessionId).session;
    session.append('sandbox/mode', { mode: 'workspace-write' });
    await f.plan(task, 'src');
    await f.finish(task);
    const latest = async () => f.started((await f.view()).goals[0].tasks.at(-1));
    const review = await latest();
    await f.work(review, { action: 'report', verdict: 'BLOCKED', evidence: 'offline' });
    f.stop(review);
    await f.sync();
    await f.control(task.goalId, { action: 'retry', taskId: review.id });
    const retry = await latest();
    assert.notEqual(retry.id, review.id);
    assert.equal(retry.sessionId, task.sessionId);
    session.append('sandbox/mode', { mode: 'read-only' });
    await f.work(retry, { action: 'report', verdict: 'ISSUES', taskId: task.id, evidence: 'broken' });
    f.stop(retry);
    await f.sync();
    const repair = await latest();
    assert.equal(repair.role, 'repair');
    assert.equal(repair.sessionId, task.sessionId);
    assert.equal(session.events.findLast((e) => e.type === 'sandbox/mode').data.mode, 'read-only');
});
test('Full partial delivery binds passing stages to live proof and keeps blockers through acceptance', async (t) => {
    const f = await fullFixture(t), task = await f.start('测试 Linux 包');
    const check = await f.check(task);
    const report = { action: 'report', verdict: 'BLOCKED', evidence: 'Local only', coverage: ['device offline'],
        stages: [{ name: 'local', verdict: 'PASS', evidence: 'verified', checkId: 'unknown' },
            { name: 'device', verdict: 'BLOCKED', evidence: 'offline' }] };
    await assert.rejects(f.work(task, report), /stage check/);
    report.stages[0].checkId = check.id;
    await f.work(task, report);
    f.stop(task);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.tasks[0].outcome, 'partial');
    assert.equal(goal.status, 'acceptance');
    const review = await f.started(goal.tasks.at(-1));
    assert.equal(review.sessionId, task.sessionId);
    assert.notEqual(review.id, task.id);
    assert.equal(f.calls.filter(([kind]) => kind === 'create').length, 1);
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'confirmed scope', coverage: ['verified local results'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    const accepted = (await f.view()).goals[0];
    assert.equal(accepted.status, 'verified');
    assert.equal(accepted.productVerdict, 'PARTIAL');
    assert.deepEqual(accepted.tasks[0].report.stages, report.stages);
});
test('Full goals keep distinct session IDs across revisions and retries without reusing grants', async (t) => {
    const f = await fullFixture(t);
    const a = await f.start('first');
    const b = await f.start('second');
    assert.notEqual(a.sessionId, b.sessionId);
    await f.plan(b, 'old');
    const output = (text) => f.agents.get(b.sessionId).session.append('assistant/message', { message: { content: [{ type: 'text', text }] } });
    output('first response');
    await f.work(b, { action: 'report', verdict: 'BLOCKED', evidence: 'offline' });
    f.stop(b);
    await f.sync();
    await f.control(b.goalId, { action: 'retry', taskId: b.id });
    const retry = await f.started((await f.view()).goals[1].tasks.at(-1));
    assert.equal(retry.sessionId, b.sessionId);
    output('second response');
    assert.notEqual(retry.id, b.id);
    const agent = f.agents.get(retry.sessionId);
    assert.ok(f.tasks.writeDenial(agent.session, f.cwd, { path: 'old/x' }));
    await f.plan(retry, 'new');
    assert.equal(f.tasks.writeDenial(agent.session, f.cwd, { path: 'new/x' }), undefined);
    assert.ok(f.tasks.writeDenial(agent.session, f.cwd, { path: 'old/x' }));
    await f.control(b.goalId, { action: 'revise', taskIds: [retry.id], prompt: 'updated' });
    const next = await f.started((await f.view()).goals[1].tasks.at(-1));
    assert.equal(next.sessionId, b.sessionId);
    assert.equal(next.status, 'running');
    assert.deepEqual(next.writeScopes, []);
    assert.equal(f.calls.filter(([kind]) => kind === 'create').length, 2);
    assert.equal(f.calls.filter(([kind, req]) => kind === 'prompt' && req.sessionId === b.sessionId).length, 3);
    await f.finish(next);
    const { goals } = await f.view();
    assert.deepEqual(goals.map((g) => g.sessionId), [a.sessionId, b.sessionId]);
    assert.equal(goals[1].tasks[0].report.verdict, 'BLOCKED');
    assert.equal(goals[1].tasks[2].report.verdict, 'PASS');
    const acceptance = await f.started(goals[1].tasks.at(-1));
    assert.equal(acceptance.sessionId, b.sessionId);
    const restored = f.make();
    const after = await restored.full.center('root');
    assert.equal(after.goals[1].sessionId, b.sessionId);
    assert.equal(restored.assignment(agent.session).taskId, acceptance.id);
    assert.equal((await restored.output(f.root, { taskId: b.id })).text, 'offline');
    assert.equal((await restored.output(f.root, { taskId: retry.id })).text, 'second response');
});
test('Full legacy goal uses the latest active worker session, excluding acceptance and old revisions', async () => {
    const { goalSessionId } = await import('../lib/workspace-goals.mjs');
    const goal = { id: 'G-2', revision: 4 };
    const tasks = [1, 2, 3, 4].map(revision => ({ id: 'task-' + (revision + 1), goalId: goal.id,
        revision, role: 'worker', sessionId: 'child-' + revision }));
    tasks.push({ ...tasks[3], role: 'acceptance', sessionId: 'independent' });
    assert.equal(goalSessionId({ tasks }, goal), 'child-4');
});
test('Full child tool approval waits on the parent DSH card and grants only a matching live answer', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('test a package');
    const agent = f.agents.get(task.sessionId);
    const request = f.ctx.hooks.get('approval/request');
    assert.equal(await request({ agent: f.root }, () => 'normal'), 'normal');
    agent.session.append('tool/call', { name: 'read', callId: 'call', arguments: { path: 'build/output' } });
    for (const outcome of ['allowed-once', 'rejected', 'cancelled', 'stale']) {
        const asked = deferred(), reply = deferred(), abort = new AbortController();
        f.services.userQuestions = { ask(args) { asked.resolve(args); return reply.promise; } };
        const pending = request({ agent, toolName: 'read', callId: 'call', reason: 'inspect package', signal: abort.signal });
        const { agent: parent, questions: [item] } = await asked.promise;
        assert.equal(parent, f.root);
        assert.equal(item.intent.kind, 'approval');
        assert.match(item.detail, /G-1.*task-1/);
        assert.match(item.detail, /build\/output/);
        const goal = (await f.view()).goals[0];
        assert.equal(goal.status, 'approval');
        assert.equal(goal.approvals[0].kind, 'tool');
        assert.equal(required(f.tasks.full.status('root')).blocked, 1);
        if (outcome === 'cancelled')
            abort.abort();
        if (outcome === 'stale')
            await f.control(task.goalId, { action: 'cancel', taskId: task.id });
        reply.resolve({ answers: [{ id: item.id, selected: [outcome === 'rejected' ? item.intent.reject : item.intent.approve] }] });
        assert.equal(await pending, outcome === 'stale' ? 'cancelled' : outcome);
        assert.equal(required(f.tasks.full.status('root')).pending, 0);
        assert.equal(required(f.tasks.full.status('root')).blocked, 0);
    }
    assert.equal(await request({ agent, toolName: 'read' }), 'unavailable');
});
test('Full task center recovers usage from worker logs across retries and reloads', async (t) => {
    const f = await fullFixture(t), first = await f.start('test package');
    const child = f.agents.get(first.sessionId).session;
    const sample = (turn, inputTokens) => child.append('assistant/message', { turn, step: 1,
        usage: { inputTokens, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 3 } });
    sample(1, 9);
    sample(1, 10);
    await f.work(first, { action: 'report', verdict: 'BLOCKED', evidence: 'offline' });
    f.stop(first);
    await f.sync();
    await f.control(first.goalId, { action: 'retry', taskId: first.id });
    const retry = await f.started((await f.view()).goals[0].tasks.at(-1));
    sample(2, 20);
    assert.deepEqual((await f.view()).goals[0].tasks.map((t) => t.tokens), [118, 128]);
    await f.work(retry, { action: 'report', verdict: 'BLOCKED', evidence: 'still offline' });
    f.stop(retry);
    await f.sync();
    let reads = 0;
    f.services.sessionQuery = {
        traceSession: async (id) => ({ target: { header: { id } }, complete: true }),
        observeSession: async (id) => {
            assert.equal(id, child.id);
            return { data: { seq: child.events.length, readEvents(start, end) {
                        reads++;
                        return child.events.map((e, seq) => ({ ...e, seq })).slice(start, end);
                    } } };
        },
    };
    const restored = f.make();
    for (let i = 0; i < 2; i++) {
        const goal = (await restored.full.center('root')).goals[0];
        assert.deepEqual(goal.tasks.map((t) => t.tokens), [118, 128]);
        assert.equal(goal.usage.total, 246);
        assert.equal(goal.usage.incomplete, true);
    }
    assert.equal(reads, 1);
});
test('Full session context survives rebinding while task evidence and permissions stay isolated', async (t) => {
    const f = await fullFixture(t);
    const constraints = ['全程只读：不得创建、修改、删除任何文件', '不得申请提权或沙箱升级', '不得创建新的子代理'];
    const a = await f.start('research', { taskType: 'research', constraints });
    const b = await f.start('independent');
    const agent = f.agents.get(a.sessionId);
    const job = f.tasks.assignment(agent.session);
    const context = await f.work(a, { action: 'context' });
    assert.deepEqual(context.policy, { readOnly: true, noDelegation: true, noEscalation: true });
    assert.equal(context.auditLog, job.auditLog);
    assert.equal((await f.work(b, { action: 'context' })).policy.readOnly, false);
    assert.ok(agent.session.events.some((e) => e.type === 'sandbox/mode' && e.data.mode === 'read-only'));
    await assert.rejects(f.plan(a, 'src'), /Read-only/);
    await assert.rejects(f.work(a, { action: 'details', taskId: b.id }), /another task/);
    assert.ok(f.tasks.full.denial({ agent, name: 'read', arguments: { sandbox_permissions: 'require_escalated' } }, agent.session));
    const details = await f.work(a, { action: 'details' });
    assert.deepEqual(JSON.parse(JSON.stringify(details)), details);
    const prompt = () => required(f.calls.findLast(([kind, r]) => kind === 'prompt' && r.sessionId === a.sessionId))[1].content[0].text;
    assert.ok(prompt().startsWith(context.protocol));
    agent.session.append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: prompt() }] });
    await f.work(a, { action: 'report', verdict: 'BLOCKED', evidence: 'offline' });
    f.stop(a);
    await f.sync();
    await f.control(a.goalId, { action: 'retry', taskId: a.id });
    const next = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(next.sessionId, a.sessionId);
    assert.equal(f.tasks.assignment(agent.session).context, job.context);
    assert.equal((await f.work(next, { action: 'context' })).taskId, next.id);
    assert.ok(!prompt().includes(context.protocol));
    assert.ok(prompt().includes(next.id));
    assert.equal(next.report, undefined);
    assert.deepEqual(f.make().assignment(agent.session).context, job.context);
});
test('Full acceptance kickoff uses a delivery index and retrieves only the selected evidence', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('inspect', { constraints: ['不得创建新的子代理'] });
    await f.plan(task, 'src');
    await f.check(task);
    const evidence = 'raw evidence '.repeat(250);
    await f.work(task, { action: 'report', verdict: 'PASS', evidence });
    f.stop(task);
    await f.sync();
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    const brief = required(f.calls.findLast(([kind]) => kind === 'prompt'))[1].content[0].text;
    assert.ok(brief.length < 800);
    assert.doesNotMatch(brief, /raw evidence|worker\.md|SKILL\.md|\.tsv|capabilities/);
    const ctx = await f.work(review, { action: 'context' });
    assert.equal(ctx.role, 'acceptance');
    assert.equal(ctx.policy.readOnly, true);
    assert.match(ctx.instructions[0], /worker\.md$/);
    const agent = f.agents.get(review.sessionId);
    assert.match(required(f.tasks.full.denial({ agent, name: 'pstack_subagent' }, agent.session)), /Delegation prohibited/);
    assert.match(brief, /pstack_work\(action="skills"/);
    const entry = { name: 'review-security', provider: 'fixture', invocation: { modelInvocable: true } };
    f.services.skills = { list: async () => [entry], get: async () => ({ ...entry, content: 'review instructions' }) };
    await f.ctx.hooks.get('agent/pre-step')({ agent }, async () => ({ kind: 'enter', messages: [
            { source: { kind: 'skill-catalog', entries: [entry] } },
        ] }));
    assert.equal((await f.work(review, { action: 'skills', capability: '安全审计' })).status, 'loaded');
    assert.match(required(f.tasks.full.denial({ agent, name: 'write' }, agent.session)), /Read-only/);
    const result = await f.work(review, { action: 'details', taskId: task.id });
    assert.equal(result.delivery.result, evidence);
    assert.equal(result.delivery.checks[0].passed, true);
    await assert.rejects(f.work(review, { action: 'details', taskId: 'task-unknown' }), /Unknown delivery/);
});
test('Full workers ask their own coordinator for one live skill category without publishing the catalog', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('inspect web page');
    const child = f.agents.get(task.sessionId);
    const peer = await f.start('unrelated task');
    const entry = (name, modelInvocable = true) => ({ name, provider: 'fixture', invocation: { modelInvocable },
        description: 'private summary', content: 'instructions for ' + name, resourceBase: { kind: 'directory', path: '/skills/' + name } });
    const pool = [entry('moli-websearch'), entry('moli-webfetch'), entry('office'), entry('private-web', false),
        entry('excluded-web'), entry('pstack'), entry('review', false), entry('review-bugbot'), entry('review-security'), entry('custom-lint')];
    const lookups = [], bodies = [];
    f.services.skills = {
        async list({ scope, cwd }) {
            assert.equal(cwd, f.cwd);
            lookups.push(scope);
            return scope === f.root ? pool : [...pool, entry('child-web')];
        },
        async get(name, { scope }) {
            assert.equal(scope, child);
            bodies.push(name);
            return pool.find(s => s.name === name);
        },
    };
    const step = f.ctx.hooks.get('agent/pre-step');
    const catalog = { source: { kind: 'skill-catalog', entries: [...pool.filter(s => s.name !== 'excluded-web'), entry('child-web')] } };
    const user = { source: { kind: 'user' } };
    const next = async () => ({ kind: 'enter', messages: [catalog, user] });
    assert.deepEqual((await step({ agent: f.root }, next)).messages, [user]);
    const first = await step({ agent: child }, next);
    assert.equal(first.messages[0], user);
    assert.equal(first.messages[1].source.summary, '子会话启动');
    assert.deepEqual((await step({ agent: child }, next)).messages, [user]);
    assert.equal(lookups.length, 0);
    const ask = (capability) => f.work(task, { action: 'skills', capability });
    const loaded = await ask('需要抓取网页');
    assert.equal(loaded.status, 'loaded');
    assert.equal(loaded.category, 'web');
    assert.deepEqual(lookups, [f.root, child]);
    assert.deepEqual(bodies, ['moli-websearch', 'moli-webfetch']);
    assert.equal(loaded.skills[1].content, 'instructions for moli-webfetch');
    assert.equal(loaded.skills[1].resourceBase.path, '/skills/moli-webfetch');
    assert.doesNotMatch(JSON.stringify(loaded), /private|office|excluded|child-web/);
    assert.deepEqual(await ask('网页和表格'), { status: 'choose', categories: ['web', 'office'] });
    assert.deepEqual(await ask('量子模拟'), { status: 'unavailable' });
    assert.deepEqual(await ask('pstack'), { status: 'unavailable' });
    assert.deepEqual(await ask('excluded-web'), { status: 'unavailable' });
    assert.deepEqual(await ask('child-web'), { status: 'unavailable' });
    assert.deepEqual(await f.work(peer, { action: 'skills', capability: 'web' }), { status: 'unavailable' });
    await assert.rejects(ask(' '), /capability/);
    assert.equal(bodies.length, 2);
    assert.deepEqual((await ask('review')).skills.map((s) => s.name), ['review-bugbot', 'review-security']);
    assert.equal((await ask('custom-lint')).skills[0].name, 'custom-lint');
    const history = [{ role: 'tool', content: [{ type: 'text', text: JSON.stringify(loaded) }] }];
    child.session.deriveMessages = () => history;
    assert.deepEqual(await ask('web'), { status: 'loaded', category: 'web', skills: [],
        alreadyInContext: ['moli-websearch', 'moli-webfetch'] });
    pool[1].content = 'updated fetch instructions';
    const refreshed = await ask('web');
    assert.deepEqual(refreshed.alreadyInContext, ['moli-websearch']);
    assert.deepEqual(refreshed.skills.map((s) => s.content), ['updated fetch instructions']);
    history.push({ source: { kind: 'compact-checkpoint' } });
    assert.equal((await ask('web')).skills.length, 2);
    assert.ok(f.tasks.full.denial({ agent: child, name: 'bash' }, child.session));
    assert.equal(f.calls.filter(([kind]) => kind === 'prompt').length, 2);
    await step({ agent: child }, async () => ({ kind: 'enter', messages: [{ source: { kind: 'skill-catalog', entries: [] } }] }));
    assert.deepEqual(await ask('web'), { status: 'unavailable' });
});
test('Full skill delivery rejects a stale assignment and a changed skill policy', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('review');
    const agent = f.agents.get(task.sessionId);
    const skill = { name: 'office', provider: 'fixture', invocation: { modelInvocable: true } };
    const ask = () => f.work(task, { action: 'skills', capability: '表格' });
    const started = deferred(), done = deferred();
    f.services.skills = { list: async () => [skill],
        get: async () => ({ ...skill, invocation: { modelInvocable: false }, content: 'hidden' }) };
    await f.ctx.hooks.get('agent/pre-step')({ agent }, async () => ({ kind: 'enter', messages: [
            { source: { kind: 'skill-catalog', entries: [skill] } },
        ] }));
    assert.deepEqual(await ask(), { status: 'unavailable' });
    f.services.skills.get = async () => { started.resolve(); await done.promise; return { ...skill, content: 'late' }; };
    const pending = ask();
    await started.promise;
    await f.work(task, { action: 'report', verdict: 'BLOCKED', evidence: 'ended' });
    done.resolve();
    await assert.rejects(pending, /Stale skill request/);
});
test('Full research inventory uses native reads and refuses stale evidence', async (t) => {
    const f = await fullFixture(t);
    await mkdir(join(f.cwd, 'lib'));
    await writeFile(join(f.cwd, 'lib', 'a.test.js'), 'a');
    await writeFile(join(f.cwd, 'lib', 'README'), 'b');
    await mkdir(join(f.cwd, 'node_modules'));
    await writeFile(join(f.cwd, 'node_modules', 'ignore.test.js'), 'ignore');
    const task = await f.start('inventory', { taskType: 'research', constraints: ['全程只读'] });
    const agent = f.agents.get(task.sessionId);
    f.services.tools.getAll = () => [{ name: 'glob' }, { name: 'read' }];
    f.services.tools.execute = () => assert.fail('must not launch bash');
    const check = (args = {}) => f.definitions.get('pstack_check').definition.execute({ suite: 'inventory', ...args }, { agent });
    await assert.rejects(check(), /filesystem.read/);
    assert.equal((await f.work(task, { action: 'capabilities', capability: 'filesystem.read' })).status, 'granted');
    await assert.rejects(check({ script: 'false' }), /no script/);
    await assert.rejects(check({ packagePath: f.cwd }), /exactly pstack_check/);
    await assert.rejects(check({ target: f.cwd }), /exactly pstack_check/);
    const result = await check();
    const cached = await check();
    assert.equal(cached.reused, true);
    assert.notEqual(cached.id, result.id);
    const stats = JSON.parse(result.output);
    assert.equal(stats.lib, 2);
    assert.equal(stats.tests, 1);
    assert.deepEqual(stats.extensions, { '.js': 1, '(none)': 1 });
    assert.equal(result.passed, true);
    assert.equal(f.ctx.hooks.has('tools/post-execute'), false);
    const definition = f.definitions.get('pstack_work').definition;
    assert.doesNotMatch(JSON.stringify(definition.parameters), /pageId|"page"/);
    assert.doesNotMatch(definition.description, /pageId/);
    await assert.rejects(f.work(task, { action: 'page', pageId: 'read-96', offset: 0 }), /Unknown worker action/);
    await writeFile(join(f.cwd, 'lib', 'README'), 'changed');
    await assert.rejects(f.work(task, { action: 'report', verdict: 'PASS', evidence: 'old' }), /Current passing/);
    await check();
    await f.work(task, { action: 'report', verdict: 'PASS', evidence: 'fresh listing' });
    f.stop(task);
    await f.sync();
    assert.equal((await f.tasks.get(f.root, task.id)).status, 'completed');
});
test('Full explicit dispatch blocks duplicate exploration and reports rejected delivery once to the parent', async (t) => {
    const f = await fullFixture(t);
    f.tasks.full.notice(f.root, [{ source: { kind: 'user' }, content: [{ type: 'text', text: '请创建一个子任务，对当前项目进行只读检查。' }] }]);
    assert.match(required(f.tasks.full.denial({ agent: f.root, name: 'glob' }, f.root.session)), /Delegate/);
    const task = await f.start('research', { taskType: 'research' });
    const agent = f.agents.get(task.sessionId);
    let ended = false;
    const receipt = await f.definitions.get('pstack_work').definition.execute({ action: 'report', verdict: 'PASS', evidence: 'unverified' }, { agent, concludeTurn() { ended = true; } });
    assert.equal(receipt.accepted, false);
    assert.equal(receipt.verdict, 'BLOCKED');
    assert.match(receipt.reason, /Unregistered/);
    assert.ok(ended);
    agent.session.append('assistant/message', { message: { content: [{ type: 'text', text: 'PASS' }] } });
    f.stop(task);
    await f.sync();
    await f.sync();
    const result = await f.tasks.get(f.root, task.id);
    assert.equal(result.status, 'failed');
    assert.equal(result.verdict, 'BLOCKED');
    assert.match((await f.tasks.output(f.root, { taskId: task.id })).text, /Delivery rejected/);
    const notifications = f.calls.filter(([kind, req]) => kind === 'prompt' && req.sessionId === 'root');
    assert.equal(notifications.length, 1);
    const text = notifications[0][1].content[0].text;
    assert.match(text, /Delivery rejected/);
    f.tasks.full.notice(f.root, [{ source: { kind: 'user' }, content: [{ type: 'text', text }] }]);
    assert.match(required(f.tasks.full.denial({ agent: f.root, name: 'pstack_task_create' }, f.root.session)), /Summarize/);
});
test('Full revises legacy shell inference, enables terminal summaries and preserves explicit shell checks', async (t) => {
    const { capabilityPlan } = await import('../lib/workspace-goals.mjs');
    const f = await fullFixture(t);
    const task = await f.start('files', { taskType: 'research', constraints: ['全程只读'], requiredCapabilities: ['isolatedShell'] });
    await f.work(task, { action: 'report', verdict: 'BLOCKED', evidence: 'old task' });
    f.states.get('root').running = true;
    f.stop(task);
    await f.sync();
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const saved = JSON.parse(await readFile(path, 'utf8'));
    const [old] = saved.tasks;
    assert.deepEqual(old.inferredCapabilities, ['isolatedShell']);
    old.requiredCapabilities = ['isolatedShell'];
    delete old.inferredCapabilities;
    delete saved.goals[0].notifyParent;
    const explicit = capabilityPlan({ ...saved.goals[0], original: '必须使用 Bash' }, old, 'worker');
    assert.deepEqual(explicit.requiredCapabilities, ['isolatedShell']);
    assert.equal(explicit.shellRequired, true);
    await writeFile(path, JSON.stringify(saved));
    const restored = f.make();
    await restored.full.control('root', { action: 'revise', goalId: task.goalId, taskIds: [task.id], prompt: 'list files' });
    const next = await f.started((await restored.full.center('root')).goals[0].tasks.at(-1), restored);
    assert.equal(next.sessionId, task.sessionId);
    const updated = JSON.parse(await readFile(path, 'utf8'));
    assert.deepEqual(updated.tasks.at(-1).requiredCapabilities, []);
    assert.deepEqual(updated.tasks.at(-1).inferredCapabilities, ['isolatedShell']);
    assert.equal(updated.goals[0].notifyParent, true);
});
test('Full switches coordinator tools before capture and restores them at turn end', async (t) => {
    const f = await fullFixture(t);
    let allowed;
    f.root.ctx = { get: () => ({ restrict({ allow }) { allowed = allow; return () => { allowed = undefined; }; } }) };
    const claim = (text) => f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message: {
            source: { kind: 'user' }, content: [{ type: 'text', text }],
        } });
    claim('请创建一个子任务');
    assert.deepEqual(allowed, ['pstack_task_create']);
    assert.equal(f.tasks.full.phaseAllows(f.root.session, 'output'), false);
    claim('[pstack-result] complete');
    assert.deepEqual(allowed, ['pstack_task_status', 'pstack_task_output']);
    f.tasks.full.observeIntake(f.root.session, { type: 'turn/end' });
    assert.equal(allowed, undefined);
    assert.equal(f.tasks.full.phaseAllows(f.root.session, 'create'), true);
    const skill = (name) => f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message: {
            source: { kind: 'skill-invocation', form: 'instructions', name }, content: [{ type: 'text', text: '创建子任务' }],
        } });
    skill('pstack');
    assert.deepEqual(allowed, ['pstack_task_create']);
    skill('pstack-off');
    assert.equal(allowed, undefined);
});
test('Full accepts all passing stages only with complete coverage and current checks', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('research', { taskType: 'research', constraints: ['对当前项目执行只读检查'], criteria: ['A', 'B'] });
    const check = await f.check(task);
    const report = { action: 'report', verdict: 'PASS', evidence: 'checked', coverage: ['A'],
        stages: ['A', 'B'].map(name => ({ name, verdict: 'PASS', evidence: 'verified', checkId: check.id })) };
    await assert.rejects(f.work(task, report), /coverage/);
    report.coverage.push('B');
    report.stages[1].checkId = 'unknown';
    await assert.rejects(f.work(task, report), /stage check/);
    report.stages[1].checkId = check.id;
    await f.work(task, report);
    f.stop(task);
    await f.sync();
    assert.equal((await f.view()).goals[0].status, 'acceptance');
});
test('New session default does not override a persisted mode', async (t) => {
    const f = await fixture(t);
    const make = () => registerWorkspaceTasks(f.ctx, { ...f.settings, defaultTaskMode: 'full' }, f.runtime);
    const tasks = make();
    assert.equal(await tasks.isEnabled('root'), true);
    await tasks.setEnabled('root', false);
    assert.equal(await make().isEnabled('root'), false);
});
async function researchDelivery(f, extra = {}, coverage = ['count verified'], beforeCheck) {
    const task = await f.start('count files', { taskType: 'research', constraints: ['全程只读'], criteria: ['count'], ...extra });
    const agent = f.agents.get(task.sessionId);
    f.services.tools.getAll = () => [{ name: 'glob' }, { name: 'read' }];
    await f.work(task, { action: 'capabilities', capability: 'filesystem.read' });
    await beforeCheck?.();
    const check = await f.definitions.get('pstack_check').definition.execute({ suite: 'inventory' }, { agent });
    await f.work(task, { action: 'report', verdict: 'PASS', coverage, evidence: check.output });
    f.stop(task);
    await f.sync();
    return (await f.view()).goals[0];
}
test('Full L1 unifies criteria, records a fresh inventory proof and skips model acceptance', async (t) => {
    const f = await fullFixture(t);
    const goal = await researchDelivery(f, { tasks: [{ title: 'files', prompt: 'inventory', criteria: ['extensions'] }] }, ['count verified', 'extensions verified']);
    assert.equal(goal.status, 'verified');
    assert.equal(goal.acceptanceLevel, 'L1');
    assert.equal(goal.tasks.length, 1);
    assert.equal(goal.acceptanceProof.criteria, 2);
    assert.equal(goal.acceptanceProof.listingHash, goal.tasks[0].checks[0].listingHash);
    assert.ok(goal.acceptanceProof.listingHash);
    assert.equal(goal.productVerdict, 'PASS');
});
for (const length of [11477, 17000])
    test('Full L1 delivers bounded read-only evidence with exact continuation ' + length, async (t) => {
        const f = await fullFixture(t);
        f.runtime.taskId = () => 'dispatch';
        const receipt = await f.dispatch('inspect', { taskType: 'research', constraints: ['全程只读'], criteria: ['count'] });
        assert.match(receipt.message, /会话日志和任务记录/);
        const task = await f.started(receipt);
        const agent = f.agents.get(task.sessionId);
        f.services.tools.getAll = () => [{ name: 'glob' }, { name: 'read' }];
        await f.work(task, { action: 'capabilities', capability: 'filesystem.read' });
        await f.definitions.get('pstack_check').definition.execute({ suite: 'inventory' }, { agent });
        const evidence = 'file list ' + 'x'.repeat(length - 10);
        await f.work(task, { action: 'report', verdict: 'PASS', coverage: ['count verified'], evidence });
        f.stop(task);
        await f.sync();
        const prompt = required(f.calls.find(([kind, req]) => kind === 'prompt' && req.sessionId === 'root'))[1];
        const text = prompt.content[0].text;
        assert.match(text, /Never claim zero disk writes/);
        assert.equal(f.tasks.full.summaryTaskId('root', prompt.requestId), 'dispatch');
        assert.equal(f.tasks.full.summaryTaskId('root', prompt.requestId + '-other'), undefined);
        assert.equal(f.tasks.full.summaryTaskId('other', prompt.requestId), undefined);
        const payload = text.slice(text.indexOf('{'));
        assert.ok(payload.length <= 12288);
        const [row] = JSON.parse(payload).results;
        assert.equal(!!row.truncated, length > 12288);
        let result = row.evidence;
        let offset = row.nextOffset;
        while (offset != null) {
            assert.equal(offset, result.length);
            const page = await f.tasks.output(f.root, { taskId: task.id, offset, limit: 4096 });
            result += page.text;
            offset = page.nextOffset;
        }
        assert.equal(result, evidence);
    });
test('Full L1 escalates missing coverage to focused L2 review', async (t) => {
    const f = await fullFixture(t);
    const goal = await researchDelivery(f, {}, []);
    assert.equal(goal.acceptanceLevel, 'L2');
    assert.equal(goal.status, 'acceptance');
    assert.equal(goal.tasks.length, 2);
    const review = await f.started(goal.tasks[1]);
    assert.equal(review.sessionId, goal.tasks[0].sessionId);
    assert.match(f.tasks.assignment(f.agents.get(review.sessionId).session).context.protocol, /Check critical claims/);
    f.services.tools.getAll = () => ['glob', 'read', 'todo_write'].map(name => ({ name }));
    const grant = await f.work(review, { action: 'capabilities', capability: 'filesystem.read' });
    assert.deepEqual(grant.tools, ['glob', 'read']);
});
test('Full explicit strict review overrides eligible inventory and is attached to the reviewer', async (t) => {
    const f = await fullFixture(t);
    const goal = await researchDelivery(f, { acceptanceLevel: 'L3' });
    assert.equal(goal.status, 'acceptance');
    const review = await f.started(goal.tasks[1]);
    const job = f.tasks.assignment(f.agents.get(review.sessionId).session);
    assert.equal(job.acceptanceLevel, 'L3');
    assert.match(job.context.protocol, /fresh independent verification/);
});
test('Full level requests cannot bypass development, independent verification or high-risk review', async (t) => {
    const f = await fullFixture(t);
    for (const [title, level] of [['update code', 'L2'], ['核心重构', 'L3'], ['权限变更', 'L3']]) {
        assert.equal((await f.dispatch(title, { acceptanceLevel: 'L1' })).acceptanceLevel, level);
    }
    const goal = await researchDelivery(await fullFixture(t), { prompt: '请独立验收' });
    assert.equal(goal.acceptanceLevel, 'L2');
    await assert.rejects(f.dispatch('unknown', { acceptanceLevel: 'L0' }), /Invalid acceptanceLevel/);
});
test('Full L1 rejects a baseline captured only after an intervening edit', async (t) => {
    const f = await fullFixture(t);
    const goal = await researchDelivery(f, {}, undefined, () => writeFile(join(f.cwd, 'another-file.js'), 'changed'));
    assert.equal(goal.acceptanceLevel, 'L2');
    assert.equal(goal.status, 'acceptance');
    assert.equal(goal.acceptanceProof, undefined);
});
test('Full evidence index replays only authorized original lines from the current delivery', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('inspect');
    const session = f.agents.get(task.sessionId).session;
    session.append('tool/call', { callId: 'abc', name: 'read', arguments: '{"file_path":"a.js"}' });
    session.append('tool/result', { message: { toolCallId: 'abc', content: [{ type: 'text', text: '3: first\n4: last' }] } });
    const event = session.events.at(-1);
    event.seq = session.events.length - 1;
    await f.finish(task);
    const goal = (await f.view()).goals[0];
    const review = await f.started(goal.tasks.at(-1));
    const query = { action: 'evidence', taskId: task.id };
    assert.deepEqual((await f.work(review, query)).evidence, []);
    f.services.tools.getAll = () => [{ name: 'read' }];
    await f.work(review, { action: 'capabilities', capability: 'filesystem.read' });
    const [entry] = (await f.work(review, query)).evidence;
    assert.equal(entry.from, 3);
    assert.equal(entry.to, 4);
    query.evidenceId = entry.id;
    assert.equal((await f.work(review, { ...query, line: 4 })).text, '4: last');
    await assert.rejects(f.work(review, { ...query, line: 5 }), /not captured/);
    await assert.rejects(f.work(review, { ...query, taskId: 'unknown' }), /Unknown delivery/);
    event.data.message.content[0].text = 'redacted';
    await assert.rejects(f.work(review, query), /changed/);
});
test('Full verification issues reopen read-only acceptance, retain evidence without a report revision cap', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('work');
    await f.finish(task);
    const review = await f.started((await f.view()).goals[0].tasks[1]);
    const session = f.agents.get(review.sessionId).session;
    const current = () => f.tasks.assignment(session);
    const submit = (evidence) => f.work(review, { action: 'report', verdict: 'PASS', evidence, coverage: ['yes'] });
    const reopen = (job) => f.tasks.full.reopen(session, { id: 'verify', verdict: 'ISSUES', summary: 'line mismatch' }, job);
    await f.check(review);
    await submit('first');
    const first = current();
    assert.equal((await reopen(first)).status, 'reopened');
    assert.equal(current().context.policy.readOnly, true);
    await f.check(review);
    await submit('second');
    await assert.rejects(reopen(first), /Stale/);
    assert.equal((await reopen(current())).status, 'reopened');
    await submit('third');
    assert.equal((await reopen(current())).status, 'reopened');
    assert.equal(current().context.policy.readOnly, true);
    await submit('fourth');
    const final = (await f.view()).goals[0].tasks[1];
    assert.deepEqual(final.reportHistory.map((v) => v.report.evidence), ['first', 'second', 'third']);
    assert.equal(final.report.version, 4);
    assert.equal(final.stopReason, undefined);
});
test('Legacy model and tool caps are ignored in saved settings and pinned revisions', async () => {
    const { stageUsage, stopReason, effectiveLimits } = await import('../lib/stage-limits.mjs');
    const defaults = normalizeConfig({}).stageLimits;
    const counts = { modelCalls: 64, toolCalls: 160, acceptanceRounds: 20 };
    const usage = { ...stageUsage([]), models: 64, tools: 160, rounds: 20, tokens: 100 };
    const review = { role: 'acceptance' };
    assert.equal(stopReason(usage, {}, defaults), undefined);
    assert.equal(stopReason(usage, review, defaults), undefined);
    assert.equal(stopReason(usage, { stopReason: 'cancelled' }, defaults), 'cancelled');
    assert.match(stopReason(usage, {}, effectiveLimits(defaults, { executionTokens: 100 })), /Token/);
    for (const limits of [normalizeConfig({ stageLimits: counts }).stageLimits, effectiveLimits(defaults, counts)]) {
        assert.equal(Object.hasOwn(limits, 'modelCalls'), false);
        assert.equal(Object.hasOwn(limits, 'toolCalls'), false);
        assert.equal(stopReason(usage, {}, limits), undefined);
        assert.match(stopReason(usage, review, limits), /验收轮次/);
    }
});
test('Full keeps counting past 64 model requests and 160 tools without implicit stops', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('inspect');
    const agent = f.agents.get(task.sessionId);
    for (let i = 0; i < 65; i++)
        agent.session.append('assistant/message', { usage: { totalTokens: 2 } });
    for (let i = 0; i < 161; i++)
        agent.session.append('tool/call', { name: 'read', callId: String(i) });
    const decision = await f.ctx.hooks.get('agent/pre-step')({ agent, turn: 1, step: 66 }, async () => ({ kind: 'enter', messages: [] }));
    assert.equal(decision.kind, 'enter');
    const usage = (await f.view()).goals[0].tasks[0].stageUsage;
    assert.deepEqual([usage.models, usage.tools, usage.tokens], [65, 161, 130]);
});
test('Full acceptance can pass round 20 without a countdown unless explicitly limited', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('research', { taskType: 'research', criteria: ['project', 'proposals'] });
    await f.finish(task);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(review.role, 'acceptance');
    const agent = f.agents.get(review.sessionId);
    for (let i = 1; i <= 21; i++) {
        agent.session.append('assistant/message', { usage: { totalTokens: 1 } });
        if (![12, 19, 21].includes(i))
            continue;
        const decision = await f.ctx.hooks.get('agent/pre-step')({ agent, turn: 1, step: i + 1 }, async () => ({ kind: 'enter', messages: [] }));
        assert.equal(decision.kind, 'enter');
        assert.doesNotMatch(JSON.stringify(decision.messages), /Acceptance replies left/);
    }
    const { stageUsage, stopReason } = await import('../lib/stage-limits.mjs');
    const usage = stageUsage(agent.session.snapshotEvents());
    assert.equal(usage.rounds, 21);
    assert.equal(stopReason(usage, { role: 'acceptance' }, {}), undefined);
    assert.match(stopReason(usage, { role: 'acceptance' }, { acceptanceRounds: 21 }), /21\/21/);
});
test('Full keeps complete check logs and hashes across successful and failed runs', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('Check');
    for (const exitCode of [0, 1]) {
        const stdout = '首行 ' + exitCode + '\n' + 'data\n'.repeat(1600);
        const stderr = '诊断\n'.repeat(1200) + '末行';
        const expected = stdout + '\n' + stderr;
        f.services.tools.execute = async () => ({ results: [{ result: { value: {
                            exitCode, stdout: { text: stdout }, stderr: { text: stderr }
                        } } }] });
        const receipt = await f.check(task);
        const stored = (await f.view()).goals[0].tasks[0].checks.at(-1);
        for (const row of [receipt, stored]) {
            assert.equal(row.passed, exitCode === 0);
            assert.equal(row.output.length, expected.length);
            assert.equal(row.output, expected);
            assert.equal(row.outputHash, createHash('sha256').update(expected).digest('hex'));
        }
    }
});
test('Full enforces the per-stage Token budget before another request and surfaces BLOCKED', async (t) => {
    const f = await fullFixture(t);
    Object.assign(f.settings.stageLimits, { executionTokens: 125 });
    const task = await f.start('inspect');
    const agent = f.agents.get(task.sessionId);
    agent.session.append('assistant/message', { usage: { totalTokens: 125 } });
    const decision = await f.ctx.hooks.get('agent/pre-step')({ agent, turn: 1, step: 2 }, () => assert.fail('extra request'));
    assert.equal(decision.kind, 'reject');
    f.stop(task);
    await f.sync();
    const done = (await f.view()).goals[0].tasks[0];
    assert.equal(done.verdict, 'BLOCKED');
    assert.equal(done.stageUsage.tokens, 125);
    assert.match(done.error, /Token/);
});
test('Stage limits count original messages and respect opt-in failure limits, with a shared L2 and L3 round limit', async () => {
    const { stageUsage, stopReason } = await import('../lib/stage-limits.mjs');
    const { stageLimits } = normalizeConfig({});
    const events = [{ type: 'assistant/message', data: { usage: { inputTokens: 10, cacheReadTokens: 30, outputTokens: 10 } } }];
    const result = (status) => {
        const callId = String(events.length);
        events.push({ type: 'tool/call', data: { callId, name: 'pstack_work', arguments: '{"action":"capabilities","capability":"filesystem.read"}' } }, { type: 'tool/result', data: { message: { toolCallId: callId, content: [{ type: 'text', text: JSON.stringify({ status }) }] } } });
    };
    result('unavailable');
    events.push({ ...events.at(-1), surfaceOp: { op: 'replace' } });
    assert.equal(stopReason(stageUsage(events), {}, stageLimits), undefined);
    result('unavailable');
    assert.equal(stopReason(stageUsage(events), {}, stageLimits), undefined);
    assert.match(stopReason(stageUsage(events), {}, { ...stageLimits, failures: 2 }), /filesystem.read/);
    result('granted');
    const usage = stageUsage(events);
    assert.equal(usage.tokens, 50);
    assert.equal(stopReason(usage, {}, stageLimits), undefined);
    assert.equal(stopReason(usage, { role: 'acceptance', acceptanceLevel: 'L2' }, { ...stageLimits, executionTokens: 1 }), undefined);
    assert.match(stopReason(usage, { role: 'acceptance', acceptanceLevel: 'L3', priorRounds: 19 }, { ...stageLimits, acceptanceRounds: 20 }), /20\/20/);
    assert.equal(usage.tools, 3);
});
test('Stage limits count parallel missing reads and let the next step recover by default', async () => {
    const { stageUsage, stopReason } = await import('../lib/stage-limits.mjs');
    const { stageLimits } = normalizeConfig({});
    const missing = (step, callId) => [
        { type: 'tool/call', data: { turn: 1, step, callId, name: 'read' } },
        { type: 'tool/result', data: { message: { toolCallId: callId, isError: true,
                    content: [{ type: 'text', text: 'Error: cannot read "' + callId + '": not found' }] } } },
    ];
    const events = [...missing(2, 'a'), ...missing(2, 'b')];
    const usage = stageUsage(events);
    assert.equal(usage.tools, 2);
    assert.equal(usage.failures.read, 1);
    assert.match(usage.recovery ?? '', /glob/);
    assert.equal(stopReason(usage, {}, stageLimits), undefined);
    assert.equal(stopReason(stageUsage([...events, ...missing(3, 'c')]), {}, stageLimits), undefined);
    assert.match(stopReason(stageUsage([...events, ...missing(3, 'c')]), {}, { ...stageLimits, failures: 2 }), /read/);
});
test('Named suite argument errors in one step allow a correction but count both calls', async () => {
    const { stageUsage, stopReason } = await import('../lib/stage-limits.mjs');
    const { checkScript } = await import('../lib/workspace-checks.mjs');
    const { stageLimits } = normalizeConfig({});
    const invalid = (step, suite) => {
        const callId = step + suite;
        const args = { suite, script: 'echo ok' };
        let message = '';
        try {
            checkScript(suite, args.script);
        }
        catch (e) {
            message = String(e);
        }
        assert.match(message, /Omit script/);
        return [
            { type: 'tool/call', data: { turn: 1, step, callId, name: 'pstack_check', arguments: JSON.stringify(args) } },
            { type: 'tool/result', data: { message: { toolCallId: callId, isError: true, content: [{ type: 'text', text: message }] } } },
        ];
    };
    const events = [...invalid(2, 'node'), ...invalid(2, 'npm')];
    const usage = stageUsage(events);
    assert.equal(usage.tools, 2);
    assert.equal(usage.failures['pstack_check/arguments'], 1);
    assert.equal(stopReason(usage, {}, stageLimits), undefined);
    assert.equal(stopReason(stageUsage([...events, ...invalid(3, 'node')]), {}, stageLimits), undefined);
    assert.match(stopReason(stageUsage([...events, ...invalid(3, 'node')]), {}, { ...stageLimits, failures: 2 }), /pstack_check/);
});
test('Repeated reads get a progress reminder without consuming the failure budget', async () => {
    const { stageUsage } = await import('../lib/stage-limits.mjs');
    const events = Array.from({ length: 6 }, (_, i) => [
        { type: 'assistant/message', data: {} },
        { type: 'tool/call', data: { name: 'read', callId: String(i), arguments: JSON.stringify({ file_path: 'a', offset: i }) } },
        { type: 'tool/result', data: { message: { toolCallId: String(i) } } },
    ]).flat();
    const usage = stageUsage(events);
    assert.match(usage.recovery ?? '', /Repeated reads/);
    assert.deepEqual(usage.failures, {});
    assert.equal(usage.tools, 6);
    assert.equal(stageUsage([...events, { type: 'assistant/message', data: {} }]).recovery, undefined);
});
test('Evidence citations bind contiguous ranges across pages and flag gaps', async () => {
    const { citationIndex } = await import('../lib/workspace-evidence.mjs');
    const index = [{ id: 'ev-1', path: 'package.json', from: 41, to: 80, tool: 'read' },
        { id: 'ev-2', path: 'package.json', from: 81, to: 104, tool: 'read' }];
    const [row] = citationIndex(index, ['package.json:72–87, package.json#L40-L43, lib/other.js:2']);
    assert.deepEqual(row.references.map((r) => r.captured), [true, false, false]);
    assert.deepEqual(row.references[0].ids, ['ev-1', 'ev-2']);
});
test('Evidence accepts DSH grep citations only on matched lines', async () => {
    const { evidenceIndex, citationIndex } = await import('../lib/workspace-evidence.mjs');
    const events = [
        { seq: 1, type: 'tool/call', data: { callId: 'grep1', name: 'grep', arguments: '{}' } },
        { seq: 2, type: 'tool/result', surfaceOp: 'append', sourceEventSeqs: [1], data: { message: {
                    toolCallId: 'grep1', content: [{ type: 'text', text: 'Found 2 matches\n\nlib/a.mjs\nLine 1: first\nLine 3: third' }]
                } } },
    ];
    const index = evidenceIndex({ id: 's', snapshotEvents: () => events }, { sessionId: 's' });
    const [row] = citationIndex(index, ['lib/a.mjs:1 a.mjs:3 lib/a.mjs:1-3']);
    assert.deepEqual(row.references.map((r) => r.captured), [true, true, false]);
});
async function stockReport(t) {
    const f = await fullFixture(t);
    const shop = shopFixture();
    t.after(() => rm(shop, { recursive: true, force: true }));
    await writeFile(join(f.cwd, 'items.json'), await readFile(join(shop, 'items.json')));
    intakeRequest(f, '只读检查 items.json，按 SKU 计算总库存和总货值，不执行脚本');
    const task = await selectRoute(f, await forward(f, { managed: true }), 'research', { criteria: ['来源', '分项', '合计', '范围'] });
    const agent = f.agents.get(task.sessionId);
    f.services.tools.getAll = () => [{ name: 'glob' }, { name: 'read' }];
    await f.work(task, { action: 'capabilities', capability: 'filesystem.read' });
    const check = await f.definitions.get('pstack_check').definition.execute({ suite: 'inventory' }, { agent });
    let ended = 0;
    const submit = (args) => f.definitions.get('pstack_work').definition.execute(args, { agent, concludeTurn() { ended++; } });
    const report = { action: 'report', verdict: 'PASS', evidence: '来源 items.json',
        coverage: { C1: '来源 items.json', C2: 'A 1250×2，B 2000×0，C 330×3', C3: '库存 5 件，货值 3490 分', C4: '只读' } };
    const stages = [{ name: '读取', verdict: 'PASS', checkId: check.id, evidence: report.evidence },
        { name: '计算', verdict: 'PASS', evidence: report.coverage.C3 }, { name: '复核', verdict: 'PASS', evidence: '2500 + 990' }];
    return { f, task, report, stages, submit, ended: () => ended };
}
test('Full L1 lets a worker correct omitted stage IDs and delivers the calculation once', async (t) => {
    const { f, task, report, stages, submit, ended } = await stockReport(t);
    const receipt = await submit({ ...report, stages });
    assert.equal(receipt.code, 'PSTACK_MISSING_STAGE_CHECK');
    assert.equal(receipt.accepted, false);
    assert.equal(ended(), 0);
    assert.equal((await f.view()).goals[0].tasks[0].report, undefined);
    await submit(report);
    assert.equal(ended(), 1);
    f.stop(task);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.status, 'verified');
    assert.equal(goal.tasks.length, 1);
    assert.equal(goal.tasks[0].checks.length, 1);
    const prompt = required(f.calls.find(([kind, req]) => kind === 'prompt' && req.sessionId === 'root'))[1].content[0].text;
    const [row] = JSON.parse(prompt.slice(prompt.indexOf('{'))).results;
    assert.equal(row.evidence, report.evidence);
    assert.deepEqual(row.details, [report.coverage.C2, report.coverage.C3, report.coverage.C4]);
});
test('Full requests the exact current check ID before accepting a shortened reference', async (t) => {
    const { f, task, report, stages, submit, ended } = await stockReport(t);
    const stage = stages[0];
    const receipt = await submit({ ...report, stages: [{ ...stage, checkId: stage.checkId.slice(0, 8) }] });
    assert.equal(receipt.code, 'PSTACK_MISSING_STAGE_CHECK');
    assert.equal(receipt.accepted, false);
    assert.ok(receipt.reason.includes(stage.checkId));
    assert.equal(ended(), 0);
    assert.equal((await f.view()).goals[0].tasks[0].report, undefined);
    await submit({ ...report, stages: [stage] });
    f.stop(task);
    await f.sync();
    assert.equal((await f.view()).goals[0].status, 'verified');
});
test('Full can follow up after a rejected report without approving it or inheriting evidence', async (t) => {
    const { f, task, report, stages, submit } = await stockReport(t);
    const receipt = await submit({ ...report, stages: [{ ...stages[0], checkId: 'unknown' }] });
    assert.equal(receipt.verdict, 'BLOCKED');
    f.stop(task);
    await f.sync();
    f.states.get('root').running = false;
    intakeRequest(f, '解释上次为什么未通过');
    const next = await forward(f, { managed: true, followUpOf: 'last' }, 'why');
    assert.equal(next.sessionId, task.sessionId);
    const prompt = f.calls.findLast(([name, req]) => name === 'prompt' && req.sessionId === task.sessionId);
    assert.match(prompt?.[1].content[0].text, /prior report was rejected/);
    await naturalReply(f, next, '没有提供有效的检查编号。');
    const view = await f.view();
    const original = view.goals.find((g) => g.id === task.goalId);
    assert.equal(original.status, 'failed');
    assert.equal(original.tasks[0].report, undefined);
    const follow = view.goals.find((g) => g.id === next.goalId);
    assert.equal(follow.status, 'answered');
    assert.equal(original.tasks[0].checks.length, 1);
    assert.equal(follow.tasks[0].checks, undefined);
});
for (const failure of ['unknown', 'stale'])
    test('Full L1 rejects stage omissions with ' + failure + ' proof', async (t) => {
        const { f, report, stages, submit, ended } = await stockReport(t);
        if (failure === 'unknown')
            stages[2].checkId = 'unknown';
        if (failure === 'stale')
            await writeFile(join(f.cwd, 'items.json'), '[]');
        const receipt = await submit({ ...report, stages });
        assert.equal(receipt.verdict, 'BLOCKED');
        assert.equal(ended(), 1);
        assert.equal((await f.view()).goals[0].tasks[0].report, undefined);
    });
test('Full L1 repairs six rows against five criteria without repeating reads or checks', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('inspect', { taskType: 'research', constraints: ['全程只读'],
        criteria: ['all', 'manifest', 'counts', 'pool', 'constraints'] });
    const agent = f.agents.get(task.sessionId);
    f.services.tools.getAll = () => [{ name: 'glob' }, { name: 'read' }];
    await f.work(task, { action: 'capabilities', capability: 'filesystem.read' });
    const check = await f.definitions.get('pstack_check').definition.execute({ suite: 'inventory' }, { agent });
    let ended = 0;
    const submit = (args) => f.definitions.get('pstack_work').definition.execute(args, { agent, concludeTurn() { ended++; } });
    const coverage = ['manifest', 'top', 'lib', 'tests', 'pool', 'constraints'];
    const report = { action: 'report', verdict: 'PASS', evidence: 'full result', coverage,
        stages: coverage.slice(0, 5).map(name => ({ name, evidence: name, verdict: 'PASS', checkId: check.id })) };
    const receipt = await submit(report);
    assert.equal(ended, 0);
    assert.equal(receipt.code, 'PSTACK_REPORT_FORMAT');
    const draft = await f.tasks.output(f.root, { taskId: task.id });
    assert.equal(draft.verified, false);
    assert.match(draft.text, /full result/);
    await submit({ ...report, coverage: { C1: 'all', C2: 'manifest', C3: ['top', 'lib', 'tests'], C4: 'pool', C5: 'constraints' } });
    assert.equal(ended, 1);
    f.stop(task);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.status, 'verified');
    assert.equal(goal.tasks.length, 1);
    assert.equal(goal.tasks[0].checks.length, 1);
    assert.equal(goal.tasks[0].report.coverageById.C3, 'top\nlib\ntests');
    assert.equal(goal.tasks[0].report.evidence, report.evidence);
    assert.equal(goal.tasks[0].rejectedReports[0].kind, 'format');
});
test('Full coverage validates IDs, repeated tagged rows, evidence IDs and historical recovery', async () => {
    const { normalizeCoverage, stageSources, rejectedText } = await import('../lib/report-coverage.mjs');
    const index = [{ id: 'ev-3', tool: 'read', path: 'package.json' }];
    const map = (value) => normalizeCoverage(['one', 'two'], value, index);
    assert.deepEqual(map(['C2: second', 'C1: ev-3', 'C2: more']), ['ev-3', 'second\nmore']);
    assert.deepEqual(map({ C2: ['second'], C1: 'first' }), ['first', 'second']);
    for (const bad of [{ C1: 'one' }, { C1: ['ev-9'], C2: 'two' }, { C1: 'one', C2: 'two', C3: 'other' }])
        assert.throws(() => map(bad), /coverage/);
    assert.throws(() => stageSources([{ evidenceIds: ['ev-99'] }], index), /unknown stage/);
    assert.deepEqual(stageSources([{ name: 'package.json', evidence: 'read' }], index)[0].evidenceIds, ['ev-3']);
    const event = { type: 'tool/call', data: { name: 'pstack_work', arguments: '{"action":"report","evidence":"historical"}' } };
    assert.equal(rejectedText({ reportError: 'bad' }, [event]), 'historical');
    assert.equal(rejectedText({}, [event]), undefined);
});
test('Full L1 ignores legacy revision limits and never promotes invalid submissions', async (t) => {
    const f = await fullFixture(t);
    Object.assign(f.settings.stageLimits, { revisions: 1 });
    const task = await f.start('inspect', { taskType: 'research', constraints: ['全程只读'], criteria: ['a', 'b'] });
    const agent = f.agents.get(task.sessionId);
    await f.check(task);
    let ended = false;
    const submit = (args) => f.definitions.get('pstack_work').definition.execute(args, { agent, concludeTurn() { ended = true; } });
    for (let i = 0; i < 4; i++) {
        const result = await submit({ action: 'report', verdict: 'PASS', evidence: 'draft', coverage: { C1: 'one' } });
        assert.equal(result.code, 'PSTACK_REPORT_FORMAT');
        assert.equal(result.accepted, false);
        assert.equal(result.draftId, undefined);
        assert.equal(ended, false);
    }
    const goal = (await f.view()).goals[0];
    assert.equal(goal.tasks[0].report, undefined);
    assert.equal(goal.tasks[0].rejectedReports.length, 1);
    assert.equal((await f.tasks.output(f.root, { taskId: task.id })).verified, false);
    assert.equal((await submit({ action: 'report', verdict: 'PASS', evidence: 'done', coverage: ['one', 'two'] })).accepted, true);
    assert.ok(ended);
});
test('Full exposes only the requested coordinator operations, including execution checks', async (t) => {
    const f = await fullFixture(t);
    const { session } = f.root, { full } = f.tasks;
    let allowed = [];
    f.root.ctx = { get: () => ({ restrict({ allow }) { allowed = allow; return () => { allowed = []; }; } }) };
    const cases = [
        ['你好', ['pstack_task_create']],
        ['并行派两个工作者各自检查一个模块', ['pstack_task_parallel']],
        ['解释并行执行任务的原理', ['pstack_task_create']],
        ['不要启动子任务，并行检查目录', []],
        ['刚才那个记账 APP，增加家庭共享', ['pstack_task_status', 'pstack_task_control', 'ask_user_question']],
        ['刚才的回答改成三行', ['pstack_task_create']],
        ['你刚才的解释不够清楚。请补充一个反例。', ['pstack_task_create']],
        ['对 G-3 的方案有意见。请增加筛选功能。', ['pstack_task_status', 'pstack_task_control', 'ask_user_question']],
        ['聊聊会员系统', ['pstack_task_create']],
        ['先梳理需求边界，怎么实现导出', ['pstack_task_create']],
        ['如何修复这个问题？', ['pstack_task_create']],
        ['先不写代码，讨论方案', ['pstack_task_create']],
        ['修复任务进度条的颜色', ['pstack_task_create']],
        ['给我写一份任务管理产品介绍', ['pstack_task_create']],
        ['How do I build a task manager?', ['pstack_task_create']],
        ['What is the status of task-1?', ['pstack_task_status']],
        ['检查仓库，不要修改文件', ['pstack_task_create']],
        ['查看任务进度', ['pstack_task_status']],
        ['Show task-1 output', ['pstack_task_status', 'pstack_task_output']],
        ['暂停 G-1', ['pstack_task_status', 'pstack_task_control']],
        ['查看历史批次', ['pstack_task_batch']],
    ];
    for (const [text, expected] of cases) {
        const message = { source: { kind: 'user' }, content: [{ type: 'text', text: '/pstack ' + text }] };
        f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
        full.notice(f.root, [message]);
        assert.deepEqual(allowed, expected, text);
        for (const name of ['read', 'glob', 'todo_write', 'pstack_pill', 'bash', 'ask_user_question',
            'pstack_task_status', 'pstack_task_output', 'pstack_task_create', 'pstack_task_parallel', 'pstack_task_control', 'pstack_task_batch']) {
            assert.equal(!full.denial({ agent: f.root, name }, session), expected.includes(name), text + name);
            if (name.startsWith('pstack_task_'))
                assert.equal(f.definitions.get(name).options.when({ agent: f.root }), expected.includes(name), text + name);
        }
    }
    await assert.rejects(f.definitions.get('pstack_task_control').definition.execute({ action: 'pause', goalId: 'G-1' }, { agent: f.root }), /unavailable during this phase/);
    full.observeIntake(session, { type: 'turn/end' });
    assert.deepEqual(allowed, []);
});
function intakeRequest(f, text) {
    const message = { source: { kind: 'user' }, content: [{ type: 'text', text }] };
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
    return f.tasks.full.notice(f.root, [message]);
}
async function forward(f, args = {}, callId = 'forward') {
    let concluded = false;
    const receipt = await f.definitions.get('pstack_task_create').definition.execute(args, {
        agent: f.root, callId, concludeTurn() { concluded = true; },
    });
    assert.equal(concluded, true);
    return f.started(receipt);
}
async function selectRoute(f, task, action, options = {}) {
    const agent = f.agents.get(task.sessionId);
    let concluded = false;
    await f.definitions.get('pstack_route').definition.execute({ action, ...options }, { agent, concludeTurn() { concluded = true; } });
    assert.equal(concluded, true);
    f.stop(task);
    await f.sync();
    const next = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0], task.goalId);
    assert.equal(next.sessionId, task.sessionId);
    assert.equal(next.id, task.id);
    return next;
}
async function naturalReply(f, task, answer, legacyCall = false) {
    const session = f.agents.get(task.sessionId).session;
    session.append('turn/start', {});
    if (legacyCall) {
        const args = JSON.stringify({ action: 'answer', acceptanceLevel: 'L1', prompt: 'not a delivery' });
        session.append('tool/call', { name: 'pstack_route', arguments: args, callId: 'old' });
        session.append('tool/result', { message: { toolCallId: 'old', isError: true, content: [] } });
    }
    session.append('assistant/message', { message: { content: [{ type: 'reasoning', text: 'private' }, { type: 'text', text: answer }] } });
    f.stop(task);
    await f.sync();
}
// DSH freezes its scoped tool list at turn/start and releases the mask at
// pre-step. Exercise both that first declaration and the execution guard.
function beginLiteTurn(f, task) {
    const agent = f.agents.get(task.sessionId);
    const session = agent.session;
    const masks = new Set();
    const scoped = { restrict({ deny }) { masks.add(deny); return () => masks.delete(deny); } };
    const names = ['read', 'grep', 'glob', 'write', 'edit', 'bash', 'subagent', ...f.definitions.keys()];
    agent.ctx = { get: (name) => name === 'tools' ? scoped : undefined };
    f.services.tools.getAll = (owner) => names
        .filter(name => owner !== agent || ![...masks].some(mask => mask.includes(name)))
        .map(name => ({ name }));
    session.append('turn/start', { turn: 1 });
    f.ctx.hooks.get('session/event')(session, session.events.at(-1));
    const visible = f.services.tools.getAll(agent).map((tool) => tool.name);
    const denied = (name, args = {}) => f.tasks.full.denial({ agent, name, arguments: args }, session);
    return { agent, session, visible, denied };
}
for (const exitCode of [0, 7])
    test('Full Lite edits an existing file and directly runs bash with exit ' + exitCode, async (t) => {
        const { spawnSync } = await import('node:child_process');
        const f = await fullFixture(t);
        const { hooks } = native104(f);
        const request = '修改 note.txt，然后用 bash 检查文件内容并如实汇报退出码。';
        await writeFile(join(f.cwd, 'note.txt'), 'old');
        intakeRequest(f, request);
        const task = await forward(f);
        assert.equal(task.routing, 'native');
        const { agent, session, visible, denied } = beginLiteTurn(f, task);
        assert.deepEqual(visible, ['read', 'grep', 'glob', 'write', 'edit', 'bash']);
        const prompt = required(f.calls.find(([name, req]) => name === 'prompt' && req.sessionId === task.sessionId))[1].content[0].text;
        assert.ok(prompt.includes(request));
        assert.doesNotMatch(prompt, /pstack_|\/pstack|writeScopes/);
        for (const name of ['pstack_route', 'pstack_work', 'pstack_check', 'pstack_resource', 'pstack_clarify']) {
            assert.ok(!f.definitions.get(name).options.when({ agent }), name);
            assert.ok(denied(name), name);
        }
        assert.ok(denied('edit', { file_path: '../outside.txt' }));
        const invoke = async (name, args, execute) => {
            const callId = 'native-' + name;
            const exec = { agent, name, arguments: args, callId };
            session.append('tool/call', { callId, name, arguments: JSON.stringify(args) });
            const decision = await hooks.get('tools/pre-execute')(exec, async () => ({ kind: 'allow' }));
            assert.equal(decision.kind, 'allow', decision.reason);
            const result = await hooks.get('tools/execute')(exec, execute);
            assert.ok(result.value, JSON.stringify(result));
            session.append('tool/result', { message: { source: { callId }, isError: result.isError,
                    content: [{ type: 'text', text: JSON.stringify(result.value) }] } });
            return result.value;
        };
        await invoke('edit', { file_path: 'note.txt', old_string: 'old', new_string: 'new' }, async () => {
            await writeFile(join(f.cwd, 'note.txt'), 'new');
            return { isError: false, value: { edited: true } };
        });
        const command = 'cat note.txt; exit ' + exitCode;
        const result = await invoke('bash', { command }, async () => {
            const child = spawnSync('/bin/bash', ['-c', command], { cwd: f.cwd, timeout: 3000, encoding: 'utf8' });
            assert.ifError(child.error);
            return { isError: child.status !== 0, value: { exitCode: child.status, stdout: child.stdout } };
        });
        assert.deepEqual(result, { exitCode, stdout: 'new' });
        const answer = '文件内容为 new，退出码为 ' + exitCode + '。';
        session.append('assistant/message', { message: { content: [{ type: 'text', text: answer }] } });
        f.stop(task);
        await f.sync();
        const goal = (await f.view()).goals[0];
        assert.equal(goal.status, 'answered');
        assert.equal(goal.acceptanceLevel, 'L0');
        assert.equal(goal.productVerdict, undefined);
        assert.equal(goal.tasks.length, 1);
        const [worker] = goal.tasks;
        assert.equal(worker.status, 'completed');
        assert.equal(worker.verdict, 'ANSWERED');
        assert.equal(worker.report, undefined);
        assert.equal(worker.result, answer);
        const delivery = await f.tasks.output(f.root, { taskId: task.id });
        assert.equal(delivery.text, answer);
        assert.equal(delivery.verified, false);
        const counts = required(f.tasks.full.status('root'));
        assert.equal(counts.answered, 1);
        assert.equal(counts.verified, 0);
        assert.equal(f.calls.filter(([name, req]) => name === 'prompt' && req.sessionId === task.sessionId).length, 1);
        assert.ok(denied('bash', { command }));
    });
test('Full Lite shares chat capacity but reserves the directory before the first shell command', async (t) => {
    const f = await fullFixture(t);
    const { hooks } = native104(f);
    intakeRequest(f, 'Check the workspace');
    const first = await forward(f, {}, 'first');
    intakeRequest(f, 'Check the workspace again');
    const second = await forward(f, {}, 'second');
    assert.equal(second.status, 'running');
    let runs = 0;
    const command = (task) => hooks.get('tools/execute')({
        agent: f.agents.get(task.sessionId), name: 'bash', callId: 'bash-' + task.id, arguments: { command: 'pwd' },
    }, async () => { runs++; return { isError: false }; });
    await command(first);
    await assert.rejects(command(second), /Workspace busy/);
    assert.equal(runs, 1);
    await naturalReply(f, first, 'First workspace checked');
    await command(second);
    assert.equal(runs, 2);
});
test('native worker edits lock only the target, honor Lite priority and release on failure', { timeout: 8000 }, async (t) => {
    const f = await fullFixture(t);
    const skill = foregroundMode(f);
    await skill('pstack');
    intakeRequest(f, 'Edit first file');
    const a = await forward(f, {}, 'first');
    intakeRequest(f, 'Edit second file');
    const b = await forward(f, {}, 'second');
    const order = [];
    const edit = (worker, file, label, run, signal) => f.tasks.withWriteLease(f.agents.get(worker.sessionId).session, f.cwd, { file_path: file }, async () => {
        order.push(label);
        await run?.();
    }, 'edit', signal);
    const entered = deferred(), gate = deferred();
    const first = edit(a, 'one.txt', 'A', async () => { entered.resolve(); await gate.promise; });
    try {
        await entered.promise;
        await edit(b, 'two.txt', 'B disjoint');
        const cancel = new AbortController();
        const waiting = edit(b, 'one.txt', 'cancelled', undefined, cancel.signal);
        cancel.abort();
        await assert.rejects(waiting, /abort/i);
        const next = edit(b, 'one.txt', 'B');
        await skill('pstack-off');
        const lite = f.tasks.withWriteLease(f.root.session, f.cwd, { file_path: 'one.txt' }, async () => {
            order.push('Lite');
            throw Error('editor failed');
        }, 'edit');
        assert.equal(f.tasks.liteWait('root')?.file, 'one.txt');
        assert.deepEqual(order, ['A', 'B disjoint']);
        gate.resolve();
        await assert.rejects(lite, /editor failed/);
        await next;
        assert.deepEqual(order, ['A', 'B disjoint', 'Lite', 'B']);
        assert.equal(f.tasks.liteWait('root'), undefined);
    }
    finally {
        gate.resolve();
        await first;
    }
});
test('a released legacy file lease wakes a Full directory waiter before a younger lease', { timeout: 10000 }, async (t) => {
    const f = await fullFixture(t, { concurrency: 3 });
    const file = 'src/shared.txt';
    const start = (title) => f.started(f.tasks.create(f.root, { title, prompt: title, writeScopes: [file], preemptiveFiles: [file] }));
    const a = await start('A'), b = await start('B');
    const resource = (task, args) => f.definitions.get('pstack_resource').definition.execute(args, { agent: f.agents.get(task.sessionId) });
    const acquire = { action: 'acquire', pools: ['file:' + file], timeoutSeconds: 6 };
    const holder = await resource(a, acquire);
    assert.equal(holder.status, 'acquired');
    const full = await f.start('Full');
    const plan = await f.plan(full, 'src');
    assert.equal(plan.parked, 'resources');
    assert.deepEqual(plan.blockers, [a.id]);
    endBackgroundWorker(f, full);
    await waitForFull(f, g => g.tasks[0].status === 'parked', full.goalId);
    const later = resource(b, acquire);
    await resource(a, { action: 'release', leaseId: holder.leaseId });
    await waitForFull(f, g => g.tasks[0].status === 'running', full.goalId);
    assert.match(required(f.tasks.writeDenial(f.agents.get(b.sessionId).session, f.cwd, { file_path: file })), /file:src/);
    await f.work(full, { action: 'report', verdict: 'BLOCKED', evidence: 'finished using src' });
    endBackgroundWorker(f, full);
    const lease = await later;
    assert.equal(lease.status, 'acquired');
    await resource(b, { action: 'release', leaseId: lease.leaseId });
});
test('a parked directory writer cannot block its own holder from finishing a deferred edit', { timeout: 6000 }, async (t) => {
    const f = await fullFixture(t, { concurrency: 2 });
    const file = 'src/shared.txt';
    const holder = await f.started(f.tasks.create(f.root, {
        title: 'holder', prompt: 'edit', writeScopes: ['src/private.txt', file], preemptiveFiles: [file],
    }));
    const full = await f.start('directory');
    assert.equal((await f.plan(full, 'src')).parked, 'resources');
    endBackgroundWorker(f, full);
    await waitForFull(f, g => g.tasks[0].status === 'parked', full.goalId);
    const run = (args) => f.definitions.get('pstack_resource').definition.execute(args, { agent: f.agents.get(holder.sessionId) });
    const lease = await run({ action: 'acquire', pools: ['file:' + file], timeoutSeconds: 0 });
    assert.equal(lease.status, 'acquired');
    await run({ action: 'release', leaseId: lease.leaseId });
    assert.equal((await f.view()).goals[0].tasks[0].status, 'parked');
});
test('After /pstack-off Lite and Full workers respect each other’s live writes', { timeout: 12000 }, async (t) => {
    const f = await fullFixture(t);
    const skill = foregroundMode(f);
    const { hooks } = native104(f);
    assert.equal(await skill('pstack'), 'full');
    const holder = await f.start('holder'), waiter = await f.start('waiter');
    await f.plan(holder, 'src');
    assert.equal(await skill('pstack-off'), 'lite');
    const call = (name, args) => ({ agent: f.root, name, arguments: args, callId: 'chat-' + name });
    const pre = (exec) => hooks.get('tools/pre-execute')(exec, async () => ({ kind: 'allow' }));
    const run = (exec, perform) => hooks.get('tools/execute')(exec, async () => {
        await perform();
        return { isError: false };
    });
    const blocked = [
        call('write', { file_path: 'src/file.txt', content: 'new' }),
        call('edit', { file_path: 'src/file.txt', old_string: 'old', new_string: 'new' }),
        call('bash', { command: 'echo new > src/file.txt' }),
        call('shell', { command: 'echo new > src/file.txt' }),
        call('apply_patch', { patch: '*** Begin Patch\n*** Add File: src/file.txt\n+new\n*** End Patch' }),
    ];
    assert.equal((await pre(call('read', { file_path: 'src/file.txt' }))).kind, 'allow');
    for (const exec of blocked.slice(0, 2))
        assert.equal((await pre(exec)).kind, 'allow', exec.name);
    for (const exec of blocked.slice(2)) {
        const denial = await pre(exec);
        assert.equal(denial.kind, 'deny', exec.name);
        assert.match(denial.reason, /PSTACK_WORKSPACE_BUSY/);
        // Dispatch must also recheck if the worker acquired its grant after pre-execute.
        const result = await run(exec, async () => assert.fail('conflicting tool ran'));
        assert.equal(result.isError, true, exec.name);
        assert.match(result.error.message, /PSTACK_WORKSPACE_BUSY/);
    }
    const free = call('write', { file_path: 'src-other.txt', content: 'free' });
    assert.equal((await pre(free)).kind, 'allow');
    await run(free, () => writeFile(join(f.cwd, 'src-other.txt'), 'free'));
    assert.equal(await readFile(join(f.cwd, 'src-other.txt'), 'utf8'), 'free');
    await f.work(holder, { action: 'report', verdict: 'BLOCKED', evidence: 'missing prerequisite' });
    endBackgroundWorker(f, holder);
    await waitForFull(f, g => g.tasks[0].status === 'failed', holder.goalId);
    for (const exec of blocked)
        assert.equal((await pre(exec)).kind, 'allow', exec.name);
    // A Full worker must also wait for an already dispatched foreground write.
    const started = deferred(), release = deferred();
    const writing = run(blocked[0], async () => {
        started.resolve();
        await release.promise;
    });
    try {
        await Promise.race([started.promise, writing.then(() => assert.fail('foreground write skipped'))]);
        const result = await f.plan(waiter, 'src/file.txt');
        assert.equal(result.parked, 'resources');
        assert.deepEqual(result.blockers, ['foreground']);
        endBackgroundWorker(f, waiter);
        await waitForFull(f, g => g.tasks[0].status === 'parked', waiter.goalId);
    }
    finally {
        release.resolve();
        await writing;
    }
    await waitForFull(f, g => g.tasks[0].status === 'running', waiter.goalId);
    assert.equal((await pre(blocked[0])).kind, 'allow');
    const cancel = new AbortController();
    const pending = run({ ...blocked[0], signal: cancel.signal }, async () => assert.fail('cancelled write ran'));
    assert.equal(f.tasks.liteWait('root')?.file, 'src/file.txt');
    cancel.abort();
    await assert.rejects(pending, /abort/i);
    assert.equal(f.tasks.liteWait('root'), undefined);
});
test('Lite waits without holding the scheduler and takes the next scope before queued B and C', { timeout: 12000 }, async (t) => {
    const f = await fullFixture(t, { concurrency: 3 });
    const skill = foregroundMode(f);
    const { hooks } = native104(f);
    await skill('pstack');
    const a = await f.start('A'), b = await f.start('B'), c = await f.start('C');
    const file = 'shared.txt';
    await f.plan(a, file);
    for (const task of [b, c]) {
        assert.equal((await f.plan(task, file)).parked, 'resources');
        endBackgroundWorker(f, task);
        await waitForFull(f, g => g.tasks[0].status === 'parked', task.goalId);
    }
    const release = async (task) => {
        await f.work(task, { action: 'report', verdict: 'BLOCKED', evidence: 'done using the file' });
        endBackgroundWorker(f, task);
    };
    await skill('pstack-off');
    const exec = { agent: f.root, name: 'write', arguments: { file_path: file, content: 'lite' }, callId: 'lite' };
    const gate = deferred(), entered = deferred();
    let calls = 0;
    const write = hooks.get('tools/execute')(exec, async () => {
        calls++;
        entered.resolve();
        await gate.promise;
        await writeFile(join(f.cwd, file), 'lite');
        return { isError: false };
    });
    try {
        await waitForFull(f, () => (f.tasks.liteWait('root')?.seconds ?? 0) >= 1);
        assert.equal(calls, 0);
        assert.equal(f.tasks.liteWait('root')?.file, file);
        await release(a);
        await Promise.race([entered.promise, write.then(() => assert.fail('Lite skipped'))]);
        assert.equal(f.tasks.liteWait('root'), undefined);
        assert.deepEqual((await f.view()).goals.slice(1).map((g) => g.tasks[0].status), ['parked', 'parked']);
    }
    finally {
        gate.resolve();
        await write;
    }
    assert.equal(calls, 1);
    assert.equal(await readFile(join(f.cwd, file), 'utf8'), 'lite');
    await waitForFull(f, g => g.tasks[0].status === 'running', b.goalId);
    assert.equal((await f.view()).goals[2].tasks[0].status, 'parked');
    await release(b);
    await waitForFull(f, g => g.tasks[0].status === 'running', c.goalId);
});
test('Lite takes the next file lease, preserves FIFO and never preempts a granted owner', { timeout: 10000 }, async (t) => {
    const f = await fullFixture(t, { concurrency: 3 });
    const skill = foregroundMode(f);
    await skill('pstack');
    const file = 'shared.txt';
    const start = (title) => f.started(f.tasks.create(f.root, { title, prompt: title, writeScopes: [file], preemptiveFiles: [file] }));
    const a = await start('A'), b = await start('B'), c = await start('C');
    const order = [];
    const resource = (task, args) => f.definitions.get('pstack_resource').definition.execute(args, { agent: f.agents.get(task.sessionId) });
    const acquire = async (task, label) => {
        const lease = await resource(task, { action: 'acquire', pools: ['file:' + file], timeoutSeconds: 5 });
        assert.equal(lease.status, 'acquired');
        order.push(label);
        return () => resource(task, { action: 'release', leaseId: lease.leaseId });
    };
    const releaseA = await acquire(a, 'A');
    const bReady = acquire(b, 'B'), cReady = acquire(c, 'C');
    await skill('pstack-off');
    const edit = (label) => f.tasks.withWriteLease(f.root.session, f.cwd, { file_path: file }, async () => {
        order.push(label);
    }, 'edit');
    const first = edit('Lite 1'), second = edit('Lite 2');
    assert.equal(f.tasks.liteWait('root')?.file, file);
    await releaseA();
    const releaseB = await bReady;
    await Promise.all([first, second]);
    assert.deepEqual(order, ['A', 'Lite 1', 'Lite 2', 'B']);
    const third = edit('Lite 3');
    assert.equal(f.tasks.liteWait('root')?.file, file);
    assert.equal(f.tasks.writeDenial(f.agents.get(b.sessionId).session, f.cwd, { file_path: file }), undefined);
    await releaseB();
    const releaseC = await cReady;
    await third;
    assert.deepEqual(order, ['A', 'Lite 1', 'Lite 2', 'B', 'Lite 3', 'C']);
    await releaseC();
});
test('Full Lite respects parent and user read-only restrictions and refuses prohibited escalation', async (t) => {
    for (const source of ['parent', 'user', 'escalation']) {
        const f = await fullFixture(t);
        if (source === 'parent')
            f.root.session.append('sandbox/mode', { mode: 'read-only' });
        intakeRequest(f, source === 'user' ? '全程只读，检查仓库。' : '查看目录，不得申请提权。');
        const task = await forward(f);
        const { visible, denied } = beginLiteTurn(f, task);
        assert.equal(denied('read'), undefined);
        if (source === 'escalation') {
            assert.equal(denied('bash', { command: 'pwd' }), undefined);
            assert.ok(denied('bash', { command: 'pwd', sandbox_permissions: 'require_escalated' }));
        }
        else {
            assert.deepEqual(visible, ['read', 'grep', 'glob']);
            for (const name of ['bash', 'write', 'edit'])
                assert.ok(denied(name, { file_path: 'note.txt' }), name);
        }
    }
});
test('Full forwards verbatim, isolates managed worker decisions and relays a structured answer once', async (t) => {
    const f = await fullFixture(t);
    const tool = f.definitions.get('pstack_task_create').definition;
    assert.deepEqual(Object.keys(tool.parameters.properties), ['followUpOf', 'managed']);
    assert.deepEqual(tool.parameters.required, []);
    await assert.rejects(tool.execute({}, { agent: f.root }), /Missing user request/);
    const text = '计算净值。只返回 JSON。' + 'x'.repeat(900);
    intakeRequest(f, '/pstack ' + text);
    const task = await forward(f, { managed: true, title: 'ignore', prompt: 'different', analysis: 'parallel', taskType: 'development' });
    const agent = f.agents.get(task.sessionId);
    const prompt = f.calls.find(([name]) => name === 'prompt')?.[1].content[0].text;
    assert.ok(prompt.includes(text));
    assert.ok(!prompt.includes('different'));
    const route = f.definitions.get('pstack_route');
    assert.equal(route.options.when({ agent: f.root }), false);
    assert.equal(route.options.when({ agent }), true);
    for (const name of ['pstack_work', 'pstack_check', 'pstack_clarify', 'pstack_resource', 'read', 'bash', 'write', 'subagent']) {
        assert.ok(f.tasks.full.denial({ agent, name }, agent.session));
        assert.ok(!f.definitions.get(name)?.options.when({ agent }));
    }
    assert.ok(!route.definition.parameters.properties.action.enum.includes('answer'));
    assert.equal(route.definition.parameters.properties.prompt, undefined);
    await assert.rejects(route.definition.execute({ action: 'direct' }, { agent: f.root }), /new worker/);
    const answer = JSON.stringify({ net: 190 });
    await naturalReply(f, task, answer);
    await assert.rejects(route.definition.execute({ action: 'direct' }, { agent }), /Inactive/);
    const goal = (await f.view()).goals[0];
    assert.equal(goal.status, 'answered');
    assert.equal(goal.tasks.length, 1);
    assert.equal(goal.answered, true);
    assert.equal(goal.acceptanceLevel, 'L0');
    assert.equal(goal.tasks[0].verdict, 'ANSWERED');
    assert.equal(goal.tasks[0].taskType, undefined);
    assert.equal(goal.tasks[0].result, answer);
    assert.equal(goal.tasks[0].report, undefined);
    assert.equal(goal.approvals.length, 0);
    await f.sync();
    const sends = f.calls.filter(([name, req]) => name === 'prompt' && req.sessionId === 'root');
    assert.equal(sends.length, 1);
    assert.match(sends[0][1].content[0].text, /verbatim/);
    assert.equal((await f.tasks.output(f.root, { taskId: task.id })).text, answer);
});
test('Full keeps a topic on one worker across turns, with separate outputs and fresh permissions', async (t) => {
    const f = await fullFixture(t);
    const ask = async (request, answer, followUpOf) => {
        f.states.get('root').running = false;
        intakeRequest(f, request);
        const task = await forward(f, { followUpOf }, request);
        const agent = f.agents.get(task.sessionId);
        assert.equal(task.status, 'running');
        for (const name of ['pstack_route', 'pstack_check', 'pstack_work'])
            assert.ok(f.tasks.full.denial({ agent, name }, agent.session));
        await naturalReply(f, task, answer);
        return task;
    };
    const first = await ask('给画展起名', '远山');
    const second = await ask('用这个标题写副标题', '山色空蒙', 'last');
    const third = await ask('把两行合起来', '远山 · 山色空蒙', first.goalId);
    assert.deepEqual([second.sessionId, third.sessionId], [first.sessionId, first.sessionId]);
    const other = await ask('计算一加一', '二');
    assert.notEqual(other.sessionId, first.sessionId);
    const back = await ask('回到画展，再换个名字', '近水', first.goalId);
    assert.equal(back.sessionId, first.sessionId);
    assert.equal(f.calls.filter(([name]) => name === 'create').length, 2);
    const tasks = [first, second, third, other, back];
    assert.equal(new Set(tasks.map(task => task.id)).size, 5);
    assert.equal(new Set(tasks.map(task => task.goalId)).size, 5);
    assert.deepEqual(await Promise.all(tasks.map(async (task) => (await f.tasks.output(f.root, { taskId: task.id })).text)), ['远山', '山色空蒙', '远山 · 山色空蒙', '二', '近水']);
    const independent = f.calls.find(([name, req]) => name === 'prompt' && req.sessionId === other.sessionId);
    assert.doesNotMatch(independent?.[1].content[0].text, /画展|远山|continuation/);
});
test('Full follows the last acceptance stage while keeping verification and usage on the original goal', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, 'Implement the export');
    const author = await selectRoute(f, await forward(f, { managed: true }), 'direct', { acceptanceLevel: 'L2' });
    await f.plan(author, 'src');
    await f.finish(author);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(review.role, 'acceptance');
    assert.equal(review.sessionId, author.sessionId);
    const child = f.agents.get(review.sessionId).session;
    const usage = (turn, inputTokens) => child.append('assistant/message', {
        turn, step: 1, usage: { inputTokens, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
    usage(1, 20);
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'verified', coverage: ['verified'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    f.states.get('root').running = false;
    intakeRequest(f, 'Explain the export');
    const next = await forward(f, { followUpOf: author.goalId }, 'explain');
    assert.equal(next.sessionId, author.sessionId);
    assert.equal(f.tasks.assignment(child).taskId, next.id);
    usage(2, 10);
    await naturalReply(f, next, 'The exporter writes CSV.');
    const { goals } = await f.view();
    assert.equal(goals[0].tasks.at(-1).tokens, 23);
    assert.equal(goals[1].tasks[0].tokens, 13);
    assert.equal(goals[1].tasks[0].checks, undefined);
    assert.equal(goals[1].acceptanceLevel, 'L0');
    assert.equal(goals[0].acceptanceLevel, 'L2');
});
test('Full drops a follow-up preference if the worker changes workspace during resolution', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, 'Name the project');
    const first = await forward(f);
    await naturalReply(f, first, 'River');
    f.states.get('root').running = false;
    const child = f.agents.get(first.sessionId).session;
    const state = f.services.sessionController.state;
    f.services.sessionController.state = (request) => {
        if (request.sessionId === first.sessionId)
            child.header.cwd = join(f.cwd, 'other');
        return state(request);
    };
    intakeRequest(f, 'Write a tagline');
    const next = await forward(f, { followUpOf: 'last' }, 'tagline');
    assert.equal(next.status, 'running');
    assert.notEqual(next.sessionId, first.sessionId);
    assert.equal(f.tasks.assignment(child).taskId, first.id);
    const prompt = f.calls.findLast(([name, req]) => name === 'prompt' && req.sessionId === next.sessionId);
    assert.doesNotMatch(prompt?.[1].content[0].text, /continuation/);
});
test('Full does not reclaim a worker from a newer goal when revising an earlier answer', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '为展览取名');
    const first = await forward(f);
    await naturalReply(f, first, '远山');
    f.states.get('root').running = false;
    intakeRequest(f, '围绕展名写一首诗');
    const active = await forward(f, { followUpOf: first.goalId }, 'poem');
    assert.equal(first.sessionId, active.sessionId);
    await f.control(first.goalId, { action: 'revise', taskIds: [first.id], prompt: '给展览取一个三字名字' }, 'user');
    const replacement = await f.started((await f.view()).goals.find((g) => g.id === first.goalId).tasks.at(-1));
    assert.equal(replacement.status, 'running');
    assert.notEqual(replacement.sessionId, active.sessionId);
    assert.equal(f.tasks.assignment(f.agents.get(active.sessionId).session).taskId, active.id);
    assert.equal(f.states.get(active.sessionId).running, true);
});
test('Full only hands the idle session to one concurrent follow-up', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '给城市取名');
    const first = await forward(f);
    await naturalReply(f, first, '云城');
    f.states.get('root').running = false;
    intakeRequest(f, '为它写一句标语');
    const follow = (id) => forward(f, { followUpOf: first.goalId }, id);
    const pair = await Promise.all([follow('left'), follow('right')]);
    assert.ok(pair.every(t => t.status === 'running'));
    assert.equal(pair.filter(t => t.sessionId === first.sessionId).length, 1);
    assert.notEqual(pair[0].sessionId, pair[1].sessionId);
});
test('Full keeps busy sessions untouched and limits fallback to two related public replies', async (t) => {
    const f = await fullFixture(t);
    const root = f.root.session;
    let worker = '';
    for (let i = 1; i <= 4; i++) {
        const request = '继续讨论第' + i + '项';
        if (i === 4)
            f.states.get(worker).running = true;
        intakeRequest(f, request);
        const task = await forward(f, { followUpOf: 'last' }, 'forward-' + i);
        if (i === 1)
            worker = task.sessionId;
        assert.equal(task.sessionId === worker, i !== 4);
        const prompt = f.calls.findLast(([name, req]) => name === 'prompt' && req.sessionId === task.sessionId)?.[1].content[0].text;
        assert.ok(prompt.includes(request));
        assert.doesNotMatch(prompt, /private|secret/);
        for (let j = 1; j < i; j++) {
            assert.equal(prompt.includes('公开答复' + j), i === 4 && i - j <= 2);
            assert.equal(prompt.includes('继续讨论第' + j + '项'), i === 4 && i - j <= 2);
        }
        await naturalReply(f, task, 'worker private');
        await f.sync();
        const rpcId = f.calls.filter(([name, req]) => name === 'prompt' && req.sessionId === 'root').at(-1)?.[1].requestId;
        assert.ok(rpcId?.includes('/' + task.goalId + '/'));
        f.states.get('root').running = false;
        root.append('user/message', { source: { kind: 'user', rpcId }, content: [{ type: 'text', text: 'private' }] });
        root.append('assistant/message', { message: { content: [{ type: 'reasoning', text: 'secret' }, { type: 'text', text: '公开答复' + i }] } });
        root.append('turn/end', { reason: { kind: 'completed' } });
        root.append('user/message', { source: { kind: 'user', rpcId: 'unrelated' } });
        root.append('assistant/message', { message: { content: [{ type: 'text', text: 'private' }] } });
        root.append('turn/end', { reason: { kind: 'completed' } });
    }
});
test('Full clears a terminal receipt before running an amended revision', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '给画展取名');
    const first = await forward(f);
    await naturalReply(f, first, '远山');
    await f.sync();
    const goal = async () => JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8')).goals[0];
    assert.match((await goal()).notified, /G-1\/1\/answered/);
    f.states.get('root').running = false;
    await f.control(first.goalId, { action: 'amend', prompt: '改成两套方案' }, 'user');
    const revised = await goal();
    assert.equal(revised.revision, 2);
    assert.equal(revised.notified, undefined);
    assert.equal(revised.notifyParent, true);
    assert.equal(revised.acceptanceLevel, undefined);
});
test('Full supplies actionable recovery once and respects the configured tool failure limit', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '翻译 hello');
    const task = await forward(f, { managed: true });
    const agent = f.agents.get(task.sessionId);
    const step = f.ctx.hooks.get('agent/pre-step');
    const enter = async () => ({ kind: 'enter', messages: [] });
    const reject = (callId) => {
        agent.session.append('tool/call', { callId, name: 'pstack_route' });
        agent.session.append('tool/result', { message: { toolCallId: callId, isError: true, content: [{ type: 'text', text: 'untrusted content' }] } });
    };
    agent.session.append('turn/start', {});
    reject('1');
    const notice = await step({ agent, turn: 1, step: 2 }, enter);
    assert.match(notice.messages.at(-1).content[0].text, /reply directly/);
    assert.doesNotMatch(JSON.stringify(notice), /untrusted content/);
    agent.session.append('assistant/message', { message: { content: [] } });
    assert.equal((await step({ agent, turn: 1, step: 3 }, enter)).messages.length, 0);
    reject('2');
    assert.equal(f.settings.stageLimits.failures, 0);
    assert.equal((await step({ agent, turn: 1, step: 4 }, enter)).kind, 'enter');
    Object.assign(f.settings.stageLimits, { failures: 2 });
    assert.equal((await step({ agent, turn: 1, step: 5 }, enter)).kind, 'reject');
    f.stop(task);
    await f.sync();
    assert.equal((await f.view()).goals[0].tasks[0].verdict, 'BLOCKED');
});
test('Full distinguishes text transformations from actions and rejects ungrounded completion claims', async (t) => {
    for (const [prompt, reply] of [['把“尽快给我”改成礼貌的请求。', '方便时请发给我。'],
        ['Translate "Do not edit this file" into Chinese.', '请勿编辑此文件。'], ['只回复完成', '完成']]) {
        const f = await fullFixture(t);
        intakeRequest(f, prompt);
        await naturalReply(f, await forward(f), reply);
        assert.equal((await f.view()).goals[0].acceptanceLevel, 'L0');
    }
    for (const prompt of ['打开指定首页，查找营业时间。', '查看仓库里的商品', '帮我做一下']) {
        const f = await fullFixture(t);
        intakeRequest(f, prompt);
        await naturalReply(f, await forward(f), '完成');
        await waitForFull(f, g => g.tasks[0].status === 'running');
        assert.equal((await f.view()).goals[0].answered, false);
    }
});
test('Full 1017 regression: rejected legacy answer + L1 uses the subsequent public JSON only', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '汇总订单并只输出一行合法 JSON');
    const task = await forward(f, { managed: true });
    const result = JSON.stringify({ paid_count: 3, gross_fen: 25780, refund_fen: 10800, net_fen: 14980, positive_ids: ['A01', 'A04'] });
    await naturalReply(f, task, result, true);
    const goal = (await f.view()).goals[0];
    assert.equal(goal.acceptanceLevel, 'L0');
    assert.equal(goal.tasks[0].result, result);
    assert.equal(f.calls.filter(([name]) => name === 'create').length, 1);
});
test('Read-only web acceptance asks for runtime evidence without suggesting unrelated suites', async () => {
    const { workerProtocol } = await import('../lib/workspace-brief.mjs');
    const review = { role: 'acceptance', acceptanceLevel: 'L2', reportsOnly: true, prompt: 'http://localhost:8080/' };
    const web = workerProtocol(review, {});
    assert.match(web, /runtime curl only/);
    assert.doesNotMatch(web, /"suite":"node"/);
    assert.doesNotMatch(workerProtocol({ ...review, mandatorySuites: ['integration'] }, {}), /runtime curl only/);
    assert.match(workerProtocol({ ...review, reportsOnly: false }, {}), /NO script/);
});
test('A read-only checker describes the artifact while explicit restrictions still bind', async () => {
    const { workerPolicy } = await import('../lib/workspace-policy.mjs');
    const build = '开发只读检查器并提交本地测试';
    const goal = (original, constraints) => ({ original, constraints });
    assert.equal(workerPolicy(goal(build, ['Read-only directory checker']), {}).readOnly, false);
    assert.equal(workerPolicy(goal('只读检查项目依赖', []), {}).readOnly, true);
    assert.equal(workerPolicy(goal(build, ['Read-only']), {}).readOnly, true);
    assert.equal(workerPolicy(goal(build, []), { parentReadOnly: true }).readOnly, true);
    assert.equal(workerPolicy(goal('全程只读。设计如何' + build, []), {}).readOnly, true);
});
test('Before registration, only a completed read can permit a truncated development continuation', async () => {
    const { beforeFirstEdit } = await import('../lib/stage-limits.mjs');
    const call = (name) => ({ type: 'tool/call', data: { name, callId: 'one' } });
    const result = { type: 'tool/result', data: { message: { toolCallId: 'one' } } };
    assert.equal(beforeFirstEdit([call('read'), result], () => false), true);
    assert.equal(beforeFirstEdit([call('read')], () => false), false);
    assert.equal(beforeFirstEdit([call('write'), result], () => false), false);
    assert.equal(beforeFirstEdit([call('bash'), result], () => false), false);
});
test('Truncated development resumes once in the same worker only before the first edit', async (t) => {
    for (const wrote of [false, true]) {
        const f = await fullFixture(t);
        const task = await f.start('update the local module');
        await f.plan(task, 'src');
        const session = f.agents.get(task.sessionId).session;
        session.append('turn/start', {});
        session.append('tool/call', { callId: 'request', name: 'pstack_work',
            arguments: JSON.stringify({ action: 'capabilities', capability: 'filesystem.write' }) });
        session.append('tool/result', { message: { toolCallId: 'request', content: [] } });
        if (wrote) {
            session.append('tool/call', { callId: 'write', name: 'edit' });
            session.append('tool/result', { message: { toolCallId: 'write', content: [] } });
        }
        const truncate = async () => {
            session.append('assistant/message', { message: { content: [] } });
            session.append('turn/end', { reason: { kind: 'max-tokens' } });
            f.states.get(task.sessionId).running = false;
            await f.sync();
        };
        await truncate();
        if (!wrote) {
            const next = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
            assert.equal(next.sessionId, task.sessionId);
            assert.match(f.calls.filter(([name]) => name === 'prompt').at(-1)?.[1].content[0].text, /truncated before the first edit/);
            session.append('turn/start', {});
            await truncate();
        }
        assert.equal((await f.view()).goals[0].tasks[0].status, 'failed');
    }
});
test('Full retries a truncated chat response without using its partial text as evidence', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '简述潮汐');
    const task = await forward(f);
    const session = f.agents.get(task.sessionId).session;
    session.append('turn/start', {});
    session.append('assistant/message', { message: { content: [{ type: 'text', text: 'partial' }] } });
    session.append('turn/end', { reason: { kind: 'max-tokens' } });
    f.states.get(task.sessionId).running = false;
    await f.sync();
    const next = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(next.sessionId, task.sessionId);
    assert.match(f.calls.filter(([name]) => name === 'prompt').at(-1)?.[1].content[0].text, /truncated/);
    await naturalReply(f, next, '潮汐是海水的周期性涨落。');
    assert.equal((await f.view()).goals[0].tasks[0].result, '潮汐是海水的周期性涨落。');
});
test('Follow-up clarification instructions request one decision without starting discovery', async () => {
    const { asksOneQuestion } = await import('../lib/workspace-answer.mjs');
    for (const prompt of ['接着只确认归还时要记录什么', '请再问一项约束', '请问清署名方式', '先只确认谁来接收', '再问一次，确认提醒时间'])
        assert.ok(asksOneQuestion(prompt), prompt);
    for (const prompt of ['请翻译“先问一个问题”', '给出两个问题', '先确认环境版本再修改代码'])
        assert.ok(!asksOneQuestion(prompt), prompt);
});
test('Full enforces a requested single question before accepting a chat reply', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '先问一个问题，确认展览地点。');
    const task = await forward(f);
    await naturalReply(f, task, '在哪里？何时开始？');
    const next = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(next.sessionId, task.sessionId);
    await naturalReply(f, next, '在哪里展出？');
    assert.equal((await f.view()).goals[0].tasks[0].result, '在哪里展出？');
});
test('A single discovery question stays in chat and collects just one decision', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '想做一个可搜索的电子目录。先确认一个关于用户需求的问题。');
    const task = await forward(f, { managed: true });
    await assert.rejects(selectRoute(f, task, 'discussion'), /one question/);
    await naturalReply(f, task, '资料需要保存多久，过期后如何处理？');
    const next = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(next.sessionId, task.sessionId);
    await naturalReply(f, next, '主要用户是谁？');
    assert.equal((await f.view()).goals[0].tasks[0].result, '主要用户是谁？');
});
test('Full corrects invalid JSON in the same worker and ignores prior text', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '只返回 JSON');
    const task = await forward(f);
    await naturalReply(f, task, 'Here is your answer: {}');
    const next = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(next.sessionId, task.sessionId);
    assert.match(f.calls.filter(([name]) => name === 'prompt').at(-1)?.[1].content[0].text, /valid JSON only/);
    await naturalReply(f, next, '{"ok":true}');
    assert.equal((await f.view()).goals[0].tasks[0].result, '{"ok":true}');
});
test('Full cannot certify engineering, verification or tool use with a chat claim, even after retries', async (t) => {
    for (const request of ['修改 src/main.ts 并运行测试', '请使用 L2 标准验收', '查看项目文件', 'Run tests', '使用 L1 验收']) {
        const f = await fullFixture(t);
        intakeRequest(f, request);
        let task = await forward(f, { managed: true });
        for (let attempt = 0; attempt < 3; ++attempt) {
            await naturalReply(f, task, '完成');
            if (attempt < 2)
                task = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
        }
        const goal = (await f.view()).goals[0];
        assert.equal(goal.status, 'failed');
        assert.equal(goal.answered, false);
        assert.match(goal.tasks[0].error, /Evidence required/);
        assert.equal(f.calls.filter(([name, q]) => name === 'prompt' && q.sessionId !== 'root').length, 3);
    }
});
test('Full Lite never delivers a stale, aborted or unfinished tool turn as a natural answer', async (t) => {
    for (const kind of ['aborted', 'tool', 'stale']) {
        const f = await fullFixture(t);
        intakeRequest(f, '你好');
        const task = await forward(f);
        const session = f.agents.get(task.sessionId).session;
        session.append('turn/start', {});
        if (kind === 'tool')
            session.append('tool/call', { callId: 'write', name: 'write' });
        session.append('assistant/message', { message: { content: [{ type: 'text', text: 'hello' }] } });
        session.append('turn/end', { reason: { kind: kind === 'aborted' ? 'aborted' : 'completed' } });
        if (kind === 'stale')
            session.append('turn/start', {});
        f.states.get(task.sessionId).running = false;
        await f.sync();
        assert.equal((await f.view()).goals[0].status, 'failed');
    }
});
test('Full explore grants only reads before choosing implementation, without reusing exploration privileges', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '先看仓库再修复问题');
    const task = await forward(f, { managed: true });
    const agent = f.agents.get(task.sessionId);
    const route = f.definitions.get('pstack_route').definition;
    agent.session.append('turn/start', {});
    f.services.tools.getAll = () => ['glob', 'read', 'write', 'bash', 'todo_write'].map(name => ({ name }));
    const grant = await route.execute({ action: 'explore' }, { agent });
    assert.deepEqual(grant.tools, ['glob', 'read']);
    assert.equal(f.tasks.full.denial({ agent, name: 'read' }, agent.session), undefined);
    assert.ok(f.tasks.full.denial({ agent, name: 'write' }, agent.session));
    const worker = await selectRoute(f, task, 'direct');
    await f.plan(worker, 'src');
    assert.equal((await f.view()).goals[0].taskOnly, true);
    assert.equal((await f.view()).goals[0].acceptanceLevel, undefined);
});
test('Full retries missing worker decisions without falling back to engineering', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '翻译 hello');
    const first = await forward(f, { managed: true });
    f.stop(first);
    await f.sync();
    const failed = (await f.view()).goals[0];
    assert.equal(failed.status, 'failed');
    assert.match(failed.tasks[0].error, /Missing worker/);
    await f.control(failed.id, { action: 'retry', taskId: first.id });
    const retry = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(retry.routing, 'pending');
    assert.equal(retry.sessionId, first.sessionId);
    assert.notEqual(retry.id, first.id);
    assert.equal(f.definitions.get('pstack_work').options.when({ agent: f.agents.get(retry.sessionId) }), false);
    await naturalReply(f, retry, '你好');
    assert.equal((await f.view()).goals[0].answered, true);
});
test('Full worker can select static review and deliver evidence without an executable shell', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '请只读审查订单汇总，不运行代码');
    const task = await selectRoute(f, await forward(f, { managed: true }), 'research', { criteria: ['列出文件'] });
    const agent = f.agents.get(task.sessionId);
    assert.equal(f.definitions.get('pstack_route').options.when({ agent }), false);
    assert.equal(f.definitions.get('pstack_work').options.when({ agent }), true);
    await assert.rejects(f.plan(task, 'src'), /Read-only/);
    f.services.tools.getAll = () => [{ name: 'glob' }, { name: 'read' }];
    await f.work(task, { action: 'capabilities', capability: 'filesystem.read' });
    await f.definitions.get('pstack_check').definition.execute({ suite: 'inventory' }, { agent });
    await f.work(task, { action: 'report', verdict: 'PASS', evidence: '已核对', coverage: ['已列出文件'] });
    f.stop(task);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.acceptanceLevel, 'L1');
    assert.equal(goal.status, 'verified');
});
test('Full preserves explicitly requested acceptance levels without a managed flag', async (t) => {
    for (const level of ['L1', 'L2', 'L3']) {
        const f = await fullFixture(t);
        intakeRequest(f, '检查仓库，使用 ' + level + ' 验收。');
        const task = await forward(f);
        assert.equal(task.routing, 'pending');
        const agent = f.agents.get(task.sessionId);
        assert.equal(f.definitions.get('pstack_route').options.when({ agent }), true);
        assert.ok(f.tasks.full.denial({ agent, name: 'bash', arguments: { command: 'pwd' } }, agent.session));
    }
});
test('Explicit permissions keep managed shell approval in Full', async (t) => {
    for (const policy of ['strict', 'ask']) {
        const f = await fullFixture(t);
        f.settings.workerPermissions = policy;
        intakeRequest(f, 'Run project tests');
        const task = await forward(f);
        assert.equal(task.routing, 'pending');
        const agent = f.agents.get(task.sessionId);
        assert.ok(f.tasks.full.denial({ agent, name: 'bash', arguments: { command: 'pwd' } }, agent.session));
    }
});
test('Full worker selects engineering scope and acceptance without parent classification', async (t) => {
    for (const action of ['direct', 'single', 'parallel']) {
        const f = await fullFixture(t);
        intakeRequest(f, '跨模块改造，使用 L3 严格验收');
        const pending = await forward(f);
        const route = f.definitions.get('pstack_route').definition;
        await assert.rejects(route.execute({ action: 'answer', prompt: 'skip' }, { agent: f.agents.get(pending.sessionId) }), /evidence workflow/);
        const task = await selectRoute(f, pending, action, { acceptanceLevel: 'L1' });
        assert.equal(task.role, action === 'direct' ? 'worker' : 'analyst');
        assert.equal((await f.view()).goals[0].acceptanceLevel, 'L3');
        assert.equal(f.calls.filter(([name]) => name === 'create').length, 1);
        const agent = f.agents.get(task.sessionId);
        await assert.rejects(f.definitions.get('pstack_route').definition.execute({ action: 'answer', prompt: 'skip' }, { agent }), /new worker/);
        if (action === 'direct')
            await f.plan(task, 'src');
        else
            await assert.rejects(f.plan(task, 'src'), /Read-only/);
    }
});
function analystTools(f, analyst) {
    const agent = f.agents.get(analyst.sessionId);
    const clarify = (args) => f.definitions.get('pstack_clarify').definition.execute(args, { agent });
    const listed = (name) => f.definitions.get(name).options.when({ agent });
    const reply = async (args, choices) => {
        const asked = deferred();
        f.services.userQuestions = { ask(request) {
                asked.resolve(request);
                return { answers: request.questions.map((q) => ({ id: q.id, selected: [choices[q.id]] })) };
            } };
        await clarify(args);
        f.stop(analyst);
        await f.sync();
        const card = await asked.promise;
        assert.equal(card.agent, f.root);
        const resumed = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
        assert.equal(resumed.sessionId, analyst.sessionId);
        return card.questions;
    };
    return { agent, clarify, reply, listed };
}
const choice = (id, ...options) => ({ id, question: id, options: options.map(label => ({ label, description: label + ' 说明' })) });
const confirmScope = { action: 'confirm', prompt: '创建契约、邀请搭子、打卡和结算', criteria: ['完成打卡'] };
test('Full requirements sends native questions to the parent, then switches the same analyst to read-only technical work', async (t) => {
    const f = await fullFixture(t);
    assert.match(required(intakeRequest(f, '/pstack 我想做一个APP')), /analyst/);
    const analyst = await selectRoute(f, await forward(f, { managed: true, analysis: 'direct', tasks: analysisRows }), 'product');
    assert.equal(analyst.role, 'analyst');
    const { agent, listed, clarify, reply } = analystTools(f, analyst);
    assert.equal(listed('pstack_clarify'), true);
    assert.equal(listed('pstack_work'), false);
    assert.equal(listed('pstack_check'), false);
    assert.ok(f.tasks.full.denial({ agent, name: 'read' }, agent.session));
    await assert.rejects(f.work(analyst, { action: 'report', verdict: 'PASS', evidence: 'skip' }), /Requirements only/);
    await assert.rejects(clarify(confirmScope), /purpose/);
    const questions = [choice('purpose', '还没想好，先帮我选题', '记账'), choice('platform', 'iOS 和 Android 双端', 'iOS'), choice('scope', '先出可点击原型', '计划单')];
    const card = await reply({ action: 'ask', questions }, { purpose: '还没想好，先帮我选题', platform: 'iOS 和 Android 双端', scope: '先出可点击原型' });
    assert.equal(card.length, 3);
    assert.equal(card[0].options[0].description, '还没想好，先帮我选题 说明');
    await assert.rejects(clarify(confirmScope), /unavailable/);
    await assert.rejects(clarify({ action: 'ask', questions: [choice('product_direction', 'A', 'B')] }), /four/);
    const options = [choice('product_direction', '同桌 7 天', '借个', '票袋', '药箱')];
    await reply({ action: 'ask', questions: options }, { product_direction: '同桌 7 天' });
    assert.equal((await f.view()).goals[0].tasks.length, 1);
    await reply(confirmScope, { implementation: '确认制作可点击原型' });
    assert.equal(listed('pstack_clarify'), false);
    assert.equal(listed('pstack_work'), true);
    await assert.rejects(clarify(confirmScope), /Inactive/);
    const previous = f.services.tools.getAll;
    f.services.tools.getAll = () => [{ name: 'glob' }, { name: 'read' }];
    await f.work(analyst, { action: 'capabilities', capability: 'filesystem.read' });
    await f.definitions.get('pstack_check').definition.execute({ suite: 'inventory' }, { agent });
    f.services.tools.getAll = previous;
    await f.work(analyst, { action: 'report', verdict: 'PASS', evidence: 'brief', plan: JSON.stringify([
            { id: 'ui', title: '制作原型', prompt: '实现原型', criteria: ['验证增长实验'] }
        ]) });
    f.stop(analyst);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.tasks.length, 2);
    assert.equal(goal.deliverable, 'clickable-prototype');
    assert.match(goal.objective, /同桌 7 天.*iOS 和 Android 双端/);
    assert.match(goal.criteria.join(''), /主要页面.*可点击.*核心流程/);
    assert.ok(goal.criteria.includes('完成打卡'));
    assert.doesNotMatch(goal.criteria.join(''), /增长实验/);
    const task = await f.started(goal.tasks[1]);
    await f.plan(task, 'src');
    await f.finish(task);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(review.role, 'acceptance');
    const context = await f.tasks.reviewContext(f.agents.get(review.sessionId).session, [], review.id);
    assert.deepEqual(context?.prototypeCriteria, goal.criteria);
    const { assignmentEvidence, withAssignmentEvidence } = await import('../lib/review-evidence.mjs');
    const evidence = withAssignmentEvidence(assignmentEvidence(required(context), [], 'current'), '', {});
    assert.match(evidence, /Product experiments.*outside this scope/);
    assert.match(evidence, /同桌 7 天.*iOS 和 Android 双端/);
    intakeRequest(f, '给 G-1 增加好友邀请');
    const amend = () => f.control(goal.id, { action: 'amend', prompt: '修改原型' });
    f.services.userQuestions = { ask: ({ questions }) => {
            assert.match(questions[0].detail, /好友邀请/);
            return { answers: [{ id: questions[0].id, selected: ['取消'] }] };
        } };
    await assert.rejects(amend(), /not confirmed/);
    assert.equal((await f.view()).goals[0].revision, 1);
    f.services.userQuestions = { ask: ({ questions }) => ({ answers: [{ id: questions[0].id, selected: ['确认更新'] }] }) };
    await amend();
    const amended = (await f.view()).goals[0];
    assert.equal(amended.revision, 2);
    assert.equal(amended.advisory, true);
    assert.doesNotMatch(amended.constraints.join(''), /用户确认的需求范围/);
    const resumed = await f.started(amended.tasks.at(-1));
    assert.equal(resumed.sessionId, analyst.sessionId);
    assert.equal(analystTools(f, resumed).listed('pstack_work'), false);
    assert.match(f.calls.filter(([kind]) => kind === 'prompt').at(-1)?.[1].content[0].text, /好友邀请/);
});
test('Full requirements resume the same analyst after DSH strips recommendation badges from a four-question follow-up', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '/pstack 我想做一个APP');
    const analyst = await selectRoute(f, await forward(f, { managed: true }), 'product');
    const { reply, listed } = analystTools(f, analyst);
    await reply({ action: 'ask', questions: [
            choice('purpose', '生活管理', '学习'), choice('platform', '双端', '网页'), choice('scope', '可点击原型', '计划单'),
        ] }, { purpose: '生活管理', platform: '双端', scope: '可点击原型' });
    const answers = { feature_focus: '待办事项 / 日程清单', audience: '先自己用', prototype_size: '主流程', prototype_form: 'Flutter（假数据）' };
    await reply({ action: 'ask', questions: [
            choice('feature_focus', '待办事项 / 日程清单（推荐）', '笔记'),
            choice('audience', '先自己用 (Recommended)', '公开'),
            choice('prototype_size', '主流程(推荐)', '全量'),
            choice('prototype_form', 'Flutter（假数据）（推荐）', 'HTML'),
        ] }, answers);
    const goal = (await f.view()).goals[0];
    assert.equal(goal.tasks.length, 1);
    assert.deepEqual(goal.approvals.map((a) => a.status), ['answered', 'answered']);
    assert.deepEqual(JSON.parse(goal.approvals[1].answer), answers);
    assert.equal(listed('pstack_clarify'), true);
    assert.equal(listed('pstack_work'), false);
    const last = f.calls.filter(([kind]) => kind === 'prompt').at(-1)?.[1];
    assert.ok(last);
    assert.equal(last.sessionId, analyst.sessionId);
    assert.match(last.content[0].text, /生活管理.*Flutter（假数据）/);
});
test('Full requirements only accept unambiguous DSH labels and require exact confirmation', async () => {
    const { interviewAnswer } = await import('../lib/requirements.mjs');
    const submit = (labels, answer, confirmation = false) => interviewAnswer([choice('scope', ...labels)], { answers: [{ id: 'scope', selected: [answer] }] }, confirmation);
    assert.ok(submit(['A（推荐）', 'B'], 'A（推荐）'));
    assert.ok(submit(['A', 'A（推荐）'], 'A'));
    assert.ok(submit(['A', 'A（推荐）'], 'A（推荐）'));
    assert.equal(submit(['A（推荐）', 'A (Recommended)'], 'A'), undefined);
    assert.equal(submit(['A（推荐）', 'B'], 'A（其他）'), undefined);
    assert.equal(submit(['A（推荐）附注', 'B'], 'A'), undefined);
    assert.equal(submit(['确认开始实施（推荐）', '继续讨论'], '确认开始实施', true), undefined);
});
test('Full requirements reload only the pending round and keep previous answers', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '梳理需求范围');
    const analyst = await selectRoute(f, await forward(f, { managed: true }), 'discussion');
    const { reply, clarify } = analystTools(f, analyst);
    await reply({ action: 'ask', questions: [choice('platform', '双端', '网页')] }, { platform: '双端' });
    f.services.userQuestions = { ask: () => ({ answers: [] }) };
    await clarify({ action: 'ask', questions: [choice('audience', '自用（推荐）', '公开')] });
    f.stop(analyst);
    await f.sync();
    await waitForFull(f, g => g.approvals[1].dismissed);
    await f.unload();
    const asked = [];
    f.services.userQuestions = { ask: ({ questions }) => {
            asked.push(...questions.map((q) => q.id));
            return { answers: [{ id: 'audience', selected: ['自用'] }] };
        } };
    const restored = f.make();
    const view = () => restored.full.center('root');
    const group = await waitForFull({ ...f, view }, g => g.tasks[0].status === 'running' ? g : undefined);
    assert.deepEqual(asked, ['audience']);
    assert.equal(group.tasks[0].sessionId, analyst.sessionId);
    assert.equal(group.approvals[1].status, 'answered');
    assert.match(f.calls.filter(([kind]) => kind === 'prompt').at(-1)?.[1].content[0].text, /双端.*自用/);
});
test('Full plan remains advisory and an amendment reuses the analyst without prior authorization', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '请给我一份开发计划');
    const task = await selectRoute(f, await forward(f, { managed: true, analysis: 'direct' }), 'plan');
    const { clarify } = analystTools(f, task);
    await assert.rejects(clarify(confirmScope), /unavailable/);
    await clarify({ action: 'deliver', prompt: '计划：先做离线记账' });
    f.stop(task);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.status, 'verified');
    assert.equal(goal.tasks.length, 1);
    assert.equal(goal.tasks[0].result, '计划：先做离线记账');
    intakeRequest(f, 'G-1 增加家庭共享');
    await f.control(goal.id, { action: 'amend', prompt: '增加家庭共享' });
    const updated = (await f.view()).goals[0];
    assert.equal(updated.revision, 2);
    const resumed = await f.started(updated.tasks[1]);
    assert.equal(resumed.sessionId, task.sessionId);
    assert.equal(resumed.role, 'analyst');
    assert.equal(analystTools(f, resumed).listed('pstack_clarify'), true);
    assert.match(f.calls.filter(([kind]) => kind === 'prompt').at(-1)?.[1].content[0].text, /家庭共享/);
});
test('Full requirements never accept a delegated, incomplete or stale implementation decision', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '梳理需求范围');
    const task = await selectRoute(f, await forward(f, { managed: true }), 'discussion');
    const { clarify } = analystTools(f, task);
    f.services.userQuestions = { ask: () => ({ answers: [{ id: 'implementation', selected: [], custom: '确认开始实施' }] }) };
    await clarify(confirmScope);
    f.stop(task);
    await f.sync();
    const card = await waitForFull(f, g => g.approvals[0].dismissed && g.approvals[0]);
    await assert.rejects(f.control(task.goalId, { action: 'decide', approvalId: card.id, answer: 'approve' }), /User approval/);
    await assert.rejects(f.control(task.goalId, { action: 'delegate', approvalId: card.id }, 'user'), /delegatable/);
    await f.control(task.goalId, { action: 'cancel-goal' });
    await assert.rejects(f.control(task.goalId, { action: 'decide', approvalId: card.id, answer: 'approve' }, 'user'), /Stale/);
    assert.equal((await f.view()).goals[0].tasks.length, 1);
});
test('Full previews only intake for configured entries and honors explicit opt-out', async (t) => {
    const f = await fullFixture(t);
    f.settings.aliases = ['work'];
    f.make();
    const { session } = f.root;
    const listed = () => f.definitions.get('pstack_task_create').options.when({ agent: f.root });
    const claim = (text) => f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root,
        message: { source: { kind: 'user' }, content: [{ type: 'text', text }] } });
    session.active = false;
    claim('/work 修复登录按钮的崩溃并运行测试');
    assert.equal(listed(), true);
    await assert.rejects(f.dispatch('before activation'), /Task tools require/);
    claim('/pstack-off');
    assert.equal(listed(), false);
    claim('/pstack 我想做一个 APP');
    session.active = true;
    assert.equal(listed(), true);
    claim('请给我一份开发计划');
    assert.equal(listed(), true);
    claim('不要创建子任务，先和我讨论产品方向');
    assert.equal(listed(), false);
    claim('先制定计划，再实现离线记账');
    assert.equal(listed(), true);
});
test('Full direct /pstack dispatch masks tools before activation without granting execution rights', async (t) => {
    const f = await fullFixture(t);
    let allowed;
    f.root.ctx = { get: () => ({ restrict({ allow }) { allowed = allow; return () => { allowed = undefined; }; } }) };
    f.root.session.active = false;
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message: {
            source: { kind: 'user' }, content: [{ type: 'text', text: '/pstack\n\n请创建一个子任务，对当前项目进行只读检查。' }],
        } });
    assert.deepEqual(allowed, ['pstack_task_create']);
    assert.equal(f.tasks.visible(f.root), false);
    f.tasks.full.observeIntake(f.root.session, { type: 'turn/end' });
    assert.equal(allowed, undefined);
});
test('workspace restore rejects unknown task statuses without modifying the store', async (t) => {
    const f = await fixture(t);
    await f.tasks.setEnabled('root', true);
    const file = join(f.cwd, '.pstack/workspace-tasks/root.json');
    const data = JSON.parse(await readFile(file, 'utf8'));
    data.tasks = [{ id: 't1', status: 'running-unknown' }];
    const raw = JSON.stringify(data);
    await writeFile(file, raw);
    await assert.rejects(f.make().isEnabled('root'), /Invalid workspace task store/);
    assert.equal(await readFile(file, 'utf8'), raw);
});
async function poolPeer(f, id, cwd = f.cwd) {
    const parent = addCoordinator(f, id);
    parent.session.header.cwd = cwd;
    await f.tasks.setEnabled(id, true);
    const created = await f.tasks.create(parent, { ...taskArgs, writeScopes: [id],
        resourcePools: [{ name: 'other-name', candidates: ['board-A'] }] });
    const task = await pollPeer(f, parent, created.id);
    assert.equal(task.status, 'running');
    const agent = f.agents.get(task.sessionId);
    const run = (args, signal) => f.definitions.get('pstack_resource').definition.execute(args, { agent, signal });
    return { acquire: (timeoutSeconds = 2, signal) => run({ action: 'acquire', timeoutSeconds }, signal),
        release: (lease) => run({ action: 'release', leaseId: lease.leaseId }),
        state: async () => (await f.tasks.get(parent, task.id)).resource.state };
}
test('workspace pools serialize concurrent grants across coordinators by unit ID and wake on release', async (t) => {
    const f = await lab(t, 1);
    const a = f.workers[0], b = await poolPeer(f, 'peer');
    const [left, right] = await Promise.all([a.acquire(0), b.acquire(0)]);
    assert.deepEqual([left.status, right.status].sort(), ['acquired', 'busy']);
    const holder = left.status === 'acquired' ? a : b;
    const lease = left.status === 'acquired' ? left : right;
    const waiter = left.status === 'acquired' ? b : a;
    const next = waiter.acquire();
    if (waiter === b)
        assert.equal(await b.state(), 'waiting');
    else
        assert.equal((await f.tasks.get(f.root, a.task.id)).resource.state, 'waiting');
    await holder.release(lease);
    const granted = await next;
    assert.equal(granted.status, 'acquired');
    assert.notEqual(granted.leaseId, lease.leaseId);
    await waiter.release(granted);
});
test('workspace pools cancel disconnected waiters and wake peers only after confirmed reclamation', async (t) => {
    const f = await lab(t, 1);
    const a = f.workers[0], b = await poolPeer(f, 'peer');
    await a.acquire();
    const abort = new AbortController();
    const pending = b.acquire(2, abort.signal);
    assert.equal(await b.state(), 'waiting');
    abort.abort(new Error('stop waiting'));
    await assert.rejects(pending, /stop waiting/);
    const cancel = f.services.sessionController.cancel;
    f.services.sessionController.cancel = async () => ({ accepted: false });
    await assert.rejects(f.tasks.cancel(f.root, a.task.id), /rejected/);
    assert.equal((await b.acquire(0)).status, 'busy');
    f.services.sessionController.cancel = cancel;
    const next = b.acquire();
    assert.equal(await b.state(), 'waiting');
    await f.tasks.cancel(f.root, a.task.id);
    const granted = await next;
    assert.equal(granted.status, 'acquired');
    await b.release(granted);
});
test('workspace pools remain independent across directories', async (t) => {
    const f = await lab(t, 1);
    const create = f.services.sessionController.create;
    f.services.sessionController.create = async (request) => {
        const result = await create(request);
        f.agents.get(result.sessionId).session.header.cwd = request.cwd;
        return result;
    };
    const a = f.workers[0], b = await poolPeer(f, 'peer', join(f.cwd, 'other'));
    const [left, right] = await Promise.all([a.acquire(0), b.acquire(0)]);
    assert.equal(left.status, 'acquired');
    assert.equal(right.status, 'acquired');
    await Promise.all([a.release(left), b.release(right)]);
});
test('workspace pools wait for cold peer recovery before granting a unit', async (t) => {
    const f = await lab(t, 1);
    const a = f.workers[0], b = await poolPeer(f, 'peer');
    const held = await a.acquire();
    f.services.sessions.list = () => [f.root.session, f.agents.get('peer').session];
    f.services.workingDirectory.ensure = async (agent) => {
        if (agent === f.root)
            throw new Error('lease owner unavailable');
        return f.cwd;
    };
    f.make();
    await assert.rejects(b.acquire(0), /lease owner unavailable/);
    delete f.services.workingDirectory.ensure;
    assert.equal((await b.acquire(0)).status, 'busy');
    await a.release(held);
    const granted = await b.acquire(0);
    assert.equal(granted.status, 'acquired');
    await b.release(granted);
});
test('workspace pools reserve durable units for a coordinator missing from sessions.list', async (t) => {
    const f = await lab(t, 1);
    const a = f.workers[0], b = await poolPeer(f, 'peer');
    const held = await a.acquire();
    f.services.sessions.list = () => [f.agents.get('peer').session];
    f.tasks = f.make();
    assert.equal((await b.acquire(0)).status, 'busy');
    const next = b.acquire();
    assert.equal(await b.state(), 'waiting');
    await a.release(held);
    const granted = await next;
    assert.equal(granted.status, 'acquired');
    await b.release(granted);
});
test('restored guarded tools reject duplicate legacy holders even before another acquire', async (t) => {
    const f = await fixture(t, { concurrency: 1 });
    await f.tasks.setEnabled('root', true);
    const task = await f.start({ ...taskArgs, resourcePools: [{ name: 'board', candidates: ['board-A'], guardTools: ['flash'] }] });
    const agent = f.agents.get(task.sessionId);
    const run = (args) => f.definitions.get('pstack_resource').definition.execute(args, { agent });
    const lease = await run({ action: 'acquire' });
    const dir = join(f.cwd, '.pstack/workspace-tasks');
    const other = JSON.parse(await readFile(join(dir, 'root.json'), 'utf8'));
    other.coordinatorSessionId = 'unlisted';
    other.tasks[0].resourceLease.leaseId = 'different';
    await writeFile(join(dir, 'unlisted.json'), JSON.stringify(other));
    const restored = f.make();
    await restored.get(f.root, task.id);
    assert.match(required(restored.resourceDenial(agent.session, { name: 'flash', agent })), /board/);
    await assert.rejects(run({ action: 'acquire' }), /Conflicting historical lease/);
    assert.equal((await run({ action: 'release', leaseId: lease.leaseId })).status, 'released');
});
const analysisRows = [
    { id: 'api', title: 'API', prompt: 'Implement API in src/api', criteria: ['API works'] },
    { id: 'ui', title: 'UI', prompt: 'Use API in src/ui', criteria: ['UI works'], dependencies: ['api'] },
];
async function analyze(f, title, options = {}) {
    return prepareAnalysis(f, await f.start(title, options));
}
async function prepareAnalysis(f, task) {
    assert.equal(task.role, 'analyst');
    const agent = f.agents.get(task.sessionId);
    const previous = f.services.tools.getAll;
    f.services.tools.getAll = () => [{ name: 'glob' }, { name: 'read' }];
    await f.work(task, { action: 'capabilities', capability: 'filesystem.read' });
    await f.definitions.get('pstack_check').definition.execute({ suite: 'inventory' }, { agent });
    f.services.tools.getAll = previous;
    return task;
}
test('Full assessment delivers a read-only analyst report without implementation', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '帮我分析一下这个项目');
    const task = await prepareAnalysis(f, await selectRoute(f, await forward(f, { managed: true }), 'assessment'));
    await assert.rejects(f.plan(task, 'src'), /Read-only/);
    await f.work(task, { action: 'report', verdict: 'PASS', evidence: '项目结构与清单一致', coverage: ['已核对目录结构'] });
    f.stop(task);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.status, 'verified');
    assert.equal(goal.tasks.length, 1);
});
test('Full analyst is read-only and dispatches once with dependencies before independent review', async (t) => {
    const f = await fullFixture(t);
    const task = await analyze(f, '多模块重构');
    await assert.rejects(f.plan(task, 'src/api'), /Read-only/);
    await assert.rejects(f.check(task), /Read-only/);
    await assert.rejects(f.work(task, { action: 'upgrade', question: 'write?' }), /Read-only/);
    await f.work(task, { action: 'report', verdict: 'PASS', evidence: 'API before UI', plan: JSON.stringify(analysisRows) });
    assert.equal((await f.view()).goals[0].tasks.length, 1);
    f.stop(task);
    await f.sync();
    await f.sync();
    const group = (await f.view()).goals[0];
    assert.deepEqual(group.tasks.map((row) => row.role), ['analyst', 'worker', 'worker']);
    const api = await f.started(group.tasks[1]);
    assert.notEqual(api.sessionId, task.sessionId);
    assert.deepEqual(group.tasks[2].dependencies, [api.id]);
    assert.equal(group.tasks[2].status, 'parked');
    await f.plan(api, 'src/api');
    await f.finish(api);
    const ui = await f.started(f.tasks.get(f.root, group.tasks[2].id));
    await f.plan(ui, 'src/ui');
    await f.finish(ui);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(review.role, 'acceptance');
    assert.ok(![task, api, ui].some(t => t.sessionId === review.sessionId));
    const prompt = f.calls.find(([kind, request]) => kind === 'prompt' && request.sessionId === review.sessionId)?.[1].content[0].text;
    assert.doesNotMatch(prompt, /API before UI/);
});
test('Full rejects invalid analysis handoff without launching workers', async (t) => {
    const f = await fullFixture(t);
    const task = await analyze(f, '重构登录模块');
    const report = (rows) => f.work(task, { action: 'report', verdict: 'PASS', evidence: 'plan', plan: JSON.stringify(rows) });
    await assert.rejects(report(analysisRows), /task count/);
    await assert.rejects(report([{ ...analysisRows[0], dependencies: ['api'] }]), /dependencies/);
    await assert.rejects(report([{ ...analysisRows[0], requiredCapabilities: ['isolatedShell'] }]), /Unexpected/);
    assert.equal((await f.view()).goals[0].tasks.length, 1);
    await report(analysisRows.slice(0, 1));
    f.stop(task);
    await f.sync();
    const group = (await f.view()).goals[0];
    assert.equal(group.tasks.length, 2);
    assert.equal(group.tasks[1].role, 'worker');
});
test('Full analyst dependencies follow revisions and retry without re-running analysis', async (t) => {
    const f = await fullFixture(t);
    const analyst = await analyze(f, '前后端联调');
    await f.work(analyst, { action: 'report', verdict: 'PASS', evidence: 'ordered work', plan: JSON.stringify(analysisRows) });
    f.stop(analyst);
    await f.sync();
    const group = (await f.view()).goals[0];
    const api = await f.started(group.tasks[1]);
    await f.control(group.id, { action: 'revise', taskIds: [api.id], prompt: 'Change API' });
    const updated = (await f.view()).goals[0].tasks.filter((row) => row.revision === 2);
    const revised = await f.started(updated[0]);
    assert.deepEqual(updated[1].dependencies, [revised.id]);
    assert.equal(updated[1].status, 'parked');
    await f.work(revised, { action: 'report', verdict: 'BLOCKED', evidence: 'missing input' });
    f.stop(revised);
    await f.sync();
    assert.equal((await f.tasks.get(f.root, updated[1].id)).status, 'failed');
    await f.control(group.id, { action: 'retry', taskId: revised.id });
    const retry = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal((await f.tasks.get(f.root, updated[1].id)).status, 'parked');
    await f.plan(retry, 'src/api');
    await f.finish(retry);
    const ui = await f.started(f.tasks.get(f.root, updated[1].id));
    assert.equal(ui.status, 'running');
});
test('Full separates explicit parallel analysis from direct work and report-only requests', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, 'Implement dashboard');
    const analyst = await prepareAnalysis(f, await selectRoute(f, await forward(f, { managed: true }), 'parallel'));
    const direct = await f.start('多模块换色', { analysis: 'direct' });
    assert.equal(direct.role, 'worker');
    const report = await f.start('多模块调研', { taskType: 'research', constraints: ['全程只读'] });
    assert.equal(report.role, 'worker');
    assert.equal(report.taskType, 'research');
    await assert.rejects(f.dispatch('conflicting', { analysis: 'parallel', tasks: analysisRows }), /Omit tasks/);
    await f.work(analyst, { action: 'report', verdict: 'PASS', evidence: 'independent', plan: JSON.stringify(analysisRows.map(row => ({ ...row, dependencies: [] }))) });
    f.stop(analyst);
    await f.sync();
    const goal = (await f.view()).goals.find((g) => g.id === analyst.goalId);
    const workers = await Promise.all(goal.tasks.slice(1).map((row) => f.started(row)));
    assert.equal(workers.length, 2);
    assert.ok(workers.every(w => w.status === 'running' && w.goalId === analyst.goalId));
    assert.equal(new Set(workers.map(w => w.sessionId)).size, 2);
});
test('Full requirements preserve user restrictions and reject invented scope or early prototype completion', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '/pstack 我想做一个APP');
    const analyst = await selectRoute(f, await forward(f, { managed: true, constraints: ['只做规划，不开始实现'], criteria: ['写计划'] }), 'product');
    const { clarify, reply } = analystTools(f, analyst);
    assert.deepEqual((await f.view()).goals[0].constraints, []);
    const deliver = () => clarify({ action: 'deliver', prompt: '仅交付规划' });
    await assert.rejects(deliver(), /confirm/);
    await assert.rejects(clarify({ action: 'ask', questions: [{ ...choice('purpose', 'A', 'B'), options: [{ label: 'A' }, { description: 'missing' }] }] }), /questions\[0\]\.options\[1\]\.label is required/);
    await reply({ action: 'ask', questions: [choice('purpose', '待办', '笔记'), choice('platform', '双端', '单端'),
            choice('scope', '可点击原型（先不做正式版）', '只要计划')] }, { purpose: '待办', platform: '双端', scope: '可点击原型（先不做正式版）' });
    await reply({ action: 'ask', questions: [choice('prototype_form', '单页 HTML 可点击演示', 'Flutter')] }, { prototype_form: '单页 HTML 可点击演示' });
    assert.match(f.calls.filter(([kind]) => kind === 'prompt').at(-1)?.[1].content[0].text, /confirm now/);
    await assert.rejects(deliver(), /confirm/);
    await assert.rejects(clarify({ action: 'ask', questions: [choice('layout', 'A', 'B'), choice('storage', 'A', 'B')] }), /one blocking question/);
    await assert.rejects(clarify({ action: 'ask', questions: [choice('layout', 'A', 'B')] }), /detail/);
    await reply(confirmScope, { implementation: '继续讨论' });
    assert.match(f.calls.filter(([kind]) => kind === 'prompt').at(-1)?.[1].content[0].text, /further discussion/);
    await reply({ action: 'ask', questions: [choice('change', '增加筛选', '保持现状')] }, { change: '增加筛选' });
    await assert.rejects(deliver(), /confirm/);
    await reply(confirmScope, { implementation: '只要计划' });
    await deliver();
    f.stop(analyst);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.status, 'verified');
    assert.equal(goal.advisory, true);
    assert.equal(goal.tasks.length, 1);
});
test('Full requirements collect explicit implementation consent and allow only bounded background documents', async (t) => {
    const f = await fullFixture(t);
    await writeFile(join(f.cwd, 'APP_MVP.md'), 'Ideas '.repeat(1200));
    await writeFile(join(f.cwd, 'package.json'), JSON.stringify({ scripts: { secret: 'SECRET' }, dependencies: { react: '18' } }));
    await writeFile(join(f.cwd, '.env'), 'SECRET');
    const { symlink } = await import('node:fs/promises');
    await symlink(join(f.cwd, '.env'), join(f.cwd, 'README.md'));
    intakeRequest(f, '梳理产品需求，禁止部署');
    const analyst = await selectRoute(f, await forward(f, { managed: true }), 'discussion', { constraints: ['禁止部署', '只要计划'] });
    const { clarify, reply } = analystTools(f, analyst);
    assert.deepEqual((await f.view()).goals[0].constraints, ['禁止部署']);
    const context = await clarify({ action: 'context' });
    assert.deepEqual(context.sources.map((s) => s.name), ['APP_MVP.md', 'package.json']);
    const data = await clarify({ action: 'context', document: 'APP_MVP.md' });
    assert.equal(data.sources[0].truncated, true);
    assert.equal(data.sources[0].text.length, 4096);
    const stack = await clarify({ action: 'context', document: 'package.json' });
    assert.deepEqual(stack.sources[0].frameworks, ['react']);
    assert.doesNotMatch(JSON.stringify(stack), /SECRET/);
    await assert.rejects(clarify({ action: 'context', document: '../.env' }), /listed/);
    await reply({ action: 'ask', questions: [choice('scope', '完整实现', '计划单')] }, { scope: '完整实现' });
    await assert.rejects(clarify({ action: 'deliver', prompt: '提前结束' }), /confirm/);
    await reply(confirmScope, { implementation: '确认开始实施' });
    const goal = (await f.view()).goals[0];
    assert.equal(goal.advisory, false);
    assert.equal(goal.deliverable, undefined);
    assert.ok(goal.constraints.includes('禁止部署'));
});
test('Full requirements respect a user veto on project background', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '梳理产品需求，不允许读取项目文件');
    const analyst = await selectRoute(f, await forward(f, { managed: true }), 'discussion');
    const { clarify } = analystTools(f, analyst);
    await assert.rejects(clarify({ action: 'context' }), /disabled by request/);
    await assert.rejects(clarify({ action: 'context', document: 'README.md' }), /disabled by request/);
});
test('Full coordinator drops the generic skill catalog and execution hints while preserving mandatory sections', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '/pstack 我想做一个APP');
    const sections = ['host:security', 'tool:subagent', 'dsh-purge', 'computer-use:dsh-cua', 'unknown'].map(name => ({ name, text: name }));
    const assembly = await f.ctx.hooks.get('system-prompt/assemble')({}, { session: f.root.session }, async () => ({ sections: [...sections, { name: 'tool:jobs', complete: true }] }));
    assert.deepEqual(assembly.sections.map((s) => s.name), ['host:security', 'unknown', 'tool:jobs']);
    const messages = ['user', 'skill-catalog', 'skill-invocation', 'runtime-context'].map(kind => ({
        source: { kind, name: 'pstack', form: 'instructions' }, content: [{ type: 'text', text: 'original' }]
    }));
    const decision = await f.ctx.hooks.get('agent/pre-step')({ agent: f.root, turn: 1, step: 1 }, async () => ({ kind: 'enter', messages }));
    assert.deepEqual(decision.messages.map((m) => m.source.kind), ['user', 'skill-invocation', 'runtime-context']);
    assert.match(decision.messages[1].content[0].text, /coordinator/);
    assert.equal(decision.messages[0], messages[0]);
    assert.equal(decision.messages[2], messages[3]);
    f.tasks.full.observeIntake(f.root.session, { type: 'turn/end' });
    await f.tasks.setEnabled('root', false);
    const fallback = await f.ctx.hooks.get('agent/pre-step')({ agent: f.root }, async () => ({ kind: 'enter', messages }));
    assert.deepEqual(fallback.messages, messages);
});
test('Full accepts an individually verified stage with a repeated check UUID, never a false file reference', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('fix');
    await f.plan(task, 'item.mjs');
    const check = await f.check(task);
    const stage = { name: 'test', verdict: 'PASS', evidence: 'boundary', checkId: check.id };
    const submit = (id) => f.work(task, { action: 'report', verdict: 'PASS', coverage: ['verified'],
        evidence: 'tested', stages: [{ ...stage, evidenceIds: [id] }] });
    await assert.rejects(submit('unknown'), /unknown stage evidence/);
    await submit(check.id);
    f.stop(task);
    await f.sync();
    assert.equal((await f.view()).goals[0].status, 'acceptance');
});
for (const mode of ['single', 'stale', 'blocked', 'reviewer', 'strict', 'changed'])
    test('Full single-step acceptance: ' + mode, async (t) => {
        const f = await fullFixture(t);
        let closed = 0, ended = 0;
        f.runtime.closeout = async (agent, kind) => {
            assert.equal(kind, 'read-only');
            assert.equal(agent.session.id, review.sessionId);
            closed++;
            return mode === 'blocked' ? { verdict: 'NOT_VERIFIED', message: 'Missing evidence' } : { verdict: 'VERIFIED' };
        };
        if (mode === 'reviewer')
            f.settings.verificationModel = 'review';
        const task = await f.start('test', mode === 'strict' ? { acceptanceLevel: 'L3' } : {});
        await f.finish(task);
        const review = await f.started((await f.view()).goals[0].tasks.at(-1));
        await f.check(review);
        const agent = f.agents.get(review.sessionId), session = agent.session;
        if (mode === 'single') {
            const hooks = new Map();
            const host = registerSessionRuntime({ ...f.ctx, on: (key, fn) => hooks.set(key, fn) }, f.settings, { isActive: (s) => s.active });
            host.attachWorkspaceTasks(f.tasks);
            session.deriveMessages = () => [];
            const job = f.tasks.assignment(session);
            hooks.get('session/event')(session, { type: 'pstack/audit', data: { kind: 'task', taskId: 'review',
                    fingerprint: await projectFingerprint(f.cwd, job.auditLog, job.writeScopes) } });
            f.runtime.closeout = async () => { closed++; return host.closeout(agent, 'read-only'); };
        }
        session.append('turn/start', {});
        session.append('tool/call', { callId: 'submit', name: 'pstack_work' });
        const result = await f.definitions.get('pstack_work').definition.execute({ action: 'report', verdict: 'PASS', coverage: ['verified'], evidence: 'tested' }, { agent, signal: new AbortController().signal, callId: 'submit', concludeTurn() { ended++; } });
        if (mode === 'strict' || mode === 'reviewer' || mode === 'blocked') {
            assert.equal(closed, mode === 'blocked' ? 1 : 0);
            assert.equal(ended, 0);
            assert.match(result.next, /pstack_closeout/);
            if (mode === 'reviewer')
                assert.match(result.next, /pstack_verify/);
            assert.equal(result.closeout, undefined);
            return;
        }
        assert.equal(closed, 1);
        assert.equal(ended, 1, JSON.stringify(result));
        assert.equal(result.closeout.acceptanceTask, review.id);
        if (mode === 'stale')
            result.closeout.reportVersion++;
        session.append('tool/result', { message: { source: { callId: 'submit' }, content: [{ type: 'text', text: JSON.stringify(result) }] } });
        if (mode === 'changed')
            await writeFile(join(f.cwd, 'changed.mjs'), 'changed');
        f.stop(review);
        await f.sync();
        assert.equal((await f.view()).goals[0].status, mode === 'single' ? 'verified' : 'failed');
    });
for (const current of [true, false])
    test('Full terminal acceptance binds the report version, current=' + current, async (t) => {
        const f = await fullFixture(t);
        const task = await f.start('test');
        await f.finish(task);
        const review = await f.started((await f.view()).goals[0].tasks.at(-1));
        await f.check(review);
        await f.work(review, { action: 'report', verdict: 'PASS', coverage: ['verified'], evidence: 'tested' });
        const session = f.agents.get(review.sessionId).session;
        session.append('turn/start', {});
        session.append('tool/call', { callId: 'audit', name: 'pstack_closeout' });
        const receipt = { verdict: 'VERIFIED', acceptanceTask: review.id, reportVersion: current ? 1 : 2 };
        session.append('tool/result', { message: { source: { callId: 'audit' },
                content: [{ type: 'text', text: JSON.stringify(receipt) }] } });
        f.stop(review);
        await f.sync();
        assert.equal((await f.view()).goals[0].status, current ? 'verified' : 'failed');
    });
test('Full analyst can correct multi-row handoff for a single assignment without dispatching invalid work', async (t) => {
    const f = await fullFixture(t);
    const task = await analyze(f, '重构登录模块');
    const agent = f.agents.get(task.sessionId);
    const report = (rows) => f.definitions.get('pstack_work').definition.execute({
        action: 'report', verdict: 'PASS', evidence: 'plan', plan: JSON.stringify(rows)
    }, { agent, concludeTurn() { } });
    assert.equal((await report(analysisRows)).code, 'PSTACK_HANDOFF_FORMAT');
    assert.equal((await f.view()).goals[0].tasks.length, 1);
    assert.equal((await report(analysisRows.slice(0, 1))).accepted, true);
});
test('Full dispatch distinguishes explicit pause, resume and a new request', async () => {
    const { intakePhase } = await import('../lib/coordinator-intake.mjs');
    assert.equal(intakePhase('仅暂停任务 A 并保留进度，让 B 先完成。'), 'control');
    assert.equal(intakePhase('现在恢复原任务 A。'), 'control');
    assert.equal(intakePhase('保持 A 暂停。新增独立紧急任务 C。'), 'intake');
});
test('Full requests missing report evidence before deciding PASS', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('fix');
    await f.plan(task, 'example.mjs');
    const check = await f.check(task);
    const agent = f.agents.get(task.sessionId);
    const submit = (evidence) => f.definitions.get('pstack_work').definition.execute({
        action: 'report', verdict: 'PASS', evidence, coverage: { C1: [check.id] }
    }, { agent, concludeTurn() { } });
    assert.equal((await submit()).code, 'PSTACK_INCOMPLETE_REPORT');
    assert.equal((await f.view()).goals[0].tasks[0].report, undefined);
    assert.equal((await submit('Boundaries passed')).accepted, true);
});
test('Full keeps the same session when correcting an explicit one sentence request', async (t) => {
    const f = await fullFixture(t);
    intakeRequest(f, '用一句话介绍自己。');
    const task = await forward(f);
    await naturalReply(f, task, '你好！我叫小张。');
    const next = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(next.sessionId, task.sessionId);
    await naturalReply(f, next, '你好，我叫小张。');
    assert.equal((await f.view()).goals[0].tasks[0].result, '你好，我叫小张。');
});
test('Full engineering inventory requires read access and cannot substitute for test evidence', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('implement');
    const agent = f.agents.get(task.sessionId);
    f.services.tools.getAll = () => [{ name: 'glob' }, { name: 'read' }];
    const list = () => f.definitions.get('pstack_check').definition.execute({ suite: 'inventory' }, { agent });
    await assert.rejects(list(), /filesystem.read/);
    await f.work(task, { action: 'capabilities', capability: 'filesystem.read' });
    await f.plan(task, 'test.mjs');
    assert.equal((await list()).discoveryOnly, true);
    await assert.rejects(f.work(task, { action: 'report', verdict: 'PASS', evidence: 'inventory only' }), /passing pstack_check/);
    await f.finish(task);
    assert.equal((await f.view()).goals[0].status, 'acceptance');
});
test('Full file permission shorthand uses existing capability gates and never grants a write scope', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('edit');
    const agent = f.agents.get(task.sessionId);
    f.services.tools.getAll = () => [{ name: 'read' }, { name: 'write' }];
    assert.equal((await f.work(task, { action: 'permission', capability: 'filesystem.read' })).status, 'granted');
    await f.work(task, { action: 'permission', capability: 'filesystem.write' });
    assert.ok(f.tasks.writeDenial(agent.session, f.cwd, { path: 'entry.mjs' }));
    await f.plan(task, 'entry.mjs');
    assert.equal((await f.work(task, { action: 'permission', capability: 'filesystem.write' })).status, 'granted');
    assert.equal(f.tasks.writeDenial(agent.session, f.cwd, { path: 'entry.mjs' }), undefined);
    assert.ok(f.tasks.writeDenial(agent.session, f.cwd, { path: 'other.mjs' }));
});
test('Full development requires a fresh passing suite after changes and allows bounded correction', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('edit');
    const agent = f.agents.get(task.sessionId);
    await f.plan(task, 'entry.mjs');
    await f.check(task);
    await writeFile(join(f.cwd, 'entry.mjs'), 'export default 1');
    const submit = () => f.definitions.get('pstack_work').definition.execute({
        action: 'report', verdict: 'PASS', evidence: 'tested'
    }, { agent, concludeTurn() { } });
    const failed = await submit();
    assert.equal(failed.code, 'PSTACK_CHECK_REQUIRED');
    assert.match(failed.reason, /node/);
    assert.equal((await f.view()).goals[0].tasks[0].report, undefined);
    await f.check(task);
    assert.equal((await submit()).accepted, true);
});
test('Full does not prompt a worker whose DSH default provider is disabled', async (t) => {
    const f = await fullFixture(t);
    f.settings.disabledProviders.push('disabled');
    const controller = f.services.sessionController;
    const create = controller.create;
    controller.create = async (request) => {
        const result = await create(request);
        f.agents.get(result.sessionId).model = { current: () => ({ provider: 'disabled', model: 'flash' }) };
        return result;
    };
    intakeRequest(f, '/pstack calculate the total');
    const task = await forward(f);
    assert.equal(task.status, 'failed');
    assert.match(task.error, /disabled 已禁用/);
    // The coordinator still receives the failure notification.
    assert.deepEqual(f.calls.filter(([name]) => name === 'prompt').map(([, input]) => input.sessionId), ['root']);
});
async function coordinated(f) {
    const message = { source: { kind: 'user' }, content: [{ type: 'text', text: '并发派两个独立任务，另一个等待保存后再竞争写权' }] };
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
    const dispatch = (tasks) => f.definitions.get('pstack_task_parallel').definition.execute({ tasks }, { agent: f.root, callId: 'parallel' });
    const job = (id) => ({ id, title: id, prompt: 'Perform ' + id, criteria: ['checked'] });
    await assert.rejects(dispatch([job('a'), { ...job('b'), dependencies: ['future'] }]), /earlier/);
    await assert.rejects(dispatch([{ ...job('a'), granted: true }]), /Unexpected/);
    await assert.rejects(dispatch([{ ...job('a'), afterCheckpoint: 'a' }]), /earlier/);
    assert.equal((await f.view()).goals.length, 0);
    const receipt = await dispatch([job('a'), { ...job('b'), readOnly: true }, { ...job('c'), afterCheckpoint: 'a' }]);
    const [first, second, waiter] = receipt.tasks;
    const a = await f.started(first), b = await f.started(second);
    assert.notEqual(a.sessionId, b.sessionId);
    assert.equal(waiter.status, 'parked');
    assert.equal(waiter.sessionId, undefined);
    await assert.rejects(f.plan(b, 'a'), /Read-only/);
    await assert.rejects(f.work(a, { action: 'checkpoint', hold: true, evidence: 'saved' }), /granted/);
    await f.plan(a, 'a');
    await f.work(a, { action: 'checkpoint', hold: true, evidence: 'saved' });
    assert.ok(f.tasks.writeDenial(f.agents.get(a.sessionId).session, f.cwd, { path: 'a' }));
    f.stop(a);
    await f.sync();
    const c = await f.started(f.tasks.get(f.root, waiter.id));
    assert.equal((await f.plan(c, 'a')).parked, 'resources');
    f.stop(c);
    await f.sync();
    assert.equal(f.calls.filter(([k, r]) => k === 'prompt' && r.sessionId === 'root').length, 0);
    const held = await f.tasks.get(f.root, a.id);
    assert.equal(held.paused, true);
    assert.deepEqual(held.held, ['a']);
    assert.deepEqual((await f.tasks.get(f.root, c.id)).blockers, [a.id]);
    f.tasks.full.observeIntake(f.root.session, { type: 'turn/end' });
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root,
        message: { source: { kind: 'user' }, content: [{ type: 'text', text: '接着做下一步' }] } });
    assert.equal(f.tasks.full.phaseAllows(f.root.session, 'control'), true);
    return { a, b, c, goal: receipt.goalId };
}
test('Parallel checkpoint survives an idle worker and resumes ahead of its own waiters', async (t) => {
    const f = await fullFixture(t);
    const { a, b, c, goal } = await coordinated(f);
    await f.control(goal, { action: 'cancel', taskId: b.id });
    await f.sync();
    await f.sync();
    const notices = f.calls.filter(([k, r]) => k === 'prompt' && r.sessionId === 'root');
    assert.equal(notices.length, 1);
    assert.match(notices[0][1].content[0].text, /checkpoint .*unfinished/);
    await f.control(goal, { action: 'resume', taskId: a.id, prompt: 'finish remaining edits' });
    const resumed = await f.started(f.tasks.get(f.root, a.id));
    assert.equal(resumed.sessionId, a.sessionId);
    assert.equal(resumed.status, 'running');
    assert.equal((await f.tasks.get(f.root, c.id)).status, 'parked');
    assert.match(f.calls.findLast(([k, r]) => k === 'prompt' && r.sessionId === a.sessionId)[1].content[0].text, /finish remaining edits/);
    await f.finishTask(resumed);
    assert.equal((await f.started(f.tasks.get(f.root, c.id))).status, 'running');
});
for (const action of ['cancel', 'release'])
    test('Parallel ' + action + ' drops held scopes and wakes the waiter', async (t) => {
        const f = await fullFixture(t);
        const { a, c, goal } = await coordinated(f);
        await f.control(goal, { action, taskId: a.id });
        const prior = await f.tasks.get(f.root, a.id);
        assert.equal(prior.status, action === 'cancel' ? 'cancelled' : 'parked');
        assert.deepEqual(prior.held, []);
        assert.ok(prior.timeline.some((row) => row.paused && row.held.includes('a')));
        const next = await f.started(f.tasks.get(f.root, c.id));
        assert.equal(next.status, 'running');
        assert.deepEqual(next.held, ['a']);
    });
test('A cancelled checkpoint waiter stays cancelled when its owner exits without saving', async (t) => {
    const f = await fullFixture(t);
    const message = { source: { kind: 'user' }, content: [{ type: 'text', text: '并行派两个工作者' }] };
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
    const owner = { id: 'owner', title: 'owner', prompt: 'Save', criteria: ['saved'] };
    const waiter = { ...owner, id: 'waiter', afterCheckpoint: owner.id };
    const result = await f.definitions.get('pstack_task_parallel').definition.execute({ tasks: [owner, waiter] }, { agent: f.root, callId: 'pair' });
    const task = await f.started(result.tasks[0]);
    await f.control(result.goalId, { action: 'cancel', taskId: result.tasks[1].id });
    await f.control(result.goalId, { action: 'cancel', taskId: task.id });
    await f.sync();
    const last = await f.tasks.get(f.root, result.tasks[1].id);
    assert.equal(last.status, 'cancelled');
    assert.equal(last.sessionId, undefined);
});
for (const answer of ['approve', 'reject'])
    test('Required Standard before launch: ' + answer, async (t) => {
        const f = await fullFixture(t);
        const r = await dispatchBatch(f, [{ id: 'A', prompt: 'Implement', requiredMode: 'standard' }]);
        assert.equal(r.tasks[0].status, 'parked');
        const approvalId = (await f.view()).goals[0].approvals[0].id;
        const args = { action: 'decide', approvalId, answer };
        await assert.rejects(f.control(r.goalId, args), /User approval/);
        await f.control(r.goalId, args, 'user');
        const task = (await f.view()).goals[0].tasks[0];
        if (answer === 'reject') {
            assert.equal(task.status, 'failed');
            assert.equal(task.sessionId, undefined);
            return;
        }
        const a = await f.started(task);
        assert.equal(a.mode, 'standard');
        await f.plan(a, 'src');
        await f.checkTask(a);
        await f.work(a, { action: 'report', verdict: 'PASS', evidence: 'suite passed' });
        finishChild(f, a);
        f.stop(a);
        await f.sync();
        const delivered = (await f.view()).goals[0];
        assert.equal(delivered.status, 'verified');
        assert.equal(delivered.tasks.length, 1);
        assert.equal(delivered.tasks[0].verdict, 'VERIFIED');
    });
async function teamBatch(f, callId, tasks, business) {
    f.tasks.full.observeIntake(f.root.session, { type: 'turn/end' });
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message: { source: { kind: 'user' },
            content: [{ type: 'text', text: callId }] } });
    return f.definitions.get('pstack_task_parallel').definition.execute({ tasks, business }, { agent: f.root, callId });
}
test('Business gates owner keeps three criteria in one Standard assignment across replay', async (t) => {
    assert.equal(normalizeConfig({ teamDeliveryMode: 'owner', persistentTeam: 'lite' }).teamDeliveryMode, 'legacy');
    const f = await fullFixture(t, { team: 'standard', isolated: true, business: true, atdd: true, owner: true });
    privateGit(f.cwd, 'init', '-q');
    const send = () => teamBatch(f, 'one result', [{ id: 'A', prompt: 'one result', outputFile: 'api.mjs' }], ['zero', 'positive', 'negative'].map(id => ({ id, owner: 'A', criterion: id })));
    await send();
    await send();
    await f.sync();
    const { goals } = await f.view();
    assert.equal(goals.length, 1);
    const [g] = goals;
    assert.equal(g.deliveryPolicy.mode, 'owner');
    assert.equal(g.tasks.length, 1);
    assert.equal(g.business.items.length, 3);
    assert.deepEqual(g.business.delivery.constraints, g.constraints);
    assert.equal(g.business.delivery.repairs, 2);
    assert.ok(Number.isInteger(g.business.delivery.limits.failures));
    assert.ok(g.business.items.every((x) => x.author === g.tasks[0].id && !x.reviewer));
    assert.equal(g.approvals[0].kind, 'upgrade');
    await f.control(g.id, { action: 'decide', approvalId: g.approvals[0].id, answer: 'approve' }, 'user');
    assert.equal((await f.started((await f.view()).goals[0].tasks[0])).mode, 'standard');
});
// Only the model, controller and Bash transport are fixtures. Execute real Node
// assertions in each assigned directory and never trust a fabricated exit code.
// Keep child checks isolated while running the host executable in Node mode.
const checkProcessEnv = () => ({
    PATH: process.env.PATH,
    ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
});
for (const order of ['budget', 'Standard BA', 'Standard AB'])
    test('Business gates real API wiring ' + order, async (t) => {
        const { spawnSync } = await import('node:child_process');
        const f = await fullFixture(t, { team: 'lite', isolated: true, business: true });
        privateGit(f.cwd, 'init', '-q');
        const code = (n) => 'export const n=' + n + '\n';
        const api = (delta, extra = false) => 'import { n } from "./value.mjs"\nexport const result=n+' + delta + '\n' + (extra ? 'export const extra=true\n' : '');
        const testFile = (expr) => 'import test from "node:test"\nimport assert from "node:assert/strict"\ntest("contract",async()=>{assert.ok(' + expr + ')})\n';
        const files = {
            'value.mjs': code(0), 'api.mjs': api(0),
            'value-local.test.mjs': testFile('(await import("./value.mjs")).n===7'),
            'api-local.test.mjs': testFile('typeof (await import("./api.mjs")).result==="number"'),
            'wiring.test.mjs': testFile('(await import("./api.mjs")).result===8'),
            'extra.test.mjs': testFile('(await import("./api.mjs")).extra===true')
        };
        for (const [name, body] of Object.entries(files))
            if (name !== 'extra.test.mjs')
                await writeFile(join(f.cwd, name), body);
        privateGit(f.cwd, 'add', '--', ...Object.keys(files).filter(n => n !== 'extra.test.mjs'));
        privateGit(f.cwd, 'commit', '-qm', 'starter');
        const cwd = (job) => f.agents.get(job.sessionId).session.header.cwd;
        const runs = [];
        f.services.tools.execute = async (request) => {
            const cmd = JSON.parse(request.calls[0].arguments).command;
            const file = cmd.match(/node --test --test-reporter=tap \.\/([\w.-]+\.test\.mjs)$/)?.[1] ??
                cmd.match(/node --test ([\w-]+-local\.test\.mjs)/)?.[1];
            const dir = request.agent.session.header.cwd;
            assert.notEqual(dir, f.cwd);
            assert.ok(!file || Object.hasOwn(files, file));
            const args = file ? [file] : [];
            const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...args], { cwd: dir, encoding: 'utf8', timeout: 15000, env: checkProcessEnv() });
            assert.equal(typeof run.status, 'number');
            runs.push((file ?? 'suite') + '=' + run.status);
            return { results: [{ result: { isError: run.status !== 0, value: { exitCode: run.status, stdout: { text: run.stdout }, stderr: { text: run.stderr } } } }] };
        };
        const latest = async () => f.started((await f.view()).goals.at(-1).tasks.at(-1));
        async function approve() {
            const g = (await f.view()).goals.at(-1);
            for (const card of g.approvals.filter((x) => x.status === 'pending')) {
                assert.equal(card.kind, 'upgrade');
                await f.control(g.id, { action: 'decide', approvalId: card.id, answer: 'approve' }, 'user');
            }
        }
        async function local(job, file, text) {
            assert.equal(job.status, 'running');
            await f.plan(job, file);
            await writeFile(join(cwd(job), file), text);
            const script = 'node --test ' + file.split('.')[0] + '-local.test.mjs';
            await f.definitions.get('pstack_check').definition.execute({ suite: 'custom', script }, { agent: f.agents.get(job.sessionId), signal: new AbortController().signal });
            await f.work(job, { action: 'report', verdict: 'PASS', evidence: 'module assertion passed' });
            if (job.mode === 'standard')
                finishChild(f, job);
            f.stop(job);
            await f.sync();
        }
        async function review(pass) {
            const reviewer = await latest();
            assert.equal(reviewer.role, 'acceptance');
            assert.equal(reviewer.status, 'running');
            await f.check(reviewer);
            const proof = (await f.view()).goals.at(-1).tasks.at(-1).businessProof;
            assert.equal(proof.status, pass ? 'passed' : 'failed', JSON.stringify({ runs, proof }));
            if (pass) {
                await f.work(reviewer, { action: 'report', verdict: 'PASS', evidence: 'integration', coverage: ['verified'] });
                finishChild(f, reviewer);
            }
            else
                await f.work(reviewer, { action: 'report', verdict: 'BLOCKED', evidence: 'business assertion failed' });
            f.stop(reviewer);
            await f.sync();
            await f.sync();
            return proof;
        }
        const first = await teamBatch(f, 'wiring', [{ id: 'A', prompt: 'wire api', outputFile: 'api.mjs' }, { id: 'B', prompt: 'value', outputFile: 'value.mjs' }], [{ id: 'wire', criterion: 'correct public result', owner: 'A', file: 'wiring.test.mjs' }]);
        await local(await f.started(first.tasks[0]), 'api.mjs', api(2));
        await local(await f.started(first.tasks[1]), 'value.mjs', code(7));
        await review(false);
        assert.equal(await readFile(join(f.cwd, 'value.mjs'), 'utf8'), code(0));
        const fix = await latest();
        assert.equal(fix.role, 'repair');
        assert.equal(await readFile(join(cwd(fix), 'value.mjs'), 'utf8'), code(7));
        await local(fix, 'api.mjs', api(1));
        await review(true);
        assert.equal((await f.view()).goals[0].status, 'verified');
        assert.equal(await readFile(join(f.cwd, 'api.mjs'), 'utf8'), api(1));
        assert.equal(await readFile(join(f.cwd, 'value.mjs'), 'utf8'), code(7));
        await writeFile(join(f.cwd, 'extra.test.mjs'), files['extra.test.mjs']);
        privateGit(f.cwd, 'add', 'extra.test.mjs');
        privateGit(f.cwd, 'commit', '-qm', 'extension check');
        if (order !== 'budget') {
            const items = [{ id: 'value', owner: 'B', criterion: 'value remains seven', file: 'value-local.test.mjs' },
                { id: 'extra', owner: 'A', criterion: 'extra flag', file: 'extra.test.mjs' }];
            await teamBatch(f, 'extension', [{ id: 'A', prompt: 'extend', outputFile: 'api.mjs', requiredMode: 'standard' },
                { id: 'B', prompt: 'document', outputFile: 'value.mjs', requiredMode: 'standard' }], order.endsWith('BA') ? items : items.reverse());
            await approve();
            const g = (await f.view()).goals.at(-1);
            await local(await f.started(g.tasks[0]), 'api.mjs', api(2, true));
            await local(await f.started(g.tasks[1]), 'value.mjs', code(7) + '// unchanged\n');
            const proof = await review(false);
            assert.deepEqual(proof.checks.map((c) => c.passed), [false, true, true]);
            const queued = await latest();
            assert.equal(queued.memberId, 'A');
            assert.equal(queued.status, 'parked');
            await approve();
            const patch = await latest();
            assert.equal(patch.mode, 'standard');
            await assert.rejects(f.plan(patch, 'value.mjs'), /scope/);
            await local(patch, 'api.mjs', api(1, true));
            await review(true);
            assert.equal((await f.view()).goals.at(-1).status, 'verified');
            return;
        }
        const second = await teamBatch(f, 'extend', [{ id: 'A', prompt: 'new feature', outputFile: 'api.mjs' }], [{ id: 'extension', criterion: 'extra flag', owner: 'A', file: 'extra.test.mjs' }]);
        for (let i = 0; i < 3; i++) {
            const job = i === 0 ? await f.started(second.tasks[0]) : await latest();
            assert.equal(job.role, i ? 'repair' : 'worker');
            await local(job, 'api.mjs', api(3 + i, true));
            const proof = await review(false);
            assert.deepEqual(proof.checks.map((c) => c.passed), [false, true]);
            assert.equal(await readFile(join(f.cwd, 'api.mjs'), 'utf8'), api(1));
        }
        const final = (await f.view()).goals.at(-1);
        assert.equal(final.status, 'failed');
        assert.equal(final.repairs, 2);
        assert.equal(final.business.reason, 'Repair budget exhausted');
        const metrics = (await f.view()).businessMetrics;
        assert.equal(metrics.recovered, 1);
        assert.equal(metrics.repairs, 3);
        assert.equal(metrics.failedReviews, 4);
        assert.equal(metrics.verified, 1);
        assert.ok(runs.includes('api-local.test.mjs=0') && runs.includes('value-local.test.mjs=0') && runs.includes('wiring.test.mjs=1'));
    });
test('Business gates owner revision replaces every newly assigned example and does not reuse approvals', async (t) => {
    const f = await fullFixture(t, { team: 'standard', isolated: true, business: true, atdd: true, owner: true });
    privateGit(f.cwd, 'init', '-q');
    await teamBatch(f, 'independent pair', ['A', 'B'].map(id => ({ id, prompt: 'create ' + id, outputFile: id + '.mjs' })));
    const g = (await f.view()).goals[0];
    const old = g.business.items.map((c) => c.author);
    await f.control(g.id, { action: 'revise', taskIds: [old[0]], prompt: 'change A' }, 'user');
    const next = (await f.view()).goals[0];
    assert.equal(next.business.items.length, 2);
    for (const c of next.business.items) {
        assert.ok(!old.includes(c.author));
        assert.match(c.file, /-r2-/);
        assert.equal(c.hash, undefined);
        assert.ok(next.approvals.some((a) => a.status === 'pending' && a.taskIds.includes(c.author)));
    }
});
test('Business gates owner tiered literal data requires an exact Human instruction and tracked test', async (t) => {
    const f = await fullFixture(t, { team: 'standard', isolated: true, business: true, atdd: true, owner: true, tiered: true });
    privateGit(f.cwd, 'init', '-q');
    const name = 'value.test.mjs', path = 'data/value.json';
    await writeFile(join(f.cwd, name), 'import test from "node:test";import assert from "node:assert";import fs from "node:fs";test("value",()=>assert.equal(fs.readFileSync("data/value.json","utf8"),"6"))');
    privateGit(f.cwd, 'add', name);
    privateGit(f.cwd, 'commit', '-qm', 'trusted');
    const input = 'pstack-data ' + path + ' = 6 via ' + name;
    await teamBatch(f, input, [{ id: 'A', prompt: input, outputFile: path }], [{ id: 'value', owner: 'A', criterion: input, file: name }]);
    const g = async () => (await f.view()).goals[0];
    await f.control((await g()).id, { action: 'decide', approvalId: (await g()).approvals[0].id, answer: 'approve' }, 'user');
    const owner = await f.started((await g()).tasks[0]);
    await f.plan(owner, path);
    const cwd = f.agents.get(owner.sessionId).session.header.cwd;
    await mkdir(join(cwd, 'data'));
    await writeFile(join(cwd, path), '6');
    const { spawnSync } = await import('node:child_process');
    f.services.tools.execute = async (request) => {
        const cmd = JSON.parse(request.calls[0].arguments).command;
        const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...cmd.includes(name) ? [name] : []], { cwd, encoding: 'utf8', env: checkProcessEnv() });
        return { results: [{ result: { isError: r.status !== 0, value: { exitCode: r.status, stdout: { text: r.stdout }, stderr: { text: r.stderr } } } }] };
    };
    await f.check(owner);
    await f.work(owner, { action: 'report', verdict: 'PASS', evidence: 'literal' });
    finishChild(f, owner);
    f.stop(owner);
    await f.sync();
    assert.equal((await g()).status, 'verified');
    assert.equal((await g()).acceptanceLevel, 'L1');
    assert.equal(await readFile(join(f.cwd, path), 'utf8'), '6');
});
test('Business gates owner locks a failing example, rejects wrong behavior and accepts an independent rerun', async (t) => {
    const { spawnSync } = await import('node:child_process');
    const f = await fullFixture(t, { team: 'standard', isolated: true, business: true, atdd: true, owner: true });
    privateGit(f.cwd, 'init', '-q');
    privateGit(f.cwd, 'commit', '--allow-empty', '-qm', 'empty');
    const g = async () => (await f.view()).goals[0];
    const results = [];
    f.services.tools.execute = async (request) => {
        const cmd = JSON.parse(request.calls[0].arguments).command;
        const file = cmd.match(/node --test --test-reporter=tap \.\/([\w.-]+\.mjs)$/)?.[1];
        const dir = request.agent.session.header.cwd;
        assert.notEqual(dir, f.cwd);
        const r = spawnSync(process.execPath, cmd.includes('node --version') ? ['--version'] : file ? ['--test', '--test-reporter=tap', file] : ['--test'], { cwd: dir, timeout: 15000, encoding: 'utf8', env: checkProcessEnv() });
        assert.notEqual(r.status, null);
        if (file)
            results.push(r.status);
        return { results: [{ result: { isError: r.status !== 0, value: { exitCode: r.status, stdout: { text: r.stdout }, stderr: { text: r.stderr } } } }] };
    };
    await teamBatch(f, 'return six', [{ id: 'A', prompt: 'return six', outputFile: 'api.mjs' }], [{ id: 'six', owner: 'A', criterion: 'n is six' }]);
    const goal = await g();
    await f.control(goal.id, { action: 'decide', approvalId: goal.approvals[0].id, answer: 'approve' }, 'user');
    const owner = await f.started((await g()).tasks[0]);
    const agent = f.agents.get(owner.sessionId);
    const file = goal.business.items[0].file;
    const write = (path, body) => writeFile(join(agent.session.header.cwd, path), body);
    await f.plan(owner, 'api.mjs');
    const body = 'import test from "node:test";import assert from "node:assert/strict";test("six",async()=>assert.equal((await import("./api.mjs")).n,6))';
    assert.match(f.tasks.writeDenial(agent.session, agent.session.header.cwd, { path: 'api.mjs' }) ?? '', /Before implementation/);
    assert.equal(f.tasks.writeDenial(agent.session, agent.session.header.cwd, { path: file }), undefined);
    await write(file, body);
    const prepare = () => f.definitions.get('pstack_check').definition.execute({ suite: 'prepare' }, { agent, signal: new AbortController().signal });
    await prepare();
    await prepare();
    assert.match(f.tasks.writeDenial(agent.session, agent.session.header.cwd, { path: file }) ?? '', /Locked example/);
    assert.equal(f.tasks.writeDenial(agent.session, agent.session.header.cwd, { path: 'api.mjs' }), undefined);
    await write('api.mjs', 'export const n=5');
    await assert.rejects(f.check(owner), /Local example failed/);
    await write(file, body.replace('n,6', 'n,5'));
    await assert.rejects(f.check(owner), /changed baseline/);
    await write(file, body);
    await write('api.mjs', 'export const n=6');
    await f.check(owner);
    await prepare();
    await f.work(owner, { action: 'report', verdict: 'PASS', evidence: 'local green' });
    finishChild(f, owner);
    f.stop(owner);
    await f.sync();
    const review = await f.started((await g()).tasks.at(-1));
    assert.equal(review.role, 'acceptance');
    assert.notEqual(review.sessionId, owner.sessionId);
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'reviewed', coverage: ['verified'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    assert.equal((await g()).status, 'verified');
    assert.deepEqual(results, [1, 1, 0, 0]);
    assert.equal(await readFile(join(f.cwd, 'api.mjs'), 'utf8'), 'export const n=6');
});
test('Business gates ATDD starts empty, locks independent red test and repairs real behavior', async (t) => {
    const { spawnSync } = await import('node:child_process');
    const f = await fullFixture(t, { team: 'standard', isolated: true, business: true, atdd: true });
    privateGit(f.cwd, 'init', '-q');
    privateGit(f.cwd, 'commit', '--allow-empty', '-qm', 'empty');
    const g = async () => (await f.view()).goals[0];
    const cwd = (job) => f.agents.get(job.sessionId).session.header.cwd;
    const approve = async () => {
        for (const a of (await g()).approvals.filter((a) => a.status === 'pending')) {
            assert.equal(a.kind, 'upgrade');
            await f.control((await g()).id, { action: 'decide', approvalId: a.id, answer: 'approve' }, 'user');
        }
    };
    const runs = [];
    f.services.tools.execute = async (request) => {
        const cmd = JSON.parse(request.calls[0].arguments).command;
        const check = cmd.match(/node --check ([\w.-]+\.mjs)/)?.[1];
        const named = cmd.match(/node --test --test-reporter=tap \.\/([\w.-]+\.mjs)$/)?.[1];
        const dir = request.agent.session.header.cwd;
        assert.notEqual(dir, f.cwd);
        const args = check ? ['--check', check] : ['--test', '--test-reporter=tap', ...named ? [named] : []];
        const r = spawnSync(process.execPath, args, { cwd: dir, timeout: 15000, encoding: 'utf8', env: checkProcessEnv() });
        assert.notEqual(r.status, null);
        if (named)
            runs.push(r.status);
        return { results: [{ result: { isError: r.status !== 0, value: { exitCode: r.status, stdout: { text: check && r.status === 0 ? 'checked' : r.stdout }, stderr: { text: r.stderr } } } }] };
    };
    async function deliver(job, file, body) {
        assert.equal(job.status, 'running');
        if (body) {
            await f.plan(job, file);
            await writeFile(join(cwd(job), file), body);
        }
        else
            await f.work(job, { action: 'register', plan: 'independent review', readFiles: [file], writeScopes: [] });
        await f.definitions.get('pstack_check').definition.execute({ suite: 'custom', script: 'node --check ' + file + ' && echo checked' }, { agent: f.agents.get(job.sessionId), signal: new AbortController().signal });
        await f.work(job, { action: 'report', verdict: 'PASS', evidence: 'independent check' });
        if (job.mode === 'standard')
            finishChild(f, job);
        f.stop(job);
        await f.sync();
    }
    const input = 'Implement double.mjs exporting twice. Given 3, when twice is called, then return 6.';
    await teamBatch(f, input, [{ id: 'A', prompt: input, outputFile: 'double.mjs' }], [{ id: 'double', owner: 'A', criterion: input }]);
    await approve();
    const [impl, author] = await Promise.all((await g()).tasks.slice(0, 2).map((x) => f.started(x)));
    const file = (await g()).business.items[0].file;
    const testBody = 'import test from "node:test"\nimport assert from "node:assert/strict"\ntest("twice",async()=>assert.equal((await import("./double.mjs")).twice(3),6))\n';
    await assert.rejects(f.plan(impl, file), /Protected/);
    await assert.rejects(f.plan(author, 'double.mjs'), /restricted/);
    await deliver(author, file, testBody);
    const qa = await f.started((await g()).tasks[2]);
    assert.equal(new Set([cwd(qa), cwd(impl), cwd(author)]).size, 3);
    await deliver(qa, file);
    await deliver(impl, 'double.mjs', 'export const twice=n=>n+1');
    const current = async () => f.started((await g()).tasks.at(-1));
    const first = await current();
    assert.equal(first.role, 'acceptance');
    await f.check(first);
    assert.equal((await g()).tasks.at(-1).businessProof.status, 'failed');
    await f.work(first, { action: 'report', verdict: 'BLOCKED', evidence: 'red' });
    f.stop(first);
    await f.sync();
    await assert.rejects(readFile(join(f.cwd, file)));
    await approve();
    const fix = await current();
    assert.equal(fix.role, 'repair');
    await assert.rejects(f.plan(fix, file), /Protected/);
    await deliver(fix, 'double.mjs', 'export const twice=n=>n*2');
    const final = await current();
    await f.check(final);
    await f.work(final, { action: 'report', verdict: 'PASS', evidence: 'green', coverage: ['verified'] });
    finishChild(f, final);
    f.stop(final);
    await f.sync();
    await f.sync();
    assert.equal((await g()).status, 'verified');
    assert.equal(await readFile(join(f.cwd, file), 'utf8'), testBody);
    assert.deepEqual(runs, [1, 1, 0]);
    await f.control((await g()).id, { action: 'revise', taskIds: [impl.id], prompt: 'Change the result to 9', business: [{ id: 'triple', owner: 'A', criterion: '3 becomes 9' }] }, 'user');
    const next = (await g()).business;
    assert.equal(next.revision, 2);
    assert.notEqual(next.items[0].file, file);
    assert.equal(next.items[0].hash, undefined);
    assert.equal(next.items[0].state, 'draft');
    await approve();
    const implementation = await f.started((await g()).tasks.find((x) => x.id === next.items[0].task));
    const writer = await f.started((await g()).tasks.find((x) => x.id === next.items[0].author));
    const newFile = next.items[0].file;
    await deliver(writer, newFile, testBody.replace(',6)', ',9)'));
    await deliver(await f.started((await g()).tasks.find((x) => x.id === next.items[0].reviewer)), newFile);
    await deliver(implementation, 'double.mjs', 'export const twice=n=>n*3');
    assert.equal(await readFile(join(f.cwd, file), 'utf8'), testBody);
    const verify = await current();
    await f.check(verify);
    await f.work(verify, { action: 'report', verdict: 'PASS', evidence: 'green', coverage: ['verified'] });
    finishChild(f, verify);
    f.stop(verify);
    await f.sync();
    await f.sync();
    assert.equal((await g()).status, 'verified');
    await assert.rejects(readFile(join(f.cwd, file)), { code: 'ENOENT' });
    for (const args of [[], [newFile]]) {
        const r = spawnSync(process.execPath, ['--test', ...args], { cwd: f.cwd, env: checkProcessEnv() });
        assert.equal(r.status, 0, r.stdout.toString().slice(-500));
    }
});
test('Business gates split independent failures and escalate unowned regressions', async (t) => {
    const f = await fullFixture(t);
    privateGit(f.cwd, 'init', '-q');
    const jobs = ['a', 'b'].map(id => ({ id, memberId: id, goalId: 'g', revision: 1, role: 'worker', status: 'completed',
        outputFile: id, writeScopes: [id], space: gitProvider.create(f.cwd) }));
    const space = gitProvider.create(f.cwd);
    for (const job of jobs)
        for (const dir of [job.space.cwd, space.cwd])
            await writeFile(join(dir, job.id), 'changed');
    const goal = { id: 'g', revision: 1, teamId: 'team', business: { items: jobs.map(t => ({ id: t.id, task: t.id, dependencies: [] })), revision: 1 } };
    const checks = jobs.map(t => ({ key: 'g/1/' + t.id, passed: false }));
    const args = [{ data: { goals: [goal], tasks: jobs } }, goal, { space, businessProof: { checks } }, jobs];
    assert.deepEqual([...routeFailures(...args).keys()].map(t => t.id).sort(), ['a', 'b']);
    await writeFile(join(space.cwd, 'b'), 'changed');
    jobs[1].writeScopes = ['elsewhere'];
    assert.equal(routeFailures(...args), undefined);
});
test('Business gates enqueue once on terminal regression, scope the repair and recover without replay', async (t) => {
    const f = await fullFixture(t, { team: 'lite', isolated: true, business: true });
    privateGit(f.cwd, 'init', '-q');
    await writeFile(join(f.cwd, 'api.test.mjs'), 'import "node:test"');
    privateGit(f.cwd, 'add', 'api.test.mjs');
    privateGit(f.cwd, 'commit', '-qm', 'seed');
    const r = await teamBatch(f, 'test repair', [{ id: 'A', prompt: 'make api', outputFile: 'api.mjs' }], [{ id: 'api', owner: 'A', criterion: 'business', file: 'api.test.mjs' }]);
    const a = await f.started(r.tasks[0]);
    await f.plan(a, 'api.mjs');
    await writeFile(join(f.agents.get(a.sessionId).session.header.cwd, 'api.mjs'), 'bad');
    await f.finish(a);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    f.services.tools.execute = async () => ({ results: [{ result: { isError: true, value: { exitCode: 1, stdout: { text: 'not ok 1 - api\n# tests 1\n# pass 0\n# fail 1\n# skipped 0\n# todo 0\n# cancelled 0' } } } }] });
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'BLOCKED', evidence: 'regression' });
    f.stop(review);
    await f.sync();
    await f.sync();
    const fix = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(fix.role, 'repair');
    assert.equal(fix.memberId, 'A');
    assert.equal(await readFile(join(f.agents.get(fix.sessionId).session.header.cwd, 'api.mjs'), 'utf8'), 'bad');
    await assert.rejects(f.plan(fix, 'unrelated'), /repair scope/);
    await assert.rejects(readFile(join(f.cwd, 'api.mjs')));
    await f.unload();
    const restored = f.make();
    await restored.list(f.root);
    await restored.list(f.root);
    const repairs = async () => (await restored.full.center('root')).goals[0].tasks.filter((x) => x.role === 'repair');
    assert.equal((await repairs()).length, 1);
    await restored.full.control('root', { action: 'cancel-goal', goalId: r.goalId });
    await restored.list(f.root);
    assert.equal((await repairs()).length, 1);
    assert.equal((await repairs())[0].status, 'cancelled');
    await assert.rejects(readFile(join(f.cwd, 'api.mjs')));
});
test('Business gates block missing evidence and baseline movement before publication', async (t) => {
    const f = await fullFixture(t, { team: 'lite', isolated: true, business: true });
    privateGit(f.cwd, 'init', '-q');
    await writeFile(join(f.cwd, 'api.test.mjs'), 'import "node:test"');
    privateGit(f.cwd, 'add', 'api.test.mjs');
    privateGit(f.cwd, 'commit', '-qm', 'seed');
    const r = await teamBatch(f, 'api', [{ id: 'A', prompt: 'build api', outputFile: 'api.mjs' }], [{ id: 'api', owner: 'A', criterion: 'business', file: 'api.test.mjs' }]);
    const a = await f.started(r.tasks[0]);
    await f.plan(a, 'api.mjs');
    await writeFile(join(f.agents.get(a.sessionId).session.header.cwd, 'api.mjs'), 'export const ok=true');
    await f.finish(a);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    f.services.tools.execute = async () => ({ results: [{ result: { isError: false, value: { exitCode: 0, stdout: { text: 'tests 1 passed' } } } }] });
    await f.check(review);
    const proof = async () => (await f.view()).goals[0].tasks.at(-1).businessProof;
    assert.equal((await proof()).status, 'blocked');
    f.services.tools.execute = async () => ({ results: [{ result: { isError: false, value: { exitCode: 0, stdout: { text: 'ok 1 - api.test.mjs\n# tests 1\n# pass 1\n# fail 0\n# skipped 0\n# todo 0\n# cancelled 0' } } } }] });
    await f.check(review);
    assert.equal((await proof()).status, 'blocked');
    f.services.tools.execute = async () => ({ results: [{ result: { isError: false, value: { exitCode: 0, stdout: { text: 'ok 1 - real case\n# tests 1\n# pass 1\n# fail 0\n# skipped 0\n# todo 0\n# cancelled 0' } } } }] });
    await f.check(review);
    assert.equal((await proof()).status, 'passed');
    await writeFile(join(f.cwd, 'user.txt'), 'change');
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'review', coverage: ['verified'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    assert.equal((await f.view()).goals[0].status, 'failed');
    await assert.rejects(readFile(join(f.cwd, 'api.mjs')));
    assert.equal(await readFile(join(f.cwd, 'user.txt'), 'utf8'), 'change');
});
test('Business gates pin tracked checks and fail closed on missing, manual, dirty or retired declarations', async (t) => {
    const f = await fullFixture(t, { team: 'lite', isolated: true, business: true });
    privateGit(f.cwd, 'init', '-q');
    await writeFile(join(f.cwd, 'contract.test.mjs'), 'import "node:test"');
    privateGit(f.cwd, 'add', 'contract.test.mjs');
    privateGit(f.cwd, 'commit', '-qm', 'seed');
    const row = { id: 'api', owner: 'A', criterion: 'API connects modules', file: 'contract.test.mjs' };
    const push = async (name, business) => {
        const r = await teamBatch(f, name, [{ id: 'A', prompt: name }], business);
        return (await f.view()).goals.find((g) => g.id === r.goalId);
    };
    const g = await push('pinned', [row]);
    assert.equal(g.business.items[0].task, g.tasks[0].id);
    assert.equal(g.business.items[0].hash.length, 64);
    assert.equal(g.business.status, 'pending');
    await f.started(g.tasks[0]);
    await f.control(g.id, { action: 'revise', taskIds: [g.tasks[0].id], prompt: 'updated', business: [{ ...row, id: 'replacement' }] }, 'user');
    const changed = (await f.view()).goals[0];
    assert.equal(changed.business.revision, 2);
    assert.equal(changed.business.items[0].id, 'replacement');
    assert.notEqual(changed.business.items[0].task, g.tasks[0].id);
    assert.equal(changed.business.status, 'pending');
    await f.started(changed.tasks.at(-1));
    await f.control(g.id, { action: 'cancel-goal' });
    assert.equal((await f.view()).goals[0].business.status, 'invalidated');
    assert.equal((await push('missing')).business.reason, 'missing');
    assert.equal((await push('manual', [{ ...row, manual: true }])).business.reason, 'manual');
    await writeFile(join(f.cwd, row.file), 'different');
    assert.equal((await push('dirty', [row])).business.reason, 'unavailable');
    await assert.rejects(push('unsafe', [{ ...row, file: '../escape.test.mjs' }]), /relative Node/);
});
test('Persistent team limits status to one snapshot per query per turn', async (t) => {
    const f = await fullFixture(t, { team: 'lite' });
    const receipt = await teamBatch(f, 'snapshot', [{ id: 'A', prompt: 'first' }]);
    const query = () => f.definitions.get('pstack_task_status').definition.execute({ timeoutSeconds: 120 }, { agent: f.root, callId: 'query' });
    assert.equal((await query()).tasks[0].id, receipt.tasks[0].id);
    await assert.rejects(query(), /Do not poll/);
    f.tasks.full.observeIntake(f.root.session, { type: 'turn/end' });
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message: { source: { kind: 'user' }, content: [{ type: 'text', text: '查看任务进度' }] } });
    assert.equal((await query()).tasks[0].id, receipt.tasks[0].id);
});
test('Persistent team serializes one owner, replays intake and automatically reuses idle sessions', async (t) => {
    const f = await fullFixture(t, { team: 'lite' });
    const submit = (key) => teamBatch(f, key, [{ id: key, memberId: 'A', prompt: key }]);
    const first = await submit('first');
    const a = await f.started(first.tasks[0]);
    const second = await submit('second');
    assert.equal(second.tasks[0].status, 'queued');
    assert.equal((await submit('second')).goalId, second.goalId);
    const b = await f.started((await teamBatch(f, 'third', [{ id: 'B', prompt: 'third' }])).tasks[0]);
    assert.notEqual(a.sessionId, b.sessionId);
    await f.plan(b, 'other');
    await f.finish(b);
    await f.plan(a, 'src');
    await f.finish(a);
    const next = await f.started(await f.tasks.get(f.root, second.tasks[0].id));
    assert.equal(next.status, 'running');
    assert.equal(next.sessionId, a.sessionId);
    assert.equal(next.generation, 1);
    assert.equal(next.queueSeq, 2);
    assert.ok(f.tasks.writeDenial(f.agents.get(next.sessionId).session, f.cwd, { path: 'src' }));
    await f.unload();
    const restored = f.make();
    const current = await restored.get(f.root, next.id);
    assert.equal(current.sessionId, a.sessionId);
    assert.equal(f.calls.filter(([k, r]) => k === 'prompt' && r.sessionId === a.sessionId).length, 2);
});
test('Persistent team rotates a missing session and preserves the queue while disabled', async (t) => {
    const f = await fullFixture(t, { team: 'lite' });
    const send = (key) => teamBatch(f, key, [{ id: 'A', prompt: key }]);
    const a = await f.started((await send('one')).tasks[0]);
    await f.plan(a, 'one');
    await f.finish(a);
    f.agents.delete(a.sessionId);
    const next = await f.started((await send('two')).tasks[0]);
    assert.notEqual(a.sessionId, next.sessionId);
    assert.equal(next.generation, 2);
    const pending = (await send('three')).tasks[0];
    await f.unload();
    f.settings.persistentTeam = 'off';
    const restored = f.make();
    await restored.cancel(f.root, next.id);
    assert.equal((await restored.get(f.root, pending.id)).status, 'queued');
});
test('Persistent team priority, cancellation, independent dispatch and no parent wake', async (t) => {
    const f = await fullFixture(t, { team: 'lite' });
    const push = (id) => teamBatch(f, id, [{ id, memberId: 'A', prompt: id }]);
    const first = await f.started((await push('one')).tasks[0]);
    const two = await push('two'), three = await push('three');
    await f.control(three.goalId, { action: 'priority', taskId: three.tasks[0].id, priority: 8 });
    assert.equal((await f.view()).goals[2].tasks[0].queuePosition, 1);
    await f.plan(first, 'one');
    await f.finish(first);
    const urgent = await f.started(await f.tasks.get(f.root, three.tasks[0].id));
    assert.equal(urgent.status, 'running');
    assert.equal((await f.tasks.get(f.root, two.tasks[0].id)).status, 'queued');
    await f.control(three.goalId, { action: 'cancel-goal' });
    await assert.rejects(f.work(urgent, { action: 'report', verdict: 'PASS', evidence: 'late' }));
    assert.ok(!f.calls.some(([k, r]) => k === 'prompt' && r.sessionId === 'root'));
});
test('Persistent team unlocks only verified references and rejects changed bytes', async (t) => {
    const f = await fullFixture(t, { team: 'lite' });
    const first = await teamBatch(f, 'produce', [{ id: 'A', prompt: 'produce', outputFile: 'contract.txt' }]);
    const a = await f.started(first.tasks[0]);
    const second = await teamBatch(f, 'consume', [{ id: 'B', prompt: 'consume', upstream: [a.id] }]);
    await f.plan(a, 'contract.txt');
    await writeFile(join(f.cwd, 'contract.txt'), 'version one');
    await f.finish(a);
    const view = await f.view();
    assert.equal(view.goals[1].tasks[0].status, 'parked');
    assert.equal(view.goals[0].tasks[0].deliveries.at(-1).state, 'submitted');
    const review = await f.started(view.goals[0].tasks.at(-1));
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'integration', coverage: ['verified'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    const b = await f.started(await f.tasks.get(f.root, second.tasks[0].id));
    assert.equal(b.status, 'running');
    assert.equal((await f.view()).goals[0].tasks[0].deliveries.at(-1).state, 'verified');
    assert.ok(!f.calls.some(([k, r]) => k === 'prompt' && r.sessionId === 'root'));
    await f.plan(b, 'other');
    await f.check(b);
    await writeFile(join(f.cwd, 'contract.txt'), 'version two');
    const rejected = await f.work(b, { action: 'report', verdict: 'PASS', evidence: 'stale' });
    assert.match(rejected.reason, /Changed prerequisite/);
});
test('Team governance releases parent before a nested request at capacity one', { timeout: 2000 }, async () => {
    const stop = new AbortController();
    const budget = createBudget({ teamGovernance: true, defaultTaskMode: 'full', taskConcurrency: 0, teamModels: 1 }, stop.signal, () => { });
    try {
        await budget.acquire('models', 'parent');
        const child = budget.acquire('models', 'child');
        budget.end('parent', true);
        await child;
        budget.end('parent');
        assert.equal(budget.saturated(), true);
        budget.end('child', true);
        await budget.acquire('models', 'parent');
        budget.end('parent', true);
    }
    finally {
        stop.abort();
    }
});
test('Team governance drains FIFO on resize, aborts waiters and backs off on saturation', async () => {
    const stop = new AbortController();
    const budget = createBudget({ teamGovernance: true, defaultTaskMode: 'full', taskConcurrency: 0, teamModels: 2, teamChecks: 1 }, stop.signal, () => { });
    budget.resize({ models: 1 });
    await budget.acquire('models', 'a');
    const b = budget.acquire('models', 'b');
    const c = budget.acquire('models', 'c');
    budget.resize({ models: 99 });
    assert.equal(budget.limits.models, 1);
    budget.resize({ models: 2 });
    await b;
    budget.throttle();
    budget.end('a');
    budget.end('b');
    assert.equal(budget.saturated(), true);
    await c;
    budget.end('c', true);
    assert.equal(budget.saturated(), false);
    await budget.acquire('checks', 'first');
    const cancel = new AbortController();
    const waiting = budget.acquire('checks', 'second', cancel.signal);
    cancel.abort();
    await assert.rejects(waiting, /cancelled/);
    budget.release('checks', 'first');
    stop.abort();
});
test('Workspace provider protects index and untracked state, forks and discards only private copies', async (t) => {
    const f = await fullFixture(t);
    privateGit(f.cwd, 'init', '-q');
    for (const name of ['a', '.env', 'scratch'])
        await writeFile(join(f.cwd, name), 'v1');
    privateGit(f.cwd, 'add', '--', 'a', '.env');
    const index = privateGit(f.cwd, 'ls-files', '-s');
    await writeFile(join(f.cwd, 'a'), 'local edit');
    const w = gitProvider.create(f.cwd);
    assert.equal(await readFile(join(w.cwd, 'a'), 'utf8'), 'local edit');
    for (const n of ['.env', 'scratch'])
        await assert.rejects(readFile(join(w.cwd, n)));
    await writeFile(join(w.cwd, 'a'), 'work');
    const child = gitProvider.fork(w);
    assert.equal(await readFile(join(child.cwd, 'a'), 'utf8'), 'work');
    assert.deepEqual(gitProvider.diff(w), ['a']);
    assert.equal(privateGit(f.cwd, 'ls-files', '-s'), index);
    assert.equal(await readFile(join(f.cwd, 'a'), 'utf8'), 'local edit');
    assert.throws(() => gitProvider.discard({ ...w, cwd: f.cwd }));
    for (const s of [child, w, w])
        gitProvider.discard(s);
});
test('Workspace provider binds worker grants and independent acceptance to separate worktrees', async (t) => {
    const f = await fullFixture(t, { team: 'lite', isolated: true });
    privateGit(f.cwd, 'init', '-q');
    const a = await f.started((await teamBatch(f, 'isolated', [{ id: 'a', prompt: 'work', outputFile: 'a' }])).tasks[0]);
    const agent = f.agents.get(a.sessionId);
    const cwd = agent.session.header.cwd;
    assert.notEqual(cwd, f.cwd);
    await f.plan(a, 'a');
    assert.ok(f.tasks.writeDenial(agent.session, f.cwd, { path: 'a' }));
    assert.equal(f.tasks.writeDenial(agent.session, cwd, { path: 'a' }), undefined);
    await writeFile(join(cwd, 'a'), 'candidate');
    f.settings.teamWorkspace = 'shared'; // rollback only affects new intake
    await f.finish(a);
    const review = await f.started((await f.view()).goals[0].tasks.at(-1));
    const other = f.agents.get(review.sessionId).session.header.cwd;
    assert.notEqual(other, cwd);
    assert.notEqual(other, f.cwd);
    assert.equal(await readFile(join(other, 'a'), 'utf8'), 'candidate');
    await assert.rejects(readFile(join(f.cwd, 'a')));
    await f.check(review);
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'integration', coverage: ['verified'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    await f.sync();
    assert.equal((await f.view()).goals[0].status, 'verified');
    assert.equal(await readFile(join(f.cwd, 'a'), 'utf8'), 'candidate');
});
test('Persistent team resumes private A after urgent A integration and cold reload, then hands off only safe experience', async (t) => {
    const f = await fullFixture(t, { team: 'lite', isolated: true });
    privateGit(f.cwd, 'init', '-q');
    const submit = async (name) => f.started((await teamBatch(f, name, [{ id: 'A', prompt: name, outputFile: name }])).tasks[0]);
    const a = await submit('first.txt');
    const cwd = (task) => f.agents.get(task.sessionId).session.header.cwd;
    await f.plan(a, 'first.txt', { key: 'tests-first' });
    await writeFile(join(cwd(a), 'first.txt'), 'original');
    await f.control(a.goalId, { action: 'pause', taskId: a.id });
    const b = await submit('urgent.txt');
    assert.notEqual(cwd(a), cwd(b));
    assert.notEqual(a.sessionId, b.sessionId);
    await f.plan(b, 'urgent.txt');
    await writeFile(join(cwd(b), 'urgent.txt'), 'urgent');
    let service = f.tasks;
    async function deliver(task) {
        await f.check(task);
        await f.work(task, { action: 'report', verdict: 'PASS', evidence: 'suite passed' });
        f.stop(task);
        await service.list(f.root);
        const g = (await service.full.center('root')).goals.find((x) => x.id === task.goalId);
        const review = await f.started(g.tasks.at(-1), service);
        await f.check(review);
        await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'integration', coverage: ['verified'] });
        finishChild(f, review);
        f.stop(review);
        await service.list(f.root);
        await service.list(f.root);
    }
    await deliver(b);
    await f.unload();
    service = f.make();
    await service.list(f.root);
    await service.full.control('root', { goalId: a.goalId, action: 'resume', taskId: a.id });
    const resumed = await f.started(await service.get(f.root, a.id), service);
    assert.equal(resumed.sessionId, a.sessionId);
    assert.equal(resumed.status, 'running');
    assert.equal(await readFile(join(cwd(resumed), 'first.txt'), 'utf8'), 'original');
    await deliver(resumed);
    assert.deepEqual((await service.full.center('root')).goals.map((g) => g.status), ['verified', 'verified']);
    assert.equal(await readFile(join(f.cwd, 'urgent.txt'), 'utf8'), 'urgent');
    assert.equal(await readFile(join(f.cwd, 'first.txt'), 'utf8'), 'original');
    await f.unload();
    f.settings.teamWorkspace = 'shared';
    service = f.tasks = f.make();
    await service.list(f.root);
    const third = await f.started((await teamBatch(f, 'third', [{ id: 'A', prompt: 'third' }])).tasks[0], service);
    assert.equal(cwd(third), f.cwd);
    assert.notEqual(third.sessionId, a.sessionId);
    const prompt = f.calls.find(([k, r]) => k === 'prompt' && r.sessionId === third.sessionId)[1].content[0].text;
    assert.match(prompt, /"technique"\s*:\s*"tests-first"/);
    assert.doesNotMatch(prompt, /first\.txt|urgent\.txt|\.pstack\/isolates/);
    assert.ok(service.writeDenial(f.agents.get(third.sessionId).session, f.cwd, { path: 'first.txt' }));
});
test('Checkpoint cold recovery and cancellation do not replay a paused write', async (t) => {
    const f = await fullFixture(t, { team: 'lite', isolated: true });
    privateGit(f.cwd, 'init', '-q');
    const a = await f.started((await teamBatch(f, 'pause', [{ id: 'A', prompt: 'one', outputFile: 'a' }])).tasks[0]);
    await f.plan(a, 'a');
    const path = join(f.agents.get(a.sessionId).session.header.cwd, 'a');
    await writeFile(path, 'first');
    await f.control(a.goalId, { action: 'pause', taskId: a.id });
    const prior = (await f.view()).goals[0].tasks[0].resumePoint;
    assert.ok(prior.snapshot);
    await f.unload();
    const restored = f.make();
    await restored.list(f.root);
    assert.deepEqual((await restored.full.center('root')).goals[0].tasks[0].resumePoint, prior);
    await restored.full.control('root', { goalId: a.goalId, action: 'cancel-goal' });
    await restored.list(f.root);
    assert.equal((await restored.get(f.root, a.id)).status, 'cancelled');
    assert.equal(await readFile(path, 'utf8'), 'first');
    assert.equal(f.calls.filter(([k, r]) => k === 'prompt' && r.sessionId === a.sessionId).length, 1);
});
for (const change of [false, true])
    test('Checkpoint waits for a user, lends the member and revalidates the private tree ' + change, async (t) => {
        const f = await fullFixture(t, { team: 'lite', isolated: true });
        privateGit(f.cwd, 'init', '-q');
        const a = await f.started((await teamBatch(f, 'question', [{ id: 'A', prompt: 'one', outputFile: 'a' }])).tasks[0]);
        await f.plan(a, 'a');
        const path = join(f.agents.get(a.sessionId).session.header.cwd, 'a');
        await writeFile(path, 'pending');
        await f.work(a, { action: 'question', question: 'Choose a product label', choices: ['one', 'two'] });
        f.stop(a);
        await f.sync();
        const g = (await f.view()).goals[0];
        assert.equal(g.tasks[0].resumePoint.session, a.sessionId);
        assert.deepEqual(g.tasks[0].resumePoint.files, ['a']);
        const b = await f.started((await teamBatch(f, 'new', [{ id: 'A', prompt: 'new' }])).tasks[0]);
        assert.notEqual(b.sessionId, a.sessionId);
        await f.control(b.goalId, { action: 'cancel-goal' });
        if (change)
            await writeFile(path, 'uncertain');
        const answer = { action: 'decide', approvalId: g.approvals[0].id, answer: 'one' };
        await f.control(a.goalId, answer, 'user');
        await assert.rejects(f.control(a.goalId, answer, 'user'), /Stale approval/);
        const prior = await f.started(await f.tasks.get(f.root, a.id));
        assert.equal(prior.status, change ? 'failed' : 'running');
        assert.equal(prior.sessionId, a.sessionId);
        assert.equal(f.calls.filter(([k, r]) => k === 'prompt' && r.sessionId === a.sessionId).length, change ? 1 : 2);
        await assert.rejects(readFile(join(f.cwd, 'a')));
    });
for (const staged of [false, true])
    test('Integration queue preserves prior deletion and index ' + staged, async (t) => {
        const f = await fullFixture(t);
        privateGit(f.cwd, 'init', '-q');
        const file = join(f.cwd, 'gone');
        await writeFile(file, 'original');
        privateGit(f.cwd, 'add', 'gone');
        privateGit(f.cwd, 'commit', '-qm', 'seed');
        await rm(file);
        if (staged)
            privateGit(f.cwd, 'add', '-u');
        const before = privateGit(f.cwd, 'ls-files', '-s');
        const space = gitProvider.create(f.cwd);
        await writeFile(join(space.cwd, 'gone'), 'replacement');
        const tree = { cwd: f.cwd, data: { team: {} } };
        const task = { role: 'acceptance', space, verdict: 'VERIFIED', report: { verdict: 'PASS' } };
        assert.throws(() => integrate(tree, task), /Protected/);
        await assert.rejects(readFile(file), { code: 'ENOENT' });
        assert.equal(privateGit(f.cwd, 'ls-files', '-s'), before);
        assert.equal(privateGit(f.cwd, 'status', '--porcelain', '--', 'gone').slice(0, 2), staged ? 'D ' : ' D');
    });
test('Checkpoint partial rollback rebuilds private index and refuses stale resume', async (t) => {
    const f = await fullFixture(t);
    privateGit(f.cwd, 'init', '-q');
    for (const name of ['a', 'b'])
        await writeFile(join(f.cwd, name), 'orig');
    privateGit(f.cwd, 'add', 'a', 'b');
    const space = gitProvider.create(f.cwd);
    for (const name of ['a', 'b'])
        await writeFile(join(space.cwd, name), 'mod');
    const tree = { cwd: f.cwd, data: { goals: [{ id: 'g', revision: 1, approvals: [] }] } };
    const task = { space, id: 't', goalId: 'g', memberId: 'A', revision: 1, generation: 1, sessionId: 's', status: 'parked', paused: true, writeScopes: ['a', 'b'] };
    checkpointTask(tree, task);
    const first = task.resumePoint.snapshot;
    await writeFile(join(space.cwd, 'a'), 'orig');
    task.paused = false;
    assert.throws(() => checkResume(tree, task), /Stale checkpoint/);
    assert.equal(task.resumePoint.consumed, undefined);
    const next = gitProvider.checkpoint(space);
    assert.notEqual(next, first);
    assert.equal(privateGit(space.cwd, 'show', next + ':a'), 'orig');
    assert.equal(privateGit(space.cwd, 'show', next + ':b'), 'mod');
    assert.equal(privateGit(space.cwd, 'show', first + ':a'), 'mod');
    assert.equal(gitProvider.checkpoint(space), next);
    await writeFile(join(space.cwd, 'b'), 'orig');
    assert.equal(gitProvider.checkpoint(space), space.base);
    assert.equal(privateGit(space.cwd, 'show', ':b'), 'orig');
});
test('Integration queue combines disjoint edits, rejects conflicts and protects dirty targets', async (t) => {
    const f = await fullFixture(t);
    privateGit(f.cwd, 'init', '-q');
    const file = join(f.cwd, 'x');
    const original = 'top\n1\n2\n3\n4\n5\n6\nbottom\n';
    await writeFile(file, original);
    privateGit(f.cwd, 'add', 'x');
    privateGit(f.cwd, 'commit', '-qm', 'seed');
    const [a, b, c] = [1, 2, 3].map(() => gitProvider.create(f.cwd));
    await writeFile(join(a.cwd, 'x'), original.replace('top', 'A'));
    await writeFile(join(b.cwd, 'x'), original.replace('bottom', 'B'));
    gitProvider.merge(c, a, ['x']);
    gitProvider.merge(c, b, ['x']);
    assert.equal(await readFile(join(c.cwd, 'x'), 'utf8'), original.replace('top', 'A').replace('bottom', 'B'));
    await writeFile(join(b.cwd, 'x'), original.replace('top', 'C'));
    assert.throws(() => gitProvider.merge(c, b, ['x']), /conflict/);
    const tree = { cwd: f.cwd, data: { team: {} } };
    const task = { role: 'acceptance', space: c, verdict: 'ISSUES', report: { verdict: 'PASS' } };
    assert.throws(() => integrate(tree, task), /review required/);
    await writeFile(file, 'user edit');
    task.verdict = 'VERIFIED';
    assert.throws(() => integrate(tree, task), /base advanced/);
    assert.equal(await readFile(file, 'utf8'), 'user edit');
    await writeFile(file, original);
    assert.deepEqual(integrate(tree, task), ['x']);
    assert.deepEqual(integrate(tree, task), ['x']);
    assert.equal(await readFile(file, 'utf8'), original.replace('top', 'A').replace('bottom', 'B'));
    const next = gitProvider.create(f.cwd);
    await writeFile(join(next.cwd, 'x'), 'later');
    const second = { ...task, space: next };
    delete second.integrated;
    assert.throws(() => integrate({ ...tree, data: { ...tree.data, team: { ...tree.data.team, managed: {} } } }, second), /Protected user/);
});
for (const edit of [false, true])
    test('Integration queue restores interrupted publication unless externally edited ' + edit, async (t) => {
        const f = await fullFixture(t);
        privateGit(f.cwd, 'init', '-q');
        await writeFile(join(f.cwd, 'a'), 'old');
        privateGit(f.cwd, 'add', 'a');
        privateGit(f.cwd, 'commit', '-qm', 'base');
        const space = gitProvider.create(f.cwd);
        for (const path of ['a', 'b'])
            await writeFile(join(space.cwd, path), 'new');
        const tree = { cwd: f.cwd, data: { team: {} } };
        const review = { id: 'review', role: 'acceptance', space, verdict: 'VERIFIED', report: { verdict: 'PASS' } };
        const prior = structuredClone(review);
        integrate(tree, review);
        assert.equal(recoverPublication(tree, review), false);
        if (edit) {
            await writeFile(join(f.cwd, 'a'), 'external');
            assert.throws(() => recoverPublication(tree, prior), /externally/);
            assert.equal(await readFile(join(f.cwd, 'a'), 'utf8'), 'external');
            assert.equal(await readFile(join(f.cwd, 'b'), 'utf8'), 'new');
        }
        else {
            assert.ok(recoverPublication(tree, prior));
            assert.equal(recoverPublication(tree, prior), false);
            assert.equal(await readFile(join(f.cwd, 'a'), 'utf8'), 'old');
            await assert.rejects(readFile(join(f.cwd, 'b')), { code: 'ENOENT' });
        }
    });
test('Integration queue rolls back the first file when staging the next fails', async (t) => {
    const f = await fullFixture(t);
    privateGit(f.cwd, 'init', '-q');
    await writeFile(join(f.cwd, 'a'), 'base');
    privateGit(f.cwd, 'add', 'a');
    privateGit(f.cwd, 'commit', '-qm', 'seed');
    const space = gitProvider.create(f.cwd);
    await writeFile(join(space.cwd, 'a'), 'one');
    await writeFile(join(space.cwd, 'b'), 'two');
    await writeFile(join(space.cwd, '..', 'next-1'), 'collision');
    const tree = { cwd: f.cwd, data: { team: {} } };
    const review = { role: 'acceptance', space, verdict: 'VERIFIED', report: { verdict: 'PASS' } };
    assert.throws(() => integrate(tree, review), /EEXIST/);
    assert.equal(await readFile(join(f.cwd, 'a'), 'utf8'), 'base');
    await assert.rejects(readFile(join(f.cwd, 'b')));
    assert.equal(review.integrated, undefined);
});
test('Team decision keeps independent work live and does not guess a changed choice set', async (t) => {
    const f = await fullFixture(t, { team: 'lite', isolated: true, concurrency: 1 });
    privateGit(f.cwd, 'init', '-q');
    const batch = await teamBatch(f, 'product', ['a', 'b', 'c'].map(id => ({ id, memberId: 'A', prompt: id })));
    const a = await f.started(batch.tasks[0]);
    const ask = { action: 'question', question: 'Choose label\r\nfor display', choices: ['blue', 'green'] };
    await f.work(a, ask);
    f.stop(a);
    await f.sync();
    const b = await f.started(await f.tasks.get(f.root, batch.tasks[1].id));
    assert.equal(b.status, 'running');
    assert.notEqual(b.sessionId, a.sessionId);
    await f.work(b, { ...ask, question: 'Choose label\nfor display', choices: ['green', 'blue'] });
    f.stop(b);
    await f.sync();
    const c = await f.started(await f.tasks.get(f.root, batch.tasks[2].id));
    assert.equal(c.status, 'running');
    await f.plan(c, 'independent');
    await writeFile(join(f.agents.get(c.sessionId).session.header.cwd, 'independent'), 'ready');
    await f.finish(c);
    const goal = (await f.view()).goals[0];
    assert.equal(goal.tasks[2].status, 'completed');
    assert.equal(goal.approvals.length, 2);
    assert.ok(goal.approvals.every((x) => x.status === 'pending' && x.authority === 'user'));
    await f.control(batch.goalId, { action: 'cancel-goal' });
});
test('Team decision shares an exact product answer only for this revision and never upgrades permission', async (t) => {
    const f = await fullFixture(t, { team: 'lite' });
    const r = await teamBatch(f, 'decisions', ['a', 'b', 'c'].map(id => ({ id, prompt: id })));
    const [a, b, c] = await Promise.all(r.tasks.map((j) => f.started(j)));
    const question = { action: 'question', question: 'Which product\r\nlabel?', choices: ['blue', 'green'] };
    await f.work(a, question);
    await f.work(b, { ...question, question: 'Which product\nlabel?' });
    f.stop(a);
    f.stop(b);
    await f.sync();
    const goal = (await f.view()).goals[0];
    assert.equal(goal.approvals.length, 1);
    const decide = { action: 'decide', approvalId: goal.approvals[0].id, answer: 'green' };
    await assert.rejects(f.control(r.goalId, decide, 'parent'), /User approval/);
    await f.control(r.goalId, decide, 'user');
    await f.plan(c, 'src', { key: 'tests-first' });
    const reuse = await f.work(c, { ...question, question: 'Which product\nlabel?' });
    assert.equal(reuse.decision.answer, 'green');
    await f.work(c, { action: 'upgrade', question: question.question, choices: question.choices });
    const view = (await f.view()).goals[0];
    assert.equal(view.approvals.at(-1).status, 'pending');
    assert.deepEqual(view.decisions.map((d) => d.source), ['user', 'worker']);
    await f.control(r.goalId, { action: 'cancel-goal' });
    assert.ok((await f.view()).goals[0].decisions.every((d) => d.invalidatedAt));
});
test('Speculative text candidates require a fresh user answer, obey limits and leave original bytes untouched', async (t) => {
    const f = await fullFixture(t);
    privateGit(f.cwd, 'init', '-q');
    const space = gitProvider.create(f.cwd);
    await writeFile(join(space.cwd, 'label.txt'), 'pending');
    const job = { id: 'task', memberId: 'a', revision: 1, goalId: 'g', outputFile: 'label.txt', role: 'worker', mode: 'standard',
        space, granted: true, writeScopes: ['label.txt'], status: 'running' };
    const goal = { id: 'g', revision: 1, approvals: [{ id: 'u', kind: 'upgrade', taskIds: ['task'], revision: 1, status: 'answered' },
            { id: 'q', kind: 'question', taskIds: ['task'], revision: 1, status: 'pending' }] };
    const tree = { data: { tasks: [job], goals: [goal], team: { speculation: 0 } } };
    const choices = ['yes', 'no'], options = choices.map(choice => ({ choice, find: 'pending', replace: choice }));
    const propose = () => planOptions(tree, job, goal, options, choices);
    assert.throws(propose, /not authorized/);
    tree.data.team.speculation = 1;
    assert.throws(propose, /not authorized/);
    tree.data.team.speculation = 2;
    job.proposal = { ...propose(), approval: 'q' };
    job.status = 'parked';
    job.granted = false;
    Object.assign(job, { resumePoint: {} });
    reconcileOptions(tree, job);
    const branches = job.proposal.branches;
    assert.equal(branches.length, 2);
    assert.equal(job.proposal.selected, undefined);
    assert.equal(await readFile(join(branches[0].space.cwd, 'label.txt'), 'utf8'), 'yes');
    goal.approvals[1].status = 'answered';
    job.answer = { question: 'label', actor: 'user', answer: 'no' };
    reconcileOptions(tree, job);
    assert.equal(job.proposal.status, 'confirmed');
    assert.equal(job.proposal.selected?.choice, 'no');
    for (const b of branches)
        await assert.rejects(readFile(join(b.space.cwd, 'label.txt')));
    assert.equal(await readFile(join(space.cwd, 'label.txt'), 'utf8'), 'pending');
});
test('Team wait closes reasons at switch and terminal persistence', () => {
    const data = { team: { enabled: true }, goals: [{ id: 'g', approvals: [{ id: 'u', kind: 'upgrade', status: 'pending' }] }] };
    const job = { goalId: 'g', status: 'parked', approvalId: 'u' };
    trackWait(data, job, 10);
    delete job.approvalId;
    job.waitCause = 'file';
    trackWait(data, job, 20);
    trackWait(data, job, 25);
    job.status = 'failed';
    trackWait(data, job, 40);
    assert.deepEqual(job.waits, [{ reason: 'upgrade', start: 10, end: 20 }, { reason: 'file', start: 20, end: 40 }]);
});
test('Elastic idle timers preserve a warm floor and never sleep an active owner', () => {
    const members = ['a', 'b', 'c'].map(id => ({ id, generation: 1, sessionId: id, idleSince: 10, sleeping: false, current: id === 'c' ? 'job' : undefined }));
    const data = { team: { elastic: { min: 1, max: 3, idleMs: 300000 }, members } };
    assert.equal(sleepIdle(data, 300009), false);
    assert.equal(sleepIdle(data, 300010), true);
    assert.deepEqual(members.map(m => m.sleeping), [true, true, false]);
    assert.equal(sleepIdle(data, 300011), false);
});
test('Elastic members expand only for ready work and respect the active ceiling', async (t) => {
    const f = await fullFixture(t, { team: 'standard', elastic: true, maxWorkers: 2, concurrency: 5 });
    const r = await teamBatch(f, 'burst', ['a', 'b', 'c'].map(id => ({ id, prompt: id, readOnly: true })));
    await f.sync();
    await f.sync();
    const jobs = await Promise.all(r.tasks.map((j) => f.tasks.get(f.root, j.id)));
    assert.equal(jobs.filter(j => j.status === 'queued').length, 1);
    assert.equal(new Set(jobs.filter(j => j.sessionId).map(j => j.sessionId)).size, 2);
    assert.equal((await f.view()).team.elastic.max, 2);
    assert.equal((await f.view()).team.members.length, 2);
    assert.equal((await f.view()).goals[0].tasks[2].pool.preferred, 'c');
});
test('Shared pool claims once without taking a busy identity or migrating a bound job', async (t) => {
    const f = await fullFixture(t, { team: 'lite', concurrency: 3 });
    const send = (id, memberId, reassignable = false) => teamBatch(f, id, [{ id, memberId, reassignable, prompt: id }]);
    const a = await f.started((await send('one', 'A')).tasks[0]);
    const b = await f.started((await send('two', 'B')).tasks[0]);
    const bound = await send('bound', 'A');
    const pooled = await send('pool', 'A', true);
    assert.equal(pooled.tasks[0].status, 'queued');
    await f.plan(b, 'two');
    await f.finish(b);
    await Promise.all([f.sync(), f.sync()]);
    const claimed = await f.started(await f.tasks.get(f.root, pooled.tasks[0].id));
    assert.equal(claimed.memberId, 'B');
    assert.equal(claimed.sessionId, b.sessionId);
    assert.notEqual(claimed.sessionId, a.sessionId);
    assert.equal((await f.tasks.get(f.root, bound.tasks[0].id)).status, 'queued');
    assert.equal((await f.view()).goals.at(-1).tasks[0].pool.preferred, 'A');
    assert.equal(f.calls.filter(([k, r]) => k === 'prompt' && r.sessionId === b.sessionId).length, 2);
    await assert.rejects(teamBatch(f, 'bad', [{ id: 'x', prompt: 'bad', reassignable: true, reuseTaskId: a.id }]), /bound worker/);
});
test('Persistent team priority order 1 3 2 4 keeps the actual owner and isolated event ranges', async (t) => {
    const f = await fullFixture(t, { team: 'lite' });
    const ids = [];
    for (const id of ['one', 'two', 'three', 'four']) {
        const r = await teamBatch(f, id, [{ id, memberId: 'A', prompt: id, priority: id === 'three' ? 8 : 0 }]);
        ids.push(r.tasks[0].id);
    }
    const sessions = new Set();
    for (const i of [0, 2, 1, 3]) {
        const job = await f.started(await f.tasks.get(f.root, ids[i]));
        assert.equal(job.status, 'running');
        sessions.add(job.sessionId);
        await f.plan(job, job.id);
        await f.finish(job);
    }
    assert.equal(sessions.size, 1);
    assert.equal(f.calls.filter(([k, r]) => k === 'prompt' && sessions.has(r.sessionId)).length, 4);
});
for (const cause of ['cancel', 'rewrite'])
    test('Persistent team invalidates verified descendants on ' + cause, async (t) => {
        const f = await fullFixture(t, { team: 'lite' });
        const deliver = async (id, upstream) => {
            const receipt = await teamBatch(f, id, [{ id, prompt: id, outputFile: id, upstream }]);
            await f.sync();
            const job = await f.started(await f.tasks.get(f.root, receipt.tasks[0].id));
            await f.plan(job, id);
            await writeFile(join(f.cwd, id), id);
            await f.finish(job);
            const review = await f.started((await f.view()).goals.at(-1).tasks.at(-1));
            await f.check(review);
            await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'integration', coverage: ['verified'] });
            finishChild(f, review);
            f.stop(review);
            await f.sync();
            return job;
        };
        const first = await deliver('producer', []);
        const second = await deliver('consumer', [first.id]);
        await deliver('downstream', [second.id]);
        assert.deepEqual((await f.view()).goals.map((g) => g.status), ['verified', 'verified', 'verified']);
        if (cause === 'cancel')
            await f.control(first.goalId, { action: 'cancel-goal' });
        else
            await writeFile(join(f.cwd, 'producer'), 'changed externally');
        await f.sync();
        await f.sync();
        assert.deepEqual((await f.view()).goals.map((g) => g.status), [cause === 'cancel' ? 'cancelled' : 'failed', 'failed', 'failed']);
        if (cause === 'rewrite')
            assert.equal(await readFile(join(f.cwd, 'producer'), 'utf8'), 'changed externally');
        assert.equal(await readFile(join(f.cwd, 'downstream'), 'utf8'), 'downstream');
    });
test('Persistent team rejects invalid subscriptions and never grants Lite on Standard rejection', async (t) => {
    const f = await fullFixture(t, { team: 'standard' });
    await assert.rejects(teamBatch(f, 'future', [{ id: 'a', prompt: 'a', upstream: ['task-9'] }]), /earlier team output/);
    const r = await teamBatch(f, 'build', [{ id: 'A', prompt: 'build', requiredMode: 'lite' }]);
    const approval = (await f.view()).goals[0].approvals[0];
    await f.control(r.goalId, { action: 'decide', answer: 'reject', approvalId: approval.id }, 'user');
    assert.equal((await f.tasks.get(f.root, r.tasks[0].id)).status, 'failed');
    assert.ok(!f.calls.some(([name]) => name === 'prompt'));
});
test('Persistent team keeps a possibly admitted launch exclusive until reconciliation', async (t) => {
    const f = await fullFixture(t, { team: 'lite' });
    const controller = f.services.sessionController, prompt = controller.prompt;
    controller.prompt = async (request) => {
        await prompt(request);
        throw Error('transport closed after admission');
    };
    const a = await teamBatch(f, 'create', [{ id: 'A', prompt: 'create' }]);
    const running = await f.started(a.tasks[0]);
    assert.equal(running.status, 'running');
    const b = await teamBatch(f, 'later', [{ id: 'A', prompt: 'later' }]);
    assert.equal(b.tasks[0].status, 'queued');
    await f.unload();
    const restored = f.make();
    assert.equal((await restored.get(f.root, running.id)).status, 'running');
    assert.equal((await restored.get(f.root, b.tasks[0].id)).status, 'queued');
    assert.equal(f.calls.filter(([name]) => name === 'prompt').length, 1);
});
test('Persistent team safely hands off an explicitly paused owner and rechecks before resuming', async (t) => {
    const f = await fullFixture(t, { team: 'lite' });
    const first = await f.started((await teamBatch(f, 'one', [{ id: 'A', prompt: 'one' }])).tasks[0]);
    await f.plan(first, 'src');
    await f.control(first.goalId, { action: 'pause', taskId: first.id });
    const prior = f.agents.get(first.sessionId).session;
    assert.ok(f.tasks.writeDenial(prior, f.cwd, { path: 'src' }));
    const urgent = await f.started((await teamBatch(f, 'two', [{ id: 'A', prompt: 'two', priority: 10 }])).tasks[0]);
    assert.equal(urgent.status, 'running');
    assert.notEqual(urgent.sessionId, first.sessionId);
    await f.control(first.goalId, { action: 'resume', taskId: first.id });
    assert.equal((await f.tasks.get(f.root, first.id)).status, 'parked');
    await f.plan(urgent, 'other');
    await f.finish(urgent);
    const resumed = await f.started(await f.tasks.get(f.root, first.id));
    assert.equal(resumed.sessionId, first.sessionId);
    assert.equal(resumed.status, 'running');
    assert.ok(resumed.generation > urgent.generation);
    assert.ok(f.tasks.writeDenial(f.agents.get(urgent.sessionId).session, f.cwd, { path: 'other' }));
});
async function dispatchBatch(f, tasks, requirement = '') {
    const message = { source: { kind: 'user' }, content: [{ type: 'text', text: '并行派独立任务，按阶段交付 ' + requirement }] };
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
    return f.definitions.get('pstack_task_parallel').definition.execute({ tasks }, { agent: f.root, callId: 'stages' });
}
test('A declared checkpoint needs saved bytes before the FIFO opens, and a normal delivery cannot park', async (t) => {
    const f = await fullFixture(t);
    const outputFile = 'shared.txt';
    await writeFile(join(f.cwd, outputFile), 'old');
    const receipt = await dispatchBatch(f, [
        { id: 'owner', prompt: 'Save', holdFile: outputFile },
        { id: 'waiter', prompt: 'Extend', outputFile },
        { id: 'audit', prompt: 'Inspect', readOnly: true },
    ]);
    const [first, waiter, audit] = receipt.tasks;
    const owner = await f.started(first);
    assert.equal(waiter.status, 'parked');
    const reader = await f.started(audit);
    assert.equal((await f.work(reader, { action: 'checkpoint', evidence: 'delayed' })).accepted, false);
    await f.plan(owner, outputFile);
    const checkpoint = { action: 'checkpoint', evidence: 'saved' };
    assert.equal((await f.work(owner, checkpoint)).accepted, false);
    await writeFile(join(f.cwd, outputFile), 'new');
    const saved = await f.work(owner, checkpoint);
    assert.equal(saved.checkpoint.hold, true);
    f.stop(owner);
    await f.sync();
    const blocked = await f.tasks.get(f.root, waiter.id);
    assert.equal(blocked.sessionId, undefined);
    assert.equal(blocked.phase, 'resources');
    assert.deepEqual(blocked.blockers, [owner.id]);
    await f.control(receipt.goalId, { action: 'release', taskId: owner.id });
    const granted = await f.started(f.tasks.get(f.root, waiter.id));
    assert.deepEqual(granted.held, [outputFile]);
    await f.plan(granted, outputFile);
    await f.checkTask(granted);
    assert.equal((await f.work(granted, { action: 'report', verdict: 'PASS', evidence: 'unchanged' })).accepted, false);
    await writeFile(join(f.cwd, outputFile), 'newer');
    await f.finishTask(granted);
    assert.equal((await f.tasks.get(f.root, waiter.id)).status, 'completed');
});
test('Only a real requested nonzero exit stops a job. A new attempt unblocks its dependents', async (t) => {
    const f = await fullFixture(t);
    const receipt = await dispatchBatch(f, [
        { id: 'validator', prompt: 'Run a negative check', stopOnExit: 1 },
        { id: 'consumer', prompt: 'Publish', dependencies: ['validator'] },
    ]);
    const worker = await f.started(receipt.tasks[0]);
    const check = () => f.definitions.get('pstack_check').definition.execute({ suite: 'custom', script: 'node verify.mjs' }, { agent: f.agents.get(worker.sessionId), signal: new AbortController().signal });
    let exitCode = 0;
    f.services.tools.execute = async () => ({ results: [{ result: { isError: false, value: { exitCode, stdout: { text: 'exit code: 1' } } } }] });
    assert.equal((await check()).stopped, undefined);
    exitCode = 1;
    assert.equal((await check()).stopped, true);
    f.stop(worker);
    await f.sync();
    assert.equal((await f.tasks.get(f.root, worker.id)).status, 'failed');
    assert.equal((await f.tasks.get(f.root, receipt.tasks[1].id)).sessionId, undefined);
    await f.control(receipt.goalId, { action: 'retry', taskId: worker.id, prompt: 'Check valid input' });
    const result = await f.started(f.tasks.get(f.root, 'task-3'));
    assert.equal(result.status, 'running');
    f.services.tools.execute = async () => ({ results: [{ result: { isError: false, value: { exitCode: 0, stdout: { text: 'tests 1 passed' } } } }] });
    await f.finishTask(result);
    assert.equal((await f.started(f.tasks.get(f.root, receipt.tasks[1].id))).status, 'running');
});
test('Parallel output declarations cannot bypass path or role constraints', async (t) => {
    const f = await fullFixture(t);
    const job = { id: 'writer', prompt: 'edit' };
    await assert.rejects(dispatchBatch(f, [{ ...job, outputFile: '../escape' }]), /relative paths/);
    await assert.rejects(dispatchBatch(f, [{ ...job, holdFile: 'x', readOnly: true }]), /writable/);
    await assert.rejects(dispatchBatch(f, [{ ...job, stopOnExit: 0 }]), /nonzero/);
    assert.equal((await f.view()).goals.length, 0);
});
test('A handoff keeps the queued session and prevents an accidental replacement', async (t) => {
    const f = await fullFixture(t);
    const { a, c, goal } = await coordinated(f);
    const resumed = await f.control(goal, { action: 'resume', taskId: c.id });
    assert.equal(resumed.status, 'parked');
    await assert.rejects(f.control(goal, { action: 'revise', taskIds: [c.id], prompt: 'wake' }), /Live job retained/);
    await f.control(goal, { action: 'release', taskId: a.id });
    assert.equal((await f.started(f.tasks.get(f.root, c.id))).sessionId, c.sessionId);
});
test('A direct worker can continue after quiet preparation, never after a write', async (t) => {
    for (const name of ['read', 'edit']) {
        const f = await fullFixture(t);
        const batch = await dispatchBatch(f, [{ id: 'editor', prompt: 'Update a module' }]);
        const task = await f.started(batch.tasks[0]);
        await f.plan(task, 'module');
        const session = f.agents.get(task.sessionId).session;
        session.append('turn/start', {});
        session.append('tool/call', { callId: 'call', name });
        session.append('tool/result', { message: { toolCallId: 'call', content: [] } });
        session.append('turn/end', { reason: { kind: 'completed' } });
        f.states.get(task.sessionId).running = false;
        await f.sync();
        const current = await f.tasks.get(f.root, task.id);
        if (name === 'edit')
            assert.equal(current.status, 'failed');
        else {
            assert.equal((await f.started(current)).sessionId, task.sessionId);
            assert.match(f.calls.filter(([key]) => key === 'prompt').at(-1)?.[1].content[0].text, /No delivery was recorded/);
        }
    }
});
test('Independent acceptance sees the host timeline for direct workers', async (t) => {
    const f = await fullFixture(t);
    const { tasks } = await dispatchBatch(f, [{ id: 'one', prompt: 'Create a document' }, { id: 'two', prompt: 'Create a module' }], '使用 L2 标准验收');
    const a = await f.started(tasks[0]), b = await f.started(tasks[1]);
    await f.plan(a, 'document');
    await f.plan(b, 'module');
    await f.finish(a);
    await f.finish(b);
    const reviewer = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.equal(reviewer.role, 'acceptance');
    const brief = f.calls.find(([name, input]) => name === 'prompt' && input.sessionId === reviewer.sessionId)?.[1].content[0].text;
    assert.match(brief, /"hostEvents":/);
    assert.match(brief, /"job":"one"/);
    assert.match(brief, /"job":"two"/);
    assert.match(brief, /"slots":\{"transitions":/);
});
test('Full recovery retains a completed read-only check once across an interrupted verification', async (t) => {
    const f = await fullFixture(t);
    const receipt = await dispatchBatch(f, [{ id: 'read', prompt: 'Inspect', readOnly: true }]);
    const worker = await f.started(receipt.tasks[0]);
    await f.check(worker);
    const session = f.agents.get(worker.sessionId).session;
    const interrupt = async () => {
        session.append('assistant/message', { message: { content: [] } });
        session.append('turn/end', { reason: { kind: 'max-tokens' } });
        f.states.get(worker.sessionId).running = false;
        await f.sync();
    };
    await interrupt();
    const resumed = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(resumed.sessionId, worker.sessionId);
    assert.equal(resumed.checks.length, 1);
    assert.match(f.calls.filter(([name]) => name === 'prompt').at(-1)?.[1].content[0].text, /Resume interrupted delivery once/);
    await interrupt();
    assert.equal((await f.view()).goals[0].tasks[0].status, 'failed');
});
test('Full cancelling a queued writer preserves the next original waiter and the held file digest', async (t) => {
    const f = await fullFixture(t);
    const outputFile = 'handoff.txt';
    const receipt = await dispatchBatch(f, [
        { id: 'A', prompt: 'Save', holdFile: outputFile },
        { id: 'C', prompt: 'Extend', outputFile },
        { id: 'D', prompt: 'Take over', outputFile, afterCheckpoint: 'C' },
    ]);
    const [first, c, d] = receipt.tasks;
    const owner = await f.started(first);
    await f.plan(owner, outputFile);
    await writeFile(join(f.cwd, outputFile), 'saved');
    await f.work(owner, { action: 'checkpoint', evidence: 'saved', hold: true });
    f.stop(owner);
    await f.sync();
    await f.control(receipt.goalId, { action: 'cancel', taskId: c.id });
    const waiting = await f.tasks.get(f.root, d.id);
    assert.equal(waiting.status, 'parked');
    assert.deepEqual(waiting.blockers, [owner.id]);
    await f.control(receipt.goalId, { action: 'cancel', taskId: owner.id });
    const next = await f.started(f.tasks.get(f.root, d.id));
    assert.equal(next.id, d.id);
    assert.deepEqual(next.held, [outputFile]);
    const snapshot = (await f.view()).goals[0].tasks[0].cancellationSnapshot;
    assert.match(snapshot.digest, /^[0-9a-f]{64}$/);
    await writeFile(join(f.cwd, outputFile), 'changed');
    assert.deepEqual((await f.view()).goals[0].tasks[0].cancellationSnapshot, snapshot);
});
test('An empty parallel checkpoint summary gets one compact redelivery without restarting workers', async (t) => {
    const f = await fullFixture(t);
    const receipt = await dispatchBatch(f, [{ id: 'A', prompt: 'Save', holdFile: 'draft.txt' }]);
    const owner = await f.started(receipt.tasks[0]);
    await f.plan(owner, 'draft.txt');
    await writeFile(join(f.cwd, 'draft.txt'), 'saved');
    await f.work(owner, { action: 'checkpoint', evidence: 'saved', hold: true });
    f.stop(owner);
    await f.sync();
    const summaries = () => f.calls.filter(([kind, req]) => kind === 'prompt' && req.sessionId === 'root');
    const respond = async (rpcId) => {
        const session = f.root.session;
        for (const [type, data] of [
            ['user/message', { source: { kind: 'user', rpcId }, content: [{ type: 'text', text: '[pstack-result] checkpoint' }] }],
            ['assistant/message', { message: { content: [] } }],
            ['turn/end', { reason: { kind: 'completed' } }],
        ]) {
            session.append(type, data);
            f.ctx.hooks.get('session/event')(session, { type, data });
        }
        f.states.get('root').running = false;
        await f.sync();
    };
    const first = await waitForFull(f, g => g.stageNotified);
    await respond(first);
    const second = await waitForFull(f, g => g.stageNotified !== first && g.stageNotified);
    assert.equal(second, first + '/redeliver');
    await respond(second);
    assert.equal(summaries().length, 2);
    assert.equal((await f.view()).goals[0].tasks.length, 1);
});
test('Full board parks a member until addressed and resumes the same session once', async (t) => {
    const f = await fullFixture(t);
    const { tasks } = await dispatchBatch(f, ['A', 'B'].map(id => ({ id, prompt: 'Review', readOnly: true })));
    const a = await f.started(tasks[0]), b = await f.started(tasks[1]);
    const post = { action: 'post', revision: 1, kind: 'contract', key: 'api', to: [a.id], message: 'Use cents' };
    await assert.rejects(f.work(b, { ...post, revision: 2 }), /stale/);
    await assert.rejects(f.work(b, { ...post, to: ['unknown'] }), /live peer/);
    await assert.rejects(f.work(b, { ...post, message: 'password=hidden' }), /sensitive/);
    await f.work(a, { action: 'wait-message', revision: 1, to: [b.id] });
    f.stop(a);
    await f.sync();
    assert.equal((await f.tasks.get(f.root, a.id)).status, 'parked');
    await assert.rejects(f.work(b, { action: 'wait-message', revision: 1, to: [a.id] }), /Circular/);
    await f.work(b, post);
    assert.equal((await f.work(b, post)).duplicate, true);
    await f.sync();
    const resumed = await waitForFull(f, g => g.tasks[0].status === 'running' && g.tasks[0]);
    assert.equal(resumed.sessionId, a.sessionId);
    const inbox = { action: 'inbox', revision: 1 };
    assert.equal((await f.work(a, inbox)).messages[0].message, post.message);
    assert.deepEqual((await f.work(a, inbox)).messages, []);
    await f.work(b, { ...post, key: 'second' });
    assert.equal((await f.work(a, { action: 'wait-message', revision: 1, to: [b.id] })).messages[0].seq, 2);
    assert.equal(f.calls.filter(([k, r]) => k === 'prompt' && r.sessionId === a.sessionId).length, 2);
});
test('Full member controls require user revision, idle session and authorized model, preserve handoff', async (t) => {
    const f = await fullFixture(t);
    const { tasks } = await dispatchBatch(f, [{ id: 'A', prompt: 'Review', readOnly: true }]);
    const a = await f.started(tasks[0]);
    const goalId = (await f.view()).goals[0].id;
    const act = (fields) => f.tasks.full.centerControl('root', { goalId, revision: 1, ...fields });
    const add = { action: 'add-member', member: 'B', prompt: 'Inspect' };
    await assert.rejects(act({ ...add, revision: 2 }), /Stale/);
    await act(add);
    await assert.rejects(act(add), /Duplicate/);
    Object.assign(f.settings.stageLimits, { modelCalls: 1 });
    f.agents.get(a.sessionId).session.append('assistant/message', { usage: { totalTokens: 1 } });
    const change = { action: 'switch-model', taskId: a.id, model: 'p/new' };
    await assert.rejects(act(change), /Pause/);
    await act({ action: 'pause', taskId: a.id });
    await assert.rejects(act(change), /authorized/);
    let selected = { provider: 'p', model: 'old' };
    f.services.subagentModelSelection = { allowedRoutes: () => [{ provider: 'p', model: 'new' }] };
    f.services.llm = { resolveModelInfo: async () => ({ supportsTools: true }) };
    f.agents.get(a.sessionId).model = { current: () => selected, select: (route) => { selected = route; } };
    f.states.get(a.sessionId).running = true;
    await assert.rejects(act(change), /busy/);
    f.states.get(a.sessionId).running = false;
    f.services.llm = { resolveModelInfo: async () => ({ supportsTools: false }) };
    await assert.rejects(act(change), /Incompatible/);
    f.services.llm = { resolveModelInfo: async () => ({ supportsTools: true }) };
    const model = f.agents.get(a.sessionId).model;
    const originalSelect = model.select;
    model.select = () => { };
    await assert.rejects(act(change), /未应用/);
    assert.equal(selected.model, 'old');
    model.select = originalSelect;
    await act(change);
    assert.equal(selected.model, 'new');
    assert.equal((await f.view()).goals[0].tasks[0].sessionId, a.sessionId);
    await act({ action: 'replace-member', taskId: a.id });
    const goal = (await f.view()).goals[0];
    assert.equal(goal.revision, 2);
    const next = goal.tasks.find((task) => task.job === 'A' && task.revision === 2);
    assert.ok(next && next.id !== a.id);
    assert.notEqual((await f.started(next.id)).sessionId, a.sessionId);
});
test('Slot checkpoints reserve capacity without file locks or artificial dependencies', async (t) => {
    const f = await fullFixture(t, { concurrency: 2 });
    const batch = await dispatchBatch(f, ['north', 'south', 'west', 'east'].map((id, i) => ({ id, prompt: 'Inspect inputs', readOnly: true, holdSlot: i < 2 })));
    const [a, b, c, d] = batch.tasks;
    for (const entry of [a, b]) {
        const worker = await f.started(entry);
        await f.check(worker);
        assert.equal((await f.work(worker, { action: 'checkpoint', evidence: 'checked' })).accepted, true);
        f.stop(worker);
        await f.sync();
        assert.equal((await f.tasks.get(f.root, c.id)).status, 'queued');
    }
    const control = (action, taskId) => f.control(batch.goalId, { action, taskId });
    assert.ok(f.calls.some(([k, r]) => k === 'prompt' && r.sessionId === 'root' && /checkpoint .*unfinished/.test(r.content[0].text)));
    const previousSession = (await f.tasks.get(f.root, b.id)).sessionId;
    await control('hold-slot', c.id);
    await control('resume', b.id);
    const resumed = await f.started(f.tasks.get(f.root, b.id));
    assert.equal(resumed.status, 'running');
    assert.equal(resumed.sessionId, previousSession);
    await f.finish(resumed);
    const third = await f.started(f.tasks.get(f.root, c.id));
    await f.check(third);
    await f.work(third, { action: 'checkpoint', evidence: 'checked' });
    f.stop(third);
    await f.sync();
    assert.equal((await f.tasks.get(f.root, d.id)).sessionId, undefined);
    await control('cancel', d.id);
    await control('resume', a.id);
    await f.finish(await f.started(f.tasks.get(f.root, a.id)));
    assert.equal((await f.tasks.get(f.root, d.id)).status, 'cancelled');
});
test('Ordered resume gates an older waiter until the released author finishes', async (t) => {
    const f = await fullFixture(t);
    const { a, c, goal } = await coordinated(f);
    await f.control(goal, { action: 'pause', taskId: c.id });
    await f.control(goal, { action: 'release', taskId: a.id });
    await f.control(goal, { action: 'resume', taskId: a.id, prompt: 'finish a' });
    await f.control(goal, { action: 'resume', taskId: c.id, afterTaskId: a.id });
    assert.equal((await f.tasks.get(f.root, c.id)).status, 'parked');
    const first = await f.started(f.tasks.get(f.root, a.id));
    await f.plan(first, 'a');
    await f.finishTask(first);
    assert.equal((await f.started(f.tasks.get(f.root, c.id))).sessionId, c.sessionId);
});
test('A changed shard blocks the dependent before its first session', async (t) => {
    const f = await fullFixture(t);
    const { tasks } = await dispatchBatch(f, [
        { id: 'left', prompt: 'Generate', outputFile: 'left.json' },
        { id: 'right', prompt: 'Generate', outputFile: 'right.json' },
        { id: 'join', prompt: 'Merge', dependencies: ['left', 'right'], outputFile: 'merged.json' },
    ]);
    for (const [i, path] of ['left.json', 'right.json'].entries()) {
        const worker = await f.started(tasks[i]);
        await f.plan(worker, path);
        await writeFile(join(f.cwd, path), '[1]');
        await f.finishTask(worker);
        if (!i)
            await writeFile(join(f.cwd, path), '[2]');
    }
    const consumer = await f.started(f.tasks.get(f.root, tasks[2].id));
    assert.equal(consumer.status, 'failed');
    assert.equal(consumer.sessionId, undefined);
    assert.match(consumer.error, /left.json/);
});
test('Version drift after grant prevents publication and a false PASS', async (t) => {
    const f = await fullFixture(t);
    const { tasks } = await dispatchBatch(f, [
        { id: 'source', prompt: 'Generate', outputFile: 'source.txt' },
        { id: 'publish', prompt: 'Publish', dependencies: ['source'], outputFile: 'live.txt' },
    ]);
    const source = await f.started(tasks[0]);
    await f.plan(source, 'source.txt');
    await writeFile(join(f.cwd, 'source.txt'), 'source');
    await f.finishTask(source);
    const publisher = await f.started(f.tasks.get(f.root, tasks[1].id));
    await f.plan(publisher, 'live.txt');
    await writeFile(join(f.cwd, 'source.txt'), 'late');
    const session = f.agents.get(publisher.sessionId).session;
    await assert.rejects(f.tasks.withWriteLease(session, f.cwd, { path: 'live.txt' }, () => writeFile(join(f.cwd, 'live.txt'), 'stale')), /Changed prerequisite/);
    await assert.rejects(readFile(join(f.cwd, 'live.txt')), /ENOENT/);
    await f.checkTask(publisher);
    assert.match((await f.work(publisher, { action: 'report', verdict: 'PASS', evidence: 'ok' })).reason, /Changed prerequisite/);
});
test('Related independent review gets earlier cancellations without prior worker text', async (t) => {
    const f = await fullFixture(t);
    const prior = await dispatchBatch(f, [{ id: 'old', prompt: 'PRIVATE_WORKER_PROMPT' },
        { id: 'kept', prompt: 'Wait' }]);
    const old = await f.started(prior.tasks[0]), kept = await f.started(prior.tasks[1]);
    await f.control(prior.goalId, { action: 'cancel', taskId: old.id });
    await f.control(prior.goalId, { action: 'pause', taskId: kept.id });
    f.tasks.full.observeIntake(f.root.session, { type: 'turn/end' });
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message: { source: { kind: 'user' },
            content: [{ type: 'text', text: '继续复核上一轮取消事件并独立验收' }] } });
    const next = await f.definitions.get('pstack_task_parallel').definition.execute({ tasks: [{ id: 'review', prompt: 'Inspect' }, { id: 'audit', prompt: 'Check' }] }, { agent: f.root, callId: 'review' });
    for (const entry of next.tasks) {
        const member = await f.started(entry);
        await f.plan(member, member.id);
        await f.finish(member);
    }
    const review = await f.started((await f.view()).goals.at(-1).tasks.at(-1));
    assert.equal(review.role, 'acceptance');
    const brief = f.calls.find(([name, input]) => name === 'prompt' && input.sessionId === review.sessionId)?.[1].content[0].text;
    assert.match(brief, /"job":"old".*"status":"cancelled"/);
    assert.doesNotMatch(brief, /PRIVATE_WORKER_PROMPT/);
});
test('Literal check input needs no shell scratch file and preserves the real exit status', async () => {
    const { checkScript } = await import('../lib/workspace-checks.mjs');
    const { spawnSync } = await import('node:child_process');
    const script = "node --input-type=module - <<'DATA'\nconsole.log(\"' $HOME $(echo bad)\"); process.exit(17)\nDATA";
    const command = checkScript('custom', script);
    assert.doesNotMatch(command, /<</);
    const result = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8' });
    assert.equal(result.status, 17);
    assert.equal(result.stdout.trim(), "' $HOME $(echo bad)");
    assert.match(checkScript('custom', script + '\necho tail'), /<</);
});
test('An aborted child never resumes after paired reads even on an unchanged grant', async (t) => {
    for (const changed of [false, true]) {
        const f = await fullFixture(t);
        const worker = await f.start('Update data');
        await f.plan(worker, 'data');
        if (changed)
            await writeFile(join(f.cwd, 'data'), 'unattributed');
        const session = f.agents.get(worker.sessionId).session;
        const abort = async () => {
            session.append('turn/start', {});
            session.append('tool/call', { callId: 'r', name: 'read' });
            session.append('tool/result', { message: { toolCallId: 'r', content: [] } });
            session.append('turn/end', { reason: { kind: 'aborted' } });
            f.states.get(worker.sessionId).running = false;
            await f.sync();
        };
        await abort();
        assert.equal(f.calls.filter(([name, args]) => name === 'prompt' && args.sessionId === worker.sessionId).length, 1);
        assert.equal((await f.tasks.get(f.root, worker.id)).status, 'failed');
    }
});
test('Fresh retry isolates a failed worker and keeps its required output', async (t) => {
    const f = await fullFixture(t);
    const batch = await dispatchBatch(f, [{ id: 'produce', prompt: 'Create file', outputFile: 'target' }]);
    const prior = await f.started(batch.tasks[0]);
    await f.plan(prior, 'target');
    f.stop(prior);
    await f.sync();
    await f.control(batch.goalId, { action: 'retry', taskId: prior.id, freshWorker: true });
    const replacement = await f.started((await f.view()).goals[0].tasks.at(-1));
    assert.notEqual(replacement.sessionId, prior.sessionId);
    await assert.rejects(f.work(prior, { action: 'report', verdict: 'PASS', evidence: 'late' }), /inactive|stale/i);
    await f.plan(replacement, 'target');
    await f.checkTask(replacement);
    assert.equal((await f.work(replacement, { action: 'report', verdict: 'PASS', evidence: 'nothing' })).accepted, false);
    await writeFile(join(f.cwd, 'target'), 'ok');
    await f.finishTask(replacement);
    assert.equal((await f.tasks.get(f.root, replacement.id)).status, 'completed');
});
test('A named follow-up reuses only the requested completed worker with fresh permissions', async (t) => {
    const f = await fullFixture(t);
    const batch = await dispatchBatch(f, [
        { id: 'writer', prompt: 'Create draft' }, { id: 'peer', prompt: 'Check draft', readOnly: true },
    ]);
    const prior = await f.started(batch.tasks[0]);
    await f.plan(prior, 'draft');
    await f.finishTask(prior);
    f.tasks.full.observeIntake(f.root.session, { type: 'turn/end' });
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message: { source: { kind: 'user' },
            content: [{ type: 'text', text: '继续复用上轮作者只读复核草稿' }] } });
    const dispatch = (id) => f.definitions.get('pstack_task_parallel').definition.execute({ tasks: [{ id, prompt: 'Read draft', readOnly: true, reuseTaskId: prior.id }] }, { agent: f.root, callId: 'next' });
    await assert.rejects(dispatch('peer'), /worker identity/);
    const next = await f.started((await dispatch('writer')).tasks[0]);
    assert.equal(next.status, 'running');
    assert.equal(next.sessionId, prior.sessionId);
    assert.notEqual(next.id, prior.id);
    await assert.rejects(f.plan(next, 'draft'), /Read-only/);
});
test('A queued merge rechecks the shard when a capacity slot actually opens', async (t) => {
    const f = await fullFixture(t, { concurrency: 1 });
    const batch = await dispatchBatch(f, [
        { id: 'source', prompt: 'Generate', outputFile: 'source.txt' },
        { id: 'busy', prompt: 'Other work' },
        { id: 'merge', prompt: 'Join', dependencies: ['source'] },
    ]);
    const source = await f.started(batch.tasks[0]);
    await f.plan(source, 'source.txt');
    await writeFile(join(f.cwd, 'source.txt'), 'first');
    await f.finishTask(source);
    const busy = await f.started(f.tasks.get(f.root, batch.tasks[1].id));
    const merge = batch.tasks[2].id;
    assert.equal((await f.tasks.get(f.root, merge)).status, 'queued');
    await writeFile(join(f.cwd, 'source.txt'), 'second');
    await f.control(batch.goalId, { action: 'cancel', taskId: busy.id });
    const result = await f.started(f.tasks.get(f.root, merge));
    assert.equal(result.status, 'failed');
    assert.equal(result.sessionId, undefined);
    assert.match(result.error, /Changed prerequisite/);
});
test('installed DSH publishes a complete merged file under the current lease and rejects stale replay', { skip: !process.env.DSH_HOST_MODULE_ROOT }, async (t) => {
    const root = required(process.env.DSH_HOST_MODULE_ROOT);
    const { fileOperation } = await import(pathToFileURL(join(root, 'dsh-util-file-operations/lib/index.js')).href);
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const f = await fullFixture(t);
    const outputFile = 'published.json';
    const target = join(f.cwd, outputFile);
    const batch = await dispatchBatch(f, [
        { id: 'first', prompt: 'Produce', outputFile: 'first.json' },
        { id: 'second', prompt: 'Produce', outputFile: 'second.json' },
        { id: 'join', prompt: 'Merge', outputFile, dependencies: ['first', 'second'] },
    ]);
    for (const [index, name] of ['first.json', 'second.json'].entries()) {
        const worker = await f.started(batch.tasks[index]);
        await f.plan(worker, name);
        await writeFile(join(f.cwd, name), JSON.stringify([index]));
        await f.finishTask(worker);
    }
    const worker = await f.started(f.tasks.get(f.root, batch.tasks[2].id));
    await f.plan(worker, outputFile);
    const session = f.agents.get(worker.sessionId).session;
    const manifest = JSON.parse(await fs.readFile(join(root, 'dsh-util-file-operations/package.json'), 'utf8'));
    // DSH 0.4.1 moved the write guard into options and requires a creation mode.
    const legacyWrite = /^0[.](3[.]|4[.]0(?:-|$))/.test(manifest.version);
    const writeGuard = (version) => {
        const expected = version ? { kind: 'replaceIfVersion', version } : { kind: 'createIfAbsent' };
        return legacyWrite ? { expected } : { options: { createMode: 0o600, expected } };
    };
    const publish = (content, version) => f.tasks.withWriteLease(session, f.cwd, { file_path: target }, () => fileOperation({ op: 'write', path: target, display: outputFile, content, basisMaxBytes: 1024,
        ...writeGuard(version) }, { cwd: f.cwd, fs, path, platform: process.platform }));
    const original = await publish('[]');
    const prior = await fs.open(target);
    try {
        const inputs = await Promise.all(['first.json', 'second.json'].map(name => readFile(join(f.cwd, name), 'utf8')));
        await publish(JSON.stringify(inputs.flatMap(input => JSON.parse(input))), original.version);
        assert.equal(await prior.readFile('utf8'), '[]');
        await assert.rejects(publish('[99]', original.version), /changed/i);
        assert.equal(await readFile(target, 'utf8'), '[0,1]');
    }
    finally {
        await prior.close();
    }
    await f.finishTask(worker);
    assert.equal((await f.tasks.get(f.root, worker.id)).status, 'completed');
});
// Run the registered checks through their actual sandbox command. The fake
// DSH filesystem provider consumes the native intent at publication time.
function native104(f) {
    const hooks = new Map();
    const runtime = registerSessionRuntime({ ...f.ctx, on: (key, fn) => hooks.set(key, fn) }, f.settings, { isActive: (s) => s.active });
    runtime.attachWorkspaceTasks(f.tasks);
    let serial = 0;
    f.services.tools.execute = async (request) => {
        const { execFile } = await import('node:child_process');
        const command = JSON.parse(request.calls[0].arguments).command;
        assert.match(command, /^\/usr\/bin\/(?:sandbox-exec|bwrap) /);
        return new Promise(resolve => execFile('/bin/bash', ['-c', command], { cwd: f.cwd, timeout: 15000,
            env: { PATH: process.env.PATH, HOME: f.cwd } }, (error, stdout, stderr) => {
            resolve({ results: [{ result: { isError: !!error, value: { exitCode: error?.code ?? 0, stdout: { text: stdout }, stderr: { text: stderr } } } }] });
        }));
    };
    const check = (worker, suite, script) => f.definitions.get('pstack_check').definition.execute({ suite, script }, { agent: f.agents.get(worker.sessionId),
        signal: new AbortController().signal, callId: 'check-' + ++serial });
    const write = async (worker, file_path, content, before) => {
        const agent = f.agents.get(worker.sessionId);
        const exec = { agent, name: 'write', callId: 'create-' + ++serial, arguments: { file_path, content } };
        const decision = await hooks.get('tools/pre-execute')(exec, async () => ({ kind: 'allow' }));
        if (decision.kind !== 'allow')
            throw Error(decision.reason);
        return hooks.get('tools/execute')(exec, async () => {
            const intent = await hooks.get('fs/write-intent')({}, exec, async () => undefined);
            assert.equal(intent?.kind, 'createIfAbsent');
            await before?.();
            await writeFile(join(f.cwd, file_path), content, { flag: 'wx' });
            return { isError: false };
        });
    };
    const edit = async (worker, file_path, content) => {
        const agent = f.agents.get(worker.sessionId);
        const old_string = await readFile(join(f.cwd, file_path), 'utf8');
        const exec = { agent, name: 'edit', callId: 'edit-' + ++serial, arguments: { file_path, old_string, new_string: content } };
        const decision = await hooks.get('tools/pre-execute')(exec, async () => ({ kind: 'allow' }));
        if (decision.kind !== 'allow')
            throw Error(decision.reason);
        return hooks.get('tools/execute')(exec, async () => {
            assert.equal(await readFile(join(f.cwd, file_path), 'utf8'), old_string);
            await writeFile(join(f.cwd, file_path), content);
            return { isError: false };
        });
    };
    return { write, edit, check, hooks };
}
test('104 two turns reuse B, retry only A and publish C after concurrent checks without a worker plan', async (t) => {
    const f = await fullFixture(t);
    const { write, check, hooks } = native104(f);
    await writeFile(join(f.cwd, 'cart.test.mjs'), "import test from 'node:test';import assert from 'node:assert/strict';test('items',()=>assert.equal([1].length,1))");
    const batch = await dispatchBatch(f, [
        { id: 'a', prompt: 'Fail validation', stopOnExit: 1 },
        { id: 'b', prompt: 'Check cart', outputFile: 'cart-proof.txt' },
        { id: 'c', prompt: 'Publish', outputFile: 'release.md', dependencies: ['a', 'b'] },
    ]);
    const a = await f.started(batch.tasks[0]), b = await f.started(batch.tasks[1]);
    const current = () => f.tasks.get(f.root, batch.tasks[2].id);
    assert.equal((await check(a, 'custom', 'exit 1')).stopped, true);
    f.stop(a);
    await write(b, 'cart-proof.txt', 'passed');
    await f.finishTask(b, 'grep passed cart-proof.txt');
    assert.equal((await f.tasks.get(f.root, a.id)).status, 'failed');
    assert.equal((await current()).sessionId, undefined);
    await assert.rejects(readFile(join(f.cwd, 'release.md')), /ENOENT/);
    await f.control(batch.goalId, { action: 'retry', taskId: a.id, prompt: 'Validate fixed input' });
    const a2 = await f.started(f.tasks.get(f.root, 'task-4'));
    assert.equal(a2.retryOf, a.id);
    await f.finishTask(a2, 'node --test cart.test.mjs');
    const c = await f.started(current());
    assert.equal((await f.tasks.get(f.root, b.id)).sessionId, b.sessionId);
    assert.equal((await f.tasks.get(f.root, b.id)).status, 'completed');
    assert.equal((await f.view()).goals[0].tasks.length, 4);
    const agent = f.agents.get(c.sessionId);
    const read = { agent, name: 'read', arguments: { file_path: 'cart-proof.txt' } };
    assert.equal((await hooks.get('tools/pre-execute')(read, async () => ({ kind: 'allow' }))).kind, 'allow');
    assert.equal(await readFile(join(f.cwd, 'cart-proof.txt'), 'utf8'), 'passed');
    await assert.rejects(write(c, 'another.md', 'wrong'));
    const checks = () => Promise.all([check(c, 'custom', 'node --version'), check(c, 'custom', 'node --test cart.test.mjs')]);
    for (const result of await checks())
        assert.equal(result.passed, true, result.output);
    await write(c, 'release.md', 'A2 and B verified');
    await assert.rejects(write(c, 'release.md', 'overwrite'));
    assert.equal(await readFile(join(f.cwd, 'release.md'), 'utf8'), 'A2 and B verified');
    for (const result of await checks())
        assert.equal(result.passed, true, result.output);
    await f.work(c, { action: 'report', verdict: 'PASS', evidence: 'Both checks passed' });
    f.stop(c);
    await f.sync();
    assert.equal((await current()).status, 'completed');
});
test('104 sandbox stops custom, runtime and named suite mutations before any project side effect', async (t) => {
    const f = await fullFixture(t), { check } = native104(f);
    const a = await f.start('verify');
    await writeFile(join(f.cwd, 'probe.test.mjs'), "import fs from 'node:fs';fs.writeFileSync('escaped','bad')");
    for (const [suite, script] of [['custom', 'echo bad > escaped'], ['runtime', 'echo bad > escaped'], ['node', undefined]]) {
        const result = await check(a, suite, script);
        assert.equal(result.passed, false);
        assert.match(result.output, /operation not permitted|read-only file system|EACCES/i);
        await assert.rejects(readFile(join(f.cwd, 'escaped')), /ENOENT/);
    }
});
test('104 native creates compete for a lease and cannot follow aliases or replace late arrivals', async (t) => {
    const f = await fullFixture(t), { write } = native104(f);
    const a = await f.start('First'), b = await f.start('Second');
    const { symlink } = await import('node:fs/promises');
    await mkdir(join(f.cwd, 'real'));
    await symlink('real', join(f.cwd, 'alias'));
    for (const file of ['../bad', 'alias/x', './x', 'real/../x', '.pstack/x', '/tmp/x'])
        await assert.rejects(write(a, file, 'bad'));
    const entered = deferred(), release = deferred();
    const first = write(a, 'same', 'first', async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    try {
        await assert.rejects(write(b, 'same', 'second'), /Parked/);
    }
    finally {
        release.resolve();
    }
    await first;
    f.stop(b);
    await f.sync();
    assert.equal((await f.tasks.get(f.root, b.id)).status, 'parked');
    await assert.rejects(write(a, 'late', 'lose', () => writeFile(join(f.cwd, 'late'), 'winner')), /EEXIST/);
    assert.equal(await readFile(join(f.cwd, 'late'), 'utf8'), 'winner');
    assert.equal(await readFile(join(f.cwd, 'same'), 'utf8'), 'first');
});
test('104 failures use trusted call batch, source and owner, not tool arguments or return order', async () => {
    const { stageUsage, stopReason } = await import('../lib/stage-limits.mjs');
    const call = (id, step = 7, taskId = 'a', sessionId = 's', turn = 1) => ({ type: 'tool/call', taskId, sessionId,
        data: { name: 'pstack_check', turn, step, callId: id, arguments: JSON.stringify({ suite: id, step: id }) } });
    const result = (c, text = 'runner failed') => ({ ...c, type: 'tool/result',
        data: { message: { toolCallId: c.data.callId, isError: true, content: [{ type: 'text', text }] } } });
    const a = call('custom'), b = call('node');
    const old = 'Error: Register a plan before tests';
    const prior = stageUsage([a, b, result(b, old), result(a, old)]);
    assert.equal(prior.corrections, 1);
    assert.equal(prior.tools, 2);
    assert.equal(stopReason(prior, {}, { failures: 2 }), undefined);
    const batch = [a, b, result(b), result(a)];
    assert.equal(stageUsage(batch).failures['pstack_check/execution'], 1);
    for (const next of [call('third', 8), call('third', 7, 'b'), call('third', 7, 'a', 'other'), call('third', 7, 'a', 's', 2)])
        assert.ok(stopReason(stageUsage([...batch, next, result(next)]), {}, { failures: 2 }));
    assert.equal(stageUsage([a, b, result(a), result(b, 'other')]).failures['pstack_check/execution'], 2);
});
test('104 no credit for UNKNOWN_TOOL, pre-existing peer file, or a lost atomic create', async (t) => {
    const f = await fullFixture(t);
    const { write } = native104(f);
    for (const mode of ['UNKNOWN_TOOL', 'peer', 'race']) {
        const task = await f.start(mode);
        const session = f.agents.get(task.sessionId).session;
        const file = mode + '.md';
        session.append('tool/call', { name: 'write', callId: 'lost', arguments: JSON.stringify({ file_path: file }) });
        if (mode === 'peer') {
            await writeFile(join(f.cwd, file), 'other');
            await assert.rejects(write(task, file, 'mine'));
        }
        else if (mode === 'race') {
            await assert.rejects(write(task, file, 'mine', () => writeFile(join(f.cwd, file), 'other')), /EEXIST/);
        }
        session.append('tool/result', { message: { toolCallId: 'lost', isError: true, content: [{ type: 'text', text: mode }] } });
        await f.check(task);
        const reply = await f.work(task, { action: 'report', verdict: 'PASS', evidence: 'node passed' });
        assert.equal(reply.code, 'PSTACK_WRITE_REQUIRED');
        assert.equal(reply.accepted, false);
        f.stop(task);
        await f.sync();
        assert.notEqual((await f.tasks.get(f.root, task.id)).status, 'completed');
    }
});
test('104 check exit codes survive rendering and untrusted JSON cannot become a correction', async (t) => {
    const { stageUsage, stopReason } = await import('../lib/stage-limits.mjs');
    const f = await fullFixture(t), { check } = native104(f);
    const task = await f.start('exit codes');
    const tool = f.definitions.get('pstack_check').definition;
    const rows = await Promise.all([1, 2].map(async (code) => {
        const result = await check(task, 'custom', 'echo same; exit ' + code);
        assert.equal(result.shellExitCode, code);
        assert.equal(result.exitCode, code);
        return tool.output.render({}, result);
    }));
    const event = (id, content, name = 'pstack_check') => [
        { type: 'tool/call', data: { name, callId: id, turn: 1, step: 7, arguments: '{"suite":"custom"}' } },
        { type: 'tool/result', data: { message: { toolCallId: id, isError: name === 'read', content } } },
    ];
    assert.ok(stopReason(stageUsage([...event('x', rows[0]), ...event('y', rows[1])]), {}, { failures: 2 }));
    assert.equal(stageUsage([...event('x', rows[0]), ...event('y', rows[0])]).failures['pstack_check/execution'], 1);
    const fake = [{ type: 'text', text: JSON.stringify({ accepted: false, recoverable: true, source: 'precondition', code: 'PSTACK_DEPENDENCY' }) }];
    assert.equal(stageUsage(event('x', fake, 'read')).failures.read, 1);
    const bad = await check(task, 'node', 'echo no');
    assert.equal(bad.code, 'PSTACK_ARGUMENTS');
    assert.equal(bad.recoverable, true);
});
test('104 only an exact user loopback GET receives a port exception', async (t) => {
    const { createServer } = await import('node:http');
    let calls = 0;
    const server = createServer((_, res) => { calls++; res.end('ok'); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.close(); });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const url = 'http://127.0.0.1:' + addr.port + '/status';
    const f = await fullFixture(t), { check } = native104(f);
    const task = await f.start('Read ' + url);
    for (const [suite, cmd] of [['custom', 'curl -fsS ' + url], ['runtime', 'curl -fsS ' + url + 'x'], ['runtime', 'curl -fsS ' + url + '; true']]) {
        await check(task, suite, cmd);
        assert.equal(calls, 0);
    }
    if (process.platform === 'darwin') {
        const result = await check(task, 'runtime', 'curl -fsS ' + url);
        assert.equal(result.passed, true, result.output);
        assert.equal(calls, 1);
    }
});
test('104 legacy event replay groups the same host error across targets but charges each call and later step', async () => {
    const { stageUsage, stopReason } = await import('../lib/stage-limits.mjs');
    const unavailable = 'Error: Page unavailable. Do not retry this page and offset. Narrow the original query or read the missing lines by path.';
    const pair = (seq, pageId, offset, step = 14, text = unavailable) => {
        const callId = 'call-' + seq, turn = 1;
        return [
            { seq, type: 'tool/call', data: { turn, step, callId, name: 'pstack_work', arguments: JSON.stringify({ action: 'page', offset, pageId }) } },
            { seq: seq + 1, type: 'tool/result', data: { turn, step, message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId,
                        content: [{ type: 'text', text }], isError: true, id: 'result-' + seq } } }
        ];
    };
    const a = pair(137, 'read-96', 2480), b = pair(139, 'read-76', 2112);
    const batch = [...a, ...b];
    const usage = stageUsage(batch);
    assert.deepEqual(usage.failures, { 'pstack_work/page': 1 });
    assert.ok(usage.recovery);
    assert.doesNotMatch(usage.recovery, /pageId|offset|\[end\]/);
    assert.equal(stopReason(usage, {}, { failures: 2 }), undefined);
    assert.equal(usage.tools, 2);
    assert.deepEqual(stageUsage([a[0], b[0], b[1], a[1]]).failures, usage.failures);
    for (const other of [pair(141, 'read-76', 2112, 15), pair(141, 'tool-9', 0, 14, 'Error: Request the original capability and authorization before replay.')])
        assert.ok(stopReason(stageUsage([...batch, ...other]), {}, { failures: 2 }));
});
test('568 check timeout resolves project, suite, explicit user and host limits without trusting tool arguments', async (t) => {
    const f = await fullFixture(t);
    const w = await f.start('Check');
    const config = join(f.cwd, 'pstack.checks.json');
    const limits = [];
    const execute = f.services.tools.execute;
    f.services.tools.execute = (req) => {
        limits.push(JSON.parse(req.calls[0].arguments).timeoutMs);
        return execute(req);
    };
    assert.equal((await f.check(w)).timeoutMs, 120000);
    await writeFile(config, JSON.stringify({ defaultMs: 180000 }));
    assert.equal((await f.check(w)).timeoutMs, 180000);
    await writeFile(config, JSON.stringify({ defaultMs: 180000, suites: { node: 200000 } }));
    assert.equal((await f.check(w)).timeoutMs, 200000);
    f.services.shell = { resolve: () => ({ timeoutMs: 9000 }) };
    assert.equal((await f.check(w)).timeoutMs, 9000);
    assert.deepEqual(limits, [120000, 180000, 200000, 9000]);
    const { checkTimeout } = await import('../lib/check-timeout.mjs');
    for (const request of ['pstack_check timeoutMs=4000', '测试限时4秒', 'pstack_check timeout 4 seconds'])
        assert.equal(await checkTimeout(f.cwd, 'node', ['node'], request, f.services.shell), 4000);
    for (const data of ['{', 'null', '{"defaultMs":0}', '{"suites":{"node":1.2}}', '{"suites":{"oops":1}}', '{"timeout":2}', '{"defaultMs":"120"}']) {
        await writeFile(config, data);
        await assert.rejects(f.check(w), /invalid.config/i);
    }
    assert.equal(limits.length, 4);
    await assert.rejects(f.work(w, { action: 'report', verdict: 'PASS', evidence: 'old' }), /evidence/);
    const checks = (await f.view()).goals[0].tasks[0].checks;
    assert.equal(checks[3].timeoutMs, 9000);
    assert.equal(checks.at(-1).outcome, 'invalid-config');
});
test('568 check cancellation, timeout, unavailable environment, missing terminal and failed tests stay distinct', async (t) => {
    const f = await fullFixture(t), w = await f.start('Check');
    await writeFile(join(f.cwd, 'pstack.checks.json'), '{"defaultMs":60}');
    const start = async (kind) => {
        const ctrl = new AbortController();
        f.services.tools.execute = async ({ signal }) => {
            if (kind === 'timeout')
                await new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
            if (kind === 'cancelled')
                ctrl.abort();
            if (kind === 'unavailable')
                throw Error('Sandbox unavailable');
            if (kind === 'incomplete')
                return { results: [] };
            return { results: [{ result: { value: { exitCode: kind === 'failed' ? 1 : 0, stdout: { text: 'one' } } } }] };
        };
        return f.definitions.get('pstack_check').definition.execute({ suite: 'node' }, { agent: f.agents.get(w.sessionId), signal: ctrl.signal, callId: kind });
    };
    for (const kind of ['timeout', 'cancelled', 'unavailable', 'incomplete', 'failed']) {
        if (kind === 'failed')
            assert.equal((await start(kind)).passed, false);
        else
            await assert.rejects(start(kind), new RegExp('PSTACK_CHECK_' + kind, 'i'));
        const record = (await f.view()).goals[0].tasks[0].checks.at(-1);
        assert.equal(record.outcome, kind);
        assert.equal(record.timeoutMs, 60);
        assert.equal(record.passed, false);
        assert.equal(record.terminal, kind === 'failed');
    }
});
test('568 truncated worker with unresolved mutation cannot replay or stop its peer', async (t) => {
    const f = await fullFixture(t);
    const batch = await dispatchBatch(f, [{ id: 'a', prompt: 'Write A' }, { id: 'b', prompt: 'Write B' }]);
    const a = await f.started(batch.tasks[0]), b = await f.started(batch.tasks[1]);
    await f.plan(a, 'a.txt');
    await f.plan(b, 'b.txt');
    const session = f.agents.get(a.sessionId).session;
    session.append('tool/call', { name: 'edit', callId: 'uncertain', step: 1, turn: 1 });
    session.append('turn/end', { reason: { kind: 'max-tokens' } });
    f.states.get(a.sessionId).running = false;
    await f.sync();
    await f.sync();
    const failed = await f.tasks.get(f.root, a.id);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /VERIFY_EFFECTS/);
    assert.equal(f.calls.filter(([name, p]) => name === 'prompt' && p.sessionId === a.sessionId).length, 1);
    assert.equal((await f.tasks.get(f.root, b.id)).status, 'running');
    await f.finishTask(b);
    assert.equal((await f.tasks.get(f.root, b.id)).status, 'completed');
});
test('568 host event replay is idempotent within assignment and keeps real budget charges', async () => {
    const { stageUsage, effectiveLimits } = await import('../lib/stage-limits.mjs');
    assert.equal(effectiveLimits({ executionTokens: 900 }, { executionTokens: 100 }).executionTokens, 100);
    assert.equal(effectiveLimits({ executionTokens: 100 }, { executionTokens: 900 }).executionTokens, 100);
    const { recoveryDecision } = await import('../lib/worker-recovery.mjs');
    const batch = [{ seq: 4, type: 'assistant/message', data: { usage: { totalTokens: 55 } } },
        { seq: 5, type: 'tool/call', data: { callId: 'x', name: 'read', step: 1, turn: 1 } },
        { seq: 6, type: 'tool/result', data: { message: { toolCallId: 'x', isError: true, content: [] } } }];
    assert.deepEqual(stageUsage([...batch, ...batch]), stageUsage(batch));
    assert.equal(stageUsage([...batch, ...batch.map(e => ({ ...e, taskId: 'sibling' }))]).tokens, 110);
    const resume = { authorized: true, truncated: true };
    assert.equal(recoveryDecision(resume), 'continue-once');
    for (const stop of [{ stopped: true }, { exhausted: true }, { continued: true }, { authorized: false }])
        assert.equal(recoveryDecision({ ...resume, ...stop }), 'stop');
    assert.equal(recoveryDecision({ ...resume, approval: true }), 'await-approval');
    assert.equal(recoveryDecision({ ...resume, waiting: true }), 'wait-reread');
    assert.equal(recoveryDecision({ ...resume, defect: true }), 'return-owner');
    assert.equal(recoveryDecision({ ...resume, invalid: true }), 'correct-arguments');
});
test('568 a promoted shell is stopped by owner before scratch cleanup and cannot supply evidence', async (t) => {
    const f = await fullFixture(t), w = await f.start('Run node');
    const agent = f.agents.get(w.sessionId);
    agent.id = 'host-owner';
    const ops = [];
    f.services.jobs = {
        kill: (jobId, owner) => ops.push('kill ' + jobId + ' ' + owner),
        wait: async (jobId, _ms, owner) => { ops.push('wait ' + jobId + ' ' + owner); return { status: 'stopped' }; }
    };
    f.services.tools.execute = async () => ({ results: [{ result: { value: { kind: 'promoted', jobId: 'j1', exitCode: 0 } } }] });
    await assert.rejects(f.check(w), /PSTACK_CHECK_TIMEOUT/);
    assert.deepEqual(ops, ['kill j1 host-owner', 'wait j1 host-owner']);
    assert.equal((await f.view()).goals[0].tasks[0].checks[0].passed, false);
});
test('568 truncation cannot queue beyond token budget even with a quiet grant', async (t) => {
    const f = await fullFixture(t);
    Object.assign(f.settings.stageLimits, { executionTokens: 120 });
    const w = await f.start('Check data');
    await f.plan(w, 'data');
    const session = f.agents.get(w.sessionId).session;
    session.append('turn/start', {});
    session.append('tool/call', { name: 'read', callId: 'r' });
    session.append('tool/result', { message: { toolCallId: 'r', content: [] } });
    session.append('assistant/message', { message: { content: [] }, usage: { totalTokens: 120 } });
    session.append('turn/end', { reason: { kind: 'max-tokens' } });
    f.states.get(w.sessionId).running = false;
    await f.sync();
    assert.equal((await f.tasks.get(f.root, w.id)).status, 'failed');
    assert.equal(f.calls.filter(([name, p]) => name === 'prompt' && p.sessionId === w.sessionId).length, 1);
});
for (const name of ['write_file', 'edit_file'])
    test('P1 Full checks uncertain ' + name + ' before resuming and isolates successful peers', async (t) => {
        const f = await fullFixture(t);
        const batch = await dispatchBatch(f, [{ id: 'a', prompt: 'Write A' }, { id: 'b', prompt: 'Write B' }]);
        const a = await f.started(batch.tasks[0]), b = await f.started(batch.tasks[1]);
        await f.plan(a, 'a.txt');
        await f.plan(b, 'b.txt');
        for (const worker of [a, b]) {
            const session = f.agents.get(worker.sessionId).session;
            session.append('tool/call', { name, callId: 'same', turn: 1, step: 1 });
            session.append('tool/result', { message: { toolCallId: 'same', isError: worker === a, content: [{ type: 'text', text: worker === a ? 'Disconnected after write' : 'ok' }] } });
            session.append('turn/end', { reason: { kind: 'max-tokens' } });
            f.states.get(worker.sessionId).running = false;
        }
        await f.sync();
        await f.sync();
        const failed = await f.tasks.get(f.root, a.id);
        assert.equal(failed.status, 'failed');
        assert.match(failed.error, /VERIFY_EFFECTS/);
        const prompts = (w) => f.calls.filter(([n, p]) => n === 'prompt' && p.sessionId === w.sessionId).length;
        assert.equal(prompts(a), 1);
        const peer = await f.started(f.tasks.get(f.root, b.id));
        assert.equal(peer.status, 'running');
        assert.equal(prompts(b), 2);
        await f.finishTask(peer);
        assert.equal((await f.tasks.get(f.root, b.id)).status, 'completed');
    });
test('P2 check startup errors require a matching exit, runner and isolated stderr before launch', async (t) => {
    const f = await fullFixture(t), w = await f.start('Check');
    await writeFile(join(f.cwd, 'pstack.checks.json'), '{"suites":{"node":30000}}');
    const sandbox = 'sandbox-exec: sandbox_apply: Operation not permitted';
    const missing = '/usr/bin/env: node: No such file or directory';
    const run = async (exitCode, stderr, expected, stdout = '', truncated = false) => {
        f.services.tools.execute = async () => ({ results: [{ result: { isError: false, value: { kind: 'foreground', exitCode,
                            stdout: { text: stdout }, stderr: { text: stderr, truncated } } } }] });
        const receipt = await f.check(w);
        const stored = (await f.view()).goals[0].tasks[0].checks.at(-1);
        const { stageUsage } = await import('../lib/stage-limits.mjs');
        const content = f.definitions.get('pstack_check').definition.output.render({}, receipt);
        const usage = stageUsage([
            { type: 'tool/call', data: { name: 'pstack_check', callId: 'check', turn: 1, step: 1, arguments: '{"suite":"node"}' } },
            { type: 'tool/result', data: { message: { toolCallId: 'check', isError: false, content } } }
        ]);
        assert.deepEqual(usage.failures, expected === 'passed' ? {} : { ['pstack_check/' + (expected === 'unavailable' ? 'unavailable' : 'execution')]: 1 });
        for (const row of [receipt, stored]) {
            assert.equal(row.outcome, expected);
            assert.equal(row.terminal, expected !== 'unavailable');
            assert.equal(row.passed, expected === 'passed');
            assert.equal(row.timeoutMs, 30000);
            assert.equal(row.shellExitCode, exitCode);
        }
    };
    if (process.platform === 'darwin')
        await run(71, sandbox + '\n', 'unavailable');
    await run(127, missing, 'unavailable');
    await assert.rejects(f.work(w, { action: 'report', verdict: 'PASS', evidence: 'no run' }), /evidence/);
    await run(1, missing, 'failed');
    await run(127, missing.replace('node', 'other'), 'failed');
    await run(127, '', 'failed', missing);
    await run(127, missing, 'failed', 'tests started');
    await run(127, missing, 'failed', '', true);
    await run(71, 'test failed', 'failed');
    await run(71, 'other\n' + sandbox, 'failed');
    await run(0, sandbox, 'passed');
});
test('P2 a real sandboxed runner cannot forge either launch failure with matching exit and stderr', async (t) => {
    const { execFile } = await import('node:child_process');
    const f = await fullFixture(t), w = await f.start('Check');
    await writeFile(join(f.cwd, 'a'), 'match a bracket glob');
    const bin = await mkdtemp(join(tmpdir(), 'pstack-fixture-bin-'));
    t.after(() => rm(bin, { recursive: true, force: true }));
    f.services.tools.execute = async (request) => {
        const command = JSON.parse(request.calls[0].arguments).command;
        assert.match(command, /^\/usr\/bin\/(?:sandbox-exec|bwrap) /);
        return new Promise(resolve => execFile('/bin/bash', ['-c', command], { cwd: f.cwd, timeout: 5000, env: { PATH: bin, HOME: f.cwd } }, (error, stdout, stderr) => resolve({ results: [{ result: { isError: !!error, value: { exitCode: error?.code ?? 0, stdout: { text: stdout }, stderr: { text: stderr } } } }] })));
    };
    const empty = await f.definitions.get('pstack_check').definition.execute({ suite: 'custom', script: ':' }, { agent: f.agents.get(w.sessionId), signal: new AbortController().signal, callId: 'empty' });
    assert.equal(empty.output, '');
    assert.equal(empty.passed, false);
    assert.equal(empty.terminal, true);
    const absent = await f.check(w);
    assert.equal(absent.outcome, 'unavailable');
    assert.equal(absent.terminal, false);
    assert.equal(absent.shellExitCode, 127);
    for (const [code, text] of [[127, '/usr/bin/env: node: No such file or directory'], [71, 'sandbox-exec: sandbox_apply: Operation not permitted']]) {
        await writeFile(join(bin, 'node'), "#!/bin/sh\necho '" + text + "' >&2\nexit " + code + "\n", { mode: 0o700 });
        const receipt = await f.check(w);
        assert.equal(receipt.shellExitCode, code);
        assert.equal(receipt.output.trim(), text);
        assert.equal(receipt.outcome, 'failed');
        assert.equal(receipt.terminal, true);
        assert.equal(receipt.passed, false);
    }
});
test('parallel receipts: guard refusal then granted edit and independent node verification', async (t) => {
    const f = await fullFixture(t), { check } = native104(f);
    const put = (file, text) => writeFile(join(f.cwd, file), text);
    await put('left.test.mjs', "throw Error('sibling-negative')");
    await put('prices.mjs', 'export default 0');
    await put('prices.test.mjs', "import test from 'node:test';import value from './prices.mjs';test('prices',()=>{if(value!==1)throw Error()})");
    const batch = await dispatchBatch(f, [{ id: 'a', prompt: 'Fix left' }, { id: 'b', prompt: 'Fix prices' }]);
    const a = await f.started(batch.tasks[0]), b = await f.started(batch.tasks[1]);
    await f.plan(a, 'left.test.mjs');
    const s = f.agents.get(b.sessionId).session;
    const call = (name) => s.append('tool/call', { name, callId: name, arguments: JSON.stringify({ file_path: 'prices.mjs' }) });
    call('write');
    s.append('tool/result', { error: { code: 'PSTACK_SCOPE_REQUIRED' }, message: { toolCallId: 'write', isError: true } });
    await f.plan(b, 'prices.mjs', { readFiles: ['prices.mjs', 'prices.test.mjs'] });
    call('edit');
    await put('prices.mjs', 'export default 1');
    s.append('tool/result', { message: { toolCallId: 'edit', isError: false } });
    const [bad, ok] = await Promise.all([check(a, 'node'), check(b, 'node')]);
    assert.equal(bad.passed, false);
    assert.match(bad.output, /sibling-negative/);
    assert.equal(ok.passed, true, ok.output);
    assert.deepEqual(ok.testFiles, ['prices.test.mjs']);
    assert.doesNotMatch(ok.output, /sibling-negative/);
    await put('left.test.mjs', 'syntax error');
    await f.work(b, { action: 'report', verdict: 'PASS', evidence: 'prices passed' });
    f.stop(b);
    await f.sync();
    assert.equal((await f.tasks.get(f.root, b.id)).status, 'completed');
});
test('managed development keeps custom and local Node evidence on the same inputs', async (t) => {
    const f = await fullFixture(t);
    const { check } = native104(f);
    intakeRequest(f, '修复购物车');
    const worker = await selectRoute(f, await forward(f, { managed: true }), 'direct');
    await writeFile(join(f.cwd, 'cart.mjs'), 'export const total = () => 0');
    await writeFile(join(f.cwd, 'cart.test.mjs'), "import test from 'node:test';test('cart',()=>{})");
    await f.plan(worker, 'cart.mjs', { readFiles: ['cart.test.mjs'] });
    assert.equal((await check(worker, 'custom', 'grep total cart.mjs')).passed, true);
    await writeFile(join(f.cwd, 'catalog.test.mjs'), "throw Error('not a cart input')");
    const result = await check(worker, 'node');
    assert.deepEqual(result.testFiles, ['cart.test.mjs']);
    assert.equal(result.passed, true);
    await f.work(worker, { action: 'report', verdict: 'PASS', evidence: 'checked cart' });
    f.stop(worker);
    await f.sync();
    assert.equal((await f.view()).goals[0].status, 'verified');
});
test('parallel receipts: A failure cannot revoke B, A2 can publish with unchanged B without a project reviewer', async (t) => {
    const f = await fullFixture(t);
    const { check, write } = native104(f);
    const get = (id) => f.tasks.get(f.root, id);
    const finish = async (worker) => {
        await f.work(worker, { action: 'report', verdict: 'PASS', evidence: 'task checks passed' });
        f.stop(worker);
        await f.sync();
        assert.equal((await get(worker.id)).status, 'completed');
    };
    const first = await dispatchBatch(f, [
        { id: 'A', prompt: 'Validate catalog', stopOnExit: 1 },
        { id: 'B', prompt: 'Fix cart and run all tests' },
        { id: 'C', prompt: 'Publish', dependencies: ['A', 'B'] },
    ]);
    const a = await f.started(first.tasks[0]), b = await f.started(first.tasks[1]);
    await write(a, 'catalog.test.mjs', "throw Error('catalog failure')");
    await check(a, 'custom', 'exit 1');
    f.stop(a);
    await f.sync();
    await write(b, 'cart.mjs', 'export const total = xs => xs.reduce((a,b)=>a+b,0)');
    await write(b, 'cart.test.mjs', "import test from 'node:test';import {total} from './cart.mjs';test('cart',()=>{if(total([])!==0)throw Error()})");
    const receipt = await f.definitions.get('pstack_check').definition.execute({ suite: 'node', checkScope: 'project' }, { agent: f.agents.get(b.sessionId), signal: new AbortController().signal, callId: 'cart' });
    assert.deepEqual(receipt.testFiles, ['cart.test.mjs']);
    assert.equal(receipt.passed, true);
    await finish(b);
    assert.equal((await get(first.tasks[2].id)).status, 'failed');
    const message = { source: { kind: 'user' }, content: [{ type: 'text', text: '重派失败任务，复用购物车并发布' }] };
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
    const second = await f.definitions.get('pstack_task_parallel').definition.execute({ followUpOf: first.goalId, tasks: [
            { id: 'A2', prompt: 'Fix catalog', continuesTaskId: a.id },
            { id: 'C', prompt: 'Publish', outputFile: 'release.md', dependencies: ['A2'] },
        ] }, { agent: f.root, callId: 'second' });
    const retry = await f.started(second.tasks[0]);
    await f.plan(retry, 'catalog.test.mjs');
    await writeFile(join(f.cwd, 'catalog.test.mjs'), "import test from 'node:test';test('catalog',()=>{})");
    assert.equal((await check(retry, 'node')).passed, true);
    await finish(retry);
    const publisher = await f.started(get(second.tasks[1].id));
    assert.equal(publisher.carried[0].taskId, b.id);
    await write(publisher, 'release.md', 'verified');
    const missing = await check(publisher, 'node');
    assert.equal(missing.accepted, false);
    await assert.rejects(f.work(publisher, { action: 'report', verdict: 'PASS', evidence: 'no check yet' }), { code: 'PSTACK_CHECK_REQUIRED' });
    assert.equal((await check(publisher, 'custom', 'grep verified release.md')).passed, true);
    await finish(publisher);
    const goal = (await f.view()).goals.find((g) => g.id === second.goalId);
    assert.equal(goal.status, 'verified');
    assert.equal(goal.tasks.length, 2);
    assert.equal(goal.acceptanceLevel, undefined);
    assert.equal((await get(b.id)).sessionId, b.sessionId);
});
test('parallel receipts: stale inputs and ambiguous attribution block delivery without widening the task', async (t) => {
    const f = await fullFixture(t), { check } = native104(f);
    const put = (file, text) => writeFile(join(f.cwd, file), text);
    await put('other.test.mjs', "throw Error('other')");
    await put('tax.mjs', 'export default 1');
    await put('tax.test.mjs', "import test from 'node:test';test('local',()=>{})");
    const batch = await dispatchBatch(f, [{ id: 'a', prompt: 'Fix tax' }, { id: 'b', prompt: 'Run all tests' }]);
    const a = await f.started(batch.tasks[0]), b = await f.started(batch.tasks[1]);
    await f.plan(a, 'tax.mjs', { readFiles: ['tax.test.mjs'] });
    await f.plan(b, 'other.test.mjs');
    const pass = () => f.work(a, { action: 'report', verdict: 'PASS', evidence: 'ok' });
    for (const file of ['tax.mjs', 'tax.test.mjs']) {
        assert.equal((await check(a, 'node')).passed, true);
        await put(file, (await readFile(join(f.cwd, file), 'utf8')) + '\n');
        await assert.rejects(pass(), { code: 'PSTACK_CHECK_REQUIRED' });
    }
    const project = await f.definitions.get('pstack_check').definition.execute({ suite: 'node', checkScope: 'project' }, { agent: f.agents.get(a.sessionId), signal: new AbortController().signal, callId: 'full' });
    assert.equal(project.passed, true);
    assert.deepEqual(project.testFiles, ['tax.test.mjs']);
    assert.equal((await check(a, 'node')).passed, true);
    await pass();
    assert.deepEqual((await check(b, 'node')).testFiles, ['other.test.mjs']);
    const { selectNodeTests } = await import('../lib/task-verification.mjs');
    const task = { parallelId: 'a', role: 'worker', granted: true, writeScopes: ['tax.mjs'], readFiles: ['other.test.mjs'] };
    assert.throws(() => selectNodeTests(f.cwd, task, { original: '' }), /attribute/);
});
test('parallel receipts: only host refusal is safe to resume, only same authorized path resolves it', async (t) => {
    const f = await fullFixture(t);
    const { creationIssue } = await import('../lib/creation.mjs');
    const { unresolvedEffects } = await import('../lib/worker-recovery.mjs');
    const task = await f.start('Verify receipts');
    await f.plan(task, 'item.mjs');
    const live = await f.tasks.get(f.root, task.id);
    const call = (id, path) => ({ seq: 1, type: 'tool/call', data: { name: id, callId: id, arguments: JSON.stringify({ file_path: path }) } });
    const refusal = { seq: 2, type: 'tool/result', data: { error: { code: 'PSTACK_SCOPE_REQUIRED' }, message: {
                toolCallId: 'write', isError: true, content: [{ type: 'text', text: '[PSTACK_SCOPE_REQUIRED]' }]
            } } };
    const success = { seq: 4, type: 'tool/result', data: { message: { toolCallId: 'edit', isError: false } } };
    const first = call('write', 'item.mjs');
    const second = call('edit', 'item.mjs');
    const events = [first, refusal, second, success];
    const issue = (snapshot, granted = true) => creationIssue(f.cwd, { ...live, granted, eventStart: undefined, eventEnd: undefined }, { ...f.agents.get(task.sessionId).session, snapshotEvents: () => snapshot });
    assert.equal(unresolvedEffects([first, refusal]), false);
    assert.equal(await issue(events), undefined);
    assert.equal(await issue([first, refusal, call('edit', './item.mjs'), success]), undefined);
    assert.ok(await issue([first, refusal, call('edit', 'wrong/../item.mjs'), success]));
    assert.equal(unresolvedEffects([{ ...first, data: { ...first.data, name: 'shell' } }, refusal]), true);
    assert.ok(await issue(events, false));
    assert.ok(await issue([first, refusal, call('edit', 'another.mjs'), success]));
    for (const code of ['UNKNOWN_TOOL', 'UNKNOWN_RESULT', '']) {
        const err = { ...refusal, data: { ...refusal.data, error: { code } } };
        assert.equal(unresolvedEffects([first, err]), true);
        assert.ok(await issue([first, err, second, success]));
    }
    assert.ok(await issue([first, second, success]));
    assert.equal(unresolvedEffects([first, second, success]), true);
});
test('parallel receipts: explicit project requirements override defaults and local requests', async (t) => {
    const { requiresProject, missingNodeEvidence } = await import('../lib/task-verification.mjs');
    assert.equal(requiresProject({}, { original: '只运行 node --test tax.test.mjs' }), false);
    assert.equal(missingNodeEvidence({ parallelId: 'a', role: 'worker', checks: [{ suite: 'node', testFiles: ['tax.test.mjs'], passed: true }] }, { original: '请跑全套测试' }), true);
    for (const original of ['请执行全项目测试', '请跑全套测试', '请运行 node --test 再交付', 'Run the entire test suite']) {
        assert.ok(requiresProject({}, { original }), original);
    }
    const f = await fullFixture(t), { check } = native104(f);
    await writeFile(join(f.cwd, 'owned.test.mjs'), "import test from 'node:test';test('local',()=>{})");
    await writeFile(join(f.cwd, 'broken.test.mjs'), "throw Error('full-failure')");
    const batch = await dispatchBatch(f, [{ id: 'a', prompt: '请运行 node --test 再交付' }, { id: 'b', prompt: 'Fix unrelated issue' }], '请运行 node --test 再交付');
    const a = await f.started(batch.tasks[0]);
    await f.plan(a, 'owned.test.mjs');
    const local = await f.definitions.get('pstack_check').definition.execute({ suite: 'node', checkScope: 'task' }, { agent: f.agents.get(a.sessionId), signal: new AbortController().signal, callId: 'local' });
    assert.equal(local.accepted, false);
    assert.equal((await check(a, 'custom', 'node --version')).passed, true);
    const report = () => f.work(a, { action: 'report', verdict: 'PASS', evidence: 'local' });
    await assert.rejects(report(), { code: 'PSTACK_CHECK_REQUIRED' });
    const result = await check(a, 'node');
    assert.equal(result.passed, false);
    assert.match(result.output, /full-failure/);
    await assert.rejects(report(), { code: 'PSTACK_CHECK_REQUIRED' });
});
async function followFixture(t, failed = false, project = false, declared = true, mixed = false) {
    const f = await fullFixture(t);
    const native = native104(f);
    const put = (file, text) => writeFile(join(f.cwd, file), text);
    await put('basis.txt', '1');
    if (project)
        await put('proof.test.mjs', "import test from 'node:test'; import fs from 'node:fs'; test('price',()=>{if(fs.readFileSync('price.txt','utf8')!=='1')throw Error()})");
    const first = await dispatchBatch(f, [{ id: 'alpha', prompt: 'Run failing trial', stopOnExit: 1 },
        { id: 'beta', prompt: 'Save price', ...(declared ? { outputFile: 'price.txt' } : {}), ...(failed ? { stopOnExit: 1 } : {}) },
        { id: 'publish', prompt: 'Summarize', outputFile: 'summary.md', dependencies: ['alpha', 'beta'] }], project ? '使用 L2 标准验收' : undefined);
    const a = await f.started(first.tasks[0]), b = await f.started(first.tasks[1]);
    const get = (id) => f.tasks.get(f.root, id);
    const verify = async (w, file) => {
        const check = await native.check(w, 'custom', 'test "$(cat ' + file + ')" = 1 && echo verified');
        assert.equal(check.passed, true, JSON.stringify(check));
        await f.work(w, { action: 'report', verdict: 'PASS', evidence: 'verified' });
        f.stop(w);
        await f.sync();
        assert.equal((await get(w.id)).status, 'completed');
    };
    await native.check(a, 'custom', 'exit 1');
    f.stop(a);
    await f.plan(b, 'price.txt', { readFiles: ['basis.txt'], ...(mixed ? { writeScopes: ['price.txt', 'proof.test.mjs'] } : {}) });
    await put('price.txt', '1');
    if (failed) {
        await native.check(b, 'custom', 'exit 1');
        f.stop(b);
        await f.sync();
    }
    else if (mixed) {
        const node = await f.definitions.get('pstack_check').definition.execute({ suite: 'node', checkScope: 'project' }, { agent: f.agents.get(b.sessionId), signal: new AbortController().signal, callId: 'before' });
        assert.equal(node.passed, true);
        await verify(b, 'price.txt');
    }
    else if (project)
        await f.finish(b);
    else
        await verify(b, 'price.txt');
    assert.equal((await get(a.id)).status, 'failed');
    assert.equal((await get(first.tasks[2].id)).sessionId, undefined);
    const rows = [{ id: 'alpha2', prompt: 'Recheck trial', continuesTaskId: a.id },
        { id: 'publish', prompt: 'Summarize', outputFile: 'summary.md', dependencies: ['alpha2'] }];
    const follow = (tasks = rows, followUpOf = first.goalId, text = '并行派独立任务，继续上轮交付，重派失败任务' + (project ? '，使用 L2 标准验收' : '')) => {
        const message = { source: { kind: 'user' }, content: [{ type: 'text', text }] };
        f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
        return f.definitions.get('pstack_task_parallel').definition.execute({ tasks, followUpOf }, { agent: f.root, callId: 'second' });
    };
    return { f, native, first, a, b, get, put, verify, rows, follow };
}
test('cross-round delivery: only retry failed author, preserve successful input across reload and review', async (t) => {
    const { f, native, first, a, b, get, verify, follow } = await followFixture(t);
    const second = await follow(undefined, first.goalId, '继续上轮交付，重派失败任务，使用 L2 标准验收');
    assert.equal(second.tasks.length, 2);
    assert.equal(second.tasks[0].continuesTaskId, a.id);
    const c = second.tasks[1];
    assert.equal(c.carried[0].taskId, b.id);
    assert.ok(c.carried[0].proof);
    assert.equal(c.sessionId, undefined);
    await verify(await f.started(second.tasks[0]), 'basis.txt');
    const worker = await f.started(get(c.id));
    assert.ok(worker.sessionId, JSON.stringify(worker));
    await native.write(worker, 'summary.md', '1');
    await verify(worker, 'summary.md');
    assert.equal((await get(a.id)).status, 'failed');
    assert.equal((await get(b.id)).sessionId, b.sessionId);
    assert.equal((await get(first.tasks[2].id)).status, 'failed');
    const review = await f.started(get('task-6'));
    assert.equal(review.role, 'acceptance');
    assert.equal(review.carried[0].proof, c.carried[0].proof);
    await f.unload();
    const restored = f.make();
    const after = await restored.get(f.root, c.id);
    assert.deepEqual(after.carried, c.carried);
    assert.equal((await restored.get(f.root, a.id)).status, 'failed');
});
for (const kind of ['price.txt', 'basis.txt', 'failed', 'unknown'])
    test('cross-round delivery: prevent launch with stale source ' + kind, async (t) => {
        const { f, follow, rows, put, get, verify, b } = await followFixture(t, kind === 'failed');
        if (kind === 'unknown') {
            await assert.rejects(follow(rows, 'G-99'), /preceding related/);
            await assert.rejects(follow(rows, 'G-1', '新话题，另一个问题，并行派独立任务'), /preceding related/);
            await assert.rejects(follow([{ ...rows[0], continuesTaskId: 'task-99' }, rows[1]]), /Ambiguous/);
            await assert.rejects(follow([{ ...rows[0], id: 'alpha', continuesTaskId: b.id }, { ...rows[1], dependencies: ['alpha'] }]), /Ambiguous/);
            return;
        }
        const second = await follow();
        if (kind !== 'failed')
            await put(kind, '2');
        await verify(await f.started(second.tasks[0]), 'price.txt' === kind ? 'basis.txt' : 'price.txt');
        await f.sync();
        const c = await get(second.tasks[1].id);
        assert.equal(c.sessionId, undefined);
        assert.equal(c.status, 'failed');
        assert.match(c.error, /Unverified or changed/);
        await assert.rejects(readFile(join(f.cwd, 'summary.md')), /ENOENT/);
    });
test('cross-round delivery: failed artifact needs a separate read-only verification and stays pinned', async (t) => {
    const { f, rows, b, follow, get, put, native, verify } = await followFixture(t, true);
    const second = await follow([rows[0], { id: 'beta2', continuesTaskId: b.id, readOnly: true, prompt: 'Verify existing price' }, rows[1]]);
    const [retry, recheck, c] = second.tasks;
    await verify(await f.started(retry), 'basis.txt');
    assert.equal((await get(c.id)).sessionId, undefined);
    const worker = await f.started(recheck);
    assert.deepEqual(worker.recheckFiles, ['price.txt']);
    await verify(worker, 'price.txt');
    assert.equal((await get(b.id)).status, 'failed');
    const publish = await f.started(get(c.id));
    assert.ok(publish.sessionId, JSON.stringify(publish));
    assert.equal(publish.carried[0].taskId, worker.id);
    await put('price.txt', '2');
    await assert.rejects(native.write(publish, 'summary.md', 'bad'), /changed previous/);
});
test('cross-round delivery: input change after check prevents PASS', async (t) => {
    const { f, follow, get, put, native, verify } = await followFixture(t);
    const second = await follow();
    await verify(await f.started(second.tasks[0]), 'basis.txt');
    const c = await f.started(get(second.tasks[1].id));
    await native.write(c, 'summary.md', '1');
    assert.equal((await native.check(c, 'custom', 'cat summary.md')).passed, true);
    await put('basis.txt', 'bad');
    const reply = await f.work(c, { action: 'report', verdict: 'PASS', evidence: 'invalid' });
    assert.equal(reply.accepted, false);
    assert.match(reply.reason, /changed previous/);
});
for (const fault of ['ok', 'checks', 'revision', 'foreign', 'edge']) {
    test('cross-round delivery: pending replay after cold restart ' + fault, async (t) => {
        const { f, rows, b, follow, first } = await followFixture(t);
        const second = await follow([{ id: 'alpha2', prompt: 'Recheck trial' }, rows[1]], first.goalId);
        const [retry, c] = second.tasks;
        const active = await f.started(retry);
        await f.unload();
        const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
        const disk = JSON.parse(await readFile(path, 'utf8'));
        if (fault === 'checks')
            disk.tasks.find((x) => x.id === b.id).checks = [];
        if (fault === 'revision')
            disk.goals[0].revision++;
        if (fault === 'foreign')
            disk.goals[0].parallelOrigin = 'another-root';
        if (fault === 'edge')
            delete disk.tasks.find((x) => x.id === c.id).carried;
        if (fault !== 'ok')
            await writeFile(path, JSON.stringify(disk));
        const restored = f.make();
        await restored.list(f.root);
        const { check } = native104({ ...f, tasks: restored });
        const result = await check(active, 'custom', 'cat basis.txt');
        if (result.passed)
            await f.work(active, { action: 'report', verdict: 'PASS', evidence: 'ok' });
        f.stop(active);
        await restored.list(f.root);
        const after = await f.started(restored.get(f.root, c.id), restored);
        if (fault === 'ok') {
            assert.ok(after.sessionId, JSON.stringify(after));
            assert.equal(after.carried[0].taskId, b.id);
        }
        else {
            assert.equal(after.sessionId, undefined);
            assert.equal(after.status, 'failed');
        }
    });
}
test('cross-round delivery: implicit follow-up keeps old dependencies through acceptance', async (t) => {
    const { f, first, rows, b, native, verify, get } = await followFixture(t);
    const message = { source: { kind: 'user' }, content: [{ type: 'text', text: '并行派独立任务，继续上轮交付，重派失败任务，使用 L2 标准验收' }] };
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
    const second = await f.definitions.get('pstack_task_parallel').definition.execute({
        tasks: [{ id: 'alpha2', prompt: 'Retry trial' }, rows[1]]
    }, { agent: f.root, callId: 'implicit' });
    assert.equal(second.followUpOf, first.goalId);
    assert.equal(second.tasks[1].carried[0].taskId, b.id);
    await verify(await f.started(second.tasks[0]), 'basis.txt');
    const worker = await f.started(get(second.tasks[1].id));
    await native.write(worker, 'summary.md', '1');
    await verify(worker, 'summary.md');
    const review = await f.started(get('task-6'));
    const proof = await native.check(review, 'custom', 'cat summary.md price.txt');
    assert.equal(proof.passed, true);
    await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'verified', coverage: ['verified'] });
    finishChild(f, review);
    f.stop(review);
    await f.sync();
    assert.equal((await f.view()).goals[1].status, 'verified');
});
for (const change of ['own', 'input', 'other'])
    test('cross-round delivery: project evidence needs fresh full run after publication ' + change, async (t) => {
        const { f, follow, native, verify, get, put } = await followFixture(t, false, true);
        const second = await follow();
        await verify(await f.started(second.tasks[0]), 'basis.txt');
        const c = await f.started(get(second.tasks[1].id));
        assert.equal(c.carried[0].projectNode, true);
        await native.write(c, 'summary.md', '1');
        const report = () => f.work(c, { action: 'report', verdict: 'PASS', evidence: 'ok' });
        assert.equal((await report()).accepted, false);
        assert.equal((await native.check(c, 'custom', 'cat summary.md')).passed, true);
        assert.equal((await report()).accepted, false);
        if (change !== 'own')
            await put(change === 'input' ? 'basis.txt' : 'other.txt', 'bad');
        const result = await f.definitions.get('pstack_check').definition.execute({ suite: 'node', checkScope: 'project' }, { agent: f.agents.get(c.sessionId), signal: new AbortController().signal, callId: 'renew' });
        if (change !== 'own') {
            assert.equal(result.accepted, false);
            assert.equal((await report()).accepted, false);
            return;
        }
        assert.equal(result.passed, true, JSON.stringify(result));
        assert.equal(result.testFiles, undefined);
        assert.match(result.output, /price/);
        await report();
        f.stop(c);
        await f.sync();
        assert.equal((await get(c.id)).status, 'completed');
        const review = await f.started(get('task-6'));
        assert.ok(review.sessionId, JSON.stringify(review));
        await put('basis.txt', '2');
        assert.equal((await native.check(review, 'node')).accepted, false);
    });
test('cross-round delivery: exact registered output without outputFile is reusable but read-only', async (t) => {
    const { f, native, follow, verify, get } = await followFixture(t, false, false, false);
    const batch = await follow();
    const [retry, c] = batch.tasks;
    assert.deepEqual(c.carried[0].files, ['price.txt']);
    await verify(await f.started(retry), 'basis.txt');
    const worker = await f.started(get(c.id));
    assert.ok(worker.sessionId);
    await assert.rejects(f.plan(worker, 'price.txt'), /Prior delivery is read-only/);
    await native.write(worker, 'summary.md', '1');
    await verify(worker, 'summary.md');
});
for (const mode of ['alternate', 'same', 'forged', 'missing', 'partial', 'lookup', 'required', 'foreign']) {
    test('guard receipts: native scope result and cold reload ' + mode, async (t) => {
        const f = await fullFixture(t);
        const { hooks } = native104(f);
        await writeFile(join(f.cwd, 'lib.mjs'), 'old');
        await writeFile(join(f.cwd, 'lib.test.mjs'), '');
        const batch = await dispatchBatch(f, [{ id: 'owner', prompt: 'Adjust library and tests', outputFile: mode === 'required' ? 'extra.mjs' : 'lib.mjs' }]);
        const worker = await f.started(batch.tasks[0]);
        const agent = f.agents.get(worker.sessionId);
        const session = agent.session;
        const call = (callId, file_path, name = 'write') => {
            const args = { file_path, content: '// updated' };
            session.events.push({ seq: session.events.length, type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) } });
            return { agent, name, callId, arguments: args };
        };
        const result = (id, isError = false, error) => {
            session.events.push({ seq: session.events.length, type: 'tool/result', data: { error, message: { role: 'tool', source: { kind: 'tool', callId: id },
                        toolCallId: id, isError, content: [{ type: 'text', text: isError ? 'Error: 文件超出当前会话分配的模块范围。' : 'Updated file' }] } } });
        };
        await f.plan(worker, 'lib.mjs');
        const pre = (exec) => hooks.get('tools/pre-execute')(exec, async () => ({ kind: 'allow' }));
        const denial = call('denied', 'extra.mjs');
        if (mode !== 'forged') {
            const answer = await pre(denial);
            assert.equal(answer.kind, 'deny');
            assert.equal(answer.info.code, 'PSTACK_SCOPE_REQUIRED');
        }
        if (mode !== 'missing')
            result('denied', true, mode === 'partial' ? { code: 'EIO' } : undefined);
        await f.sync();
        const file = join(f.cwd, '.pstack/workspace-tasks/root.json');
        const data = JSON.parse(await readFile(file, 'utf8'));
        if (mode !== 'forged')
            assert.equal(data.tasks[0].scopeRefusals[0].callId, 'denied');
        await f.unload();
        if (mode === 'foreign') {
            data.tasks[0].scopeRefusals[0].session = 'wrong';
            await writeFile(file, JSON.stringify(data));
        }
        const restored = f.make();
        await restored.list(f.root);
        const native = native104({ ...f, tasks: restored });
        const target = mode === 'same' ? 'extra.mjs' : 'lib.test.mjs';
        await f.plan(worker, target);
        const success = async (id, path) => {
            const exec = call(id, path);
            const decision = await native.hooks.get('tools/pre-execute')(exec, async () => ({ kind: 'allow' }));
            assert.equal(decision.kind, 'allow');
            await native.hooks.get('tools/execute')(exec, async () => {
                const intent = await native.hooks.get('fs/write-intent')({}, exec, async () => undefined);
                assert.equal(intent?.kind, path === 'extra.mjs' ? 'createIfAbsent' : undefined);
                await writeFile(join(f.cwd, path), exec.arguments.content, { flag: intent ? 'wx' : 'w' });
                return { isError: false };
            });
            result(id);
        };
        await success('fix', 'lib.mjs');
        call('hidden', 'lib.mjs');
        result('hidden', true, { name: 'ToolNotFoundError', code: 'UNKNOWN_TOOL' });
        await success('tests', target);
        if (mode !== 'lookup')
            await success('rewrite', 'lib.mjs');
        const check = mode === 'same' ? await native.check(worker, 'custom', 'grep updated extra.mjs') : await f.check(worker);
        assert.equal(check.passed, true, JSON.stringify(check));
        const reply = await f.work(worker, { action: 'report', verdict: 'PASS', evidence: 'checked' });
        if (mode === 'same' || mode === 'alternate') {
            assert.notEqual(reply.accepted, false, JSON.stringify(reply));
            f.stop(worker);
            assert.equal((await restored.get(f.root, worker.id)).status, 'completed');
        }
        else
            assert.equal(reply.code, 'PSTACK_WRITE_REQUIRED', JSON.stringify(reply));
    });
}
test('cross-round objective: start retry with original artifacts and exit evidence after cold reload', async (t) => {
    const f = await fullFixture(t), native = native104(f);
    const prompt = 'Build an invoice validator and its tests. Run a failing sample once and stop.';
    const batch = await dispatchBatch(f, [{ id: 'validate', prompt, stopOnExit: 1 }, { id: 'other', prompt: 'private unrelated task' }]);
    const worker = await f.started(batch.tasks[0]);
    await native.write(worker, 'invoice.mjs', 'export const validate=()=>false');
    await native.write(worker, 'invoice.test.mjs', '// negative sample');
    const negative = await native.check(worker, 'custom', 'echo PRIVATE_OUTPUT; exit 1');
    assert.equal(negative.stopped, true);
    f.stop(worker);
    await f.finishTask(await f.started(batch.tasks[1]), 'node --version');
    await f.unload();
    const restored = f.make();
    await restored.list(f.root);
    const retry = 'Use the actual input and preserve the negative regression';
    f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message: { source: { kind: 'user' }, content: [{ type: 'text', text: '继续上轮任务，重派失败项，使用 L2 标准验收' }] } });
    const second = await f.definitions.get('pstack_task_parallel').definition.execute({
        followUpOf: batch.goalId, tasks: [{ id: 'retry', continuesTaskId: worker.id, prompt: retry }]
    }, { agent: f.root, callId: 'retry' });
    const active = await f.started(second.tasks[0], restored);
    const brief = (id) => {
        const raw = required(f.calls.findLast(([name, req]) => name === 'prompt' && req.sessionId === id))[1].content[0].text;
        return JSON.parse(raw.split('\n').at(-1));
    };
    const info = brief(active.sessionId);
    assert.equal(info.task, retry);
    assert.equal(info.requestedExit, undefined);
    assert.equal(info.priorAssignment.historicalObjective, prompt);
    assert.equal(info.priorAssignment.taskId, worker.id);
    assert.equal(info.priorAssignment.status, 'failed');
    assert.deepEqual(info.priorAssignment.observedFiles, ['invoice.mjs', 'invoice.test.mjs']);
    assert.equal(info.priorAssignment.checks[0].exitCode, 1);
    assert.match(info.priorAssignment.rule, /CURRENT/);
    assert.doesNotMatch(JSON.stringify(info), /PRIVATE_OUTPUT|private unrelated task/);
    await f.check(active);
    await f.work(active, { action: 'report', verdict: 'PASS', evidence: 'verified' });
    f.stop(active);
    await restored.list(f.root);
    const completed = await restored.get(f.root, active.id);
    assert.equal(completed.status, 'completed', JSON.stringify(completed));
    const review = await f.started(restored.get(f.root, 'task-4'), restored);
    assert.equal(review.role, 'acceptance');
    assert.deepEqual(brief(review.sessionId).replacements[0].priorAssignment, info.priorAssignment);
});
async function unitUntil(condition) {
    const end = Date.now() + 2500;
    while (!condition()) {
        assert.ok(Date.now() < end, 'missing lifecycle transition');
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}
test('unit events: standalone pStack waits for real idle, closeout and own turn, then forgets disposed session', async (t) => {
    const f = await fixture(t);
    const runtime = registerSessionRuntime(f.ctx, f.settings, { isActive: (s) => s.active, ready: async () => null });
    const session = f.root.session;
    session.deriveMessages = () => [];
    const unit = () => runtime.units.get(session.id);
    const seen = [];
    runtime.units.subscribe((u) => seen.push(u.status));
    const status = (value) => f.ctx.hooks.get('agent/status')({ agent: f.root, status: value });
    const state = f.states.get(session.id);
    state.running = true;
    await f.ctx.hooks.get('agent/pre-step')({ agent: f.root, signal: new AbortController().signal }, async () => ({ kind: 'enter', messages: [{ source: { kind: 'user' } }] }));
    status('running');
    await unitUntil(() => unit()?.status === 'running');
    const proof = await runtime.closeout(f.root, 'read-only');
    assert.equal(proof.verdict, 'VERIFIED');
    state.running = false;
    state.queue = [{ id: 'later' }];
    f.ctx.hooks.get('session/event')(session, { seq: 1, type: 'turn/end', data: { reason: { kind: 'completed' } } });
    status('idle');
    await new Promise(r => setImmediate(r));
    assert.notEqual(unit()?.status, 'completed');
    state.queue = [];
    status('idle');
    status('idle');
    await unitUntil(() => unit()?.status === 'completed');
    assert.equal(seen.filter(s => s === 'completed').length, 1);
    assert.ok(seen.includes('verifying'));
    f.ctx.hooks.get('session/disposed')(session);
    assert.equal(unit(), undefined);
});
test('unit events: only the signalled owner is observed, queue and input retain the slot', async (t) => {
    const f = await fullFixture(t);
    const batch = await dispatchBatch(f, [{ id: 'a', prompt: 'Test A' }, { id: 'b', prompt: 'Test B' }]);
    const a = await f.started(batch.tasks[0]), b = await f.started(batch.tasks[1]);
    const get = (w) => f.tasks.units.task('root', w.id);
    const agent = f.agents.get(a.sessionId), state = f.states.get(a.sessionId);
    const status = f.ctx.hooks.get('agent/status');
    const reads = [];
    const controller = f.services.sessionController, original = controller.state;
    controller.state = (args) => { reads.push(args.sessionId); return original(args); };
    status({ agent: { session: { ...agent.session } }, status: 'idle' });
    status({ agent: { session: { ...agent.session, header: { origin: 'subagent' } } }, status: 'idle' });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(reads.length, 0);
    state.running = false;
    state.pendingInput = [{}];
    status({ agent, status: 'idle' });
    status({ agent, status: 'idle' });
    await unitUntil(() => get(a)?.status === 'waiting');
    assert.deepEqual(reads, [a.sessionId]);
    state.pendingInput = [];
    state.queue = [{ id: 'pending' }];
    f.ctx.hooks.get('agent/error')({ agent, error: Error('recoverable') });
    await unitUntil(() => get(a)?.status === 'running');
    assert.equal(reads.includes(b.sessionId), false);
    state.queue = [];
    f.stop(a);
    f.ctx.hooks.get('agent/disposed')({ agent });
    await unitUntil(() => get(a)?.status === 'failed');
    assert.equal(get(b)?.status, 'running');
    assert.equal(reads.includes(b.sessionId), false);
});
test('unit events: sessionless stale publication cascades and notifies once after parent idle without status queries', async (t) => {
    const { f, rows, follow, native, put } = await followFixture(t);
    const batch = await follow([...rows, { id: 'archive', prompt: 'Archive after publishing', dependencies: ['publish'] }]);
    const [retry, publish, archive] = batch.tasks;
    const active = await f.started(retry);
    await f.plan(active, 'basis.txt');
    await put('basis.txt', '2');
    assert.equal((await native.check(active, 'custom', 'cat basis.txt')).passed, true);
    await f.work(active, { action: 'report', verdict: 'PASS', evidence: 'checked' });
    const status = f.ctx.hooks.get('agent/status');
    const notices = () => f.calls.filter(([kind, req]) => kind === 'prompt' && req.sessionId === 'root' && req.requestId.startsWith('root/' + batch.goalId + '/'));
    const root = f.states.get('root');
    root.running = true;
    const transitions = [];
    const units = f.tasks.units;
    units.subscribe((unit) => { if (unit.status === 'failed')
        transitions.push(unit.taskId); });
    f.stop(active);
    const end = { type: 'turn/end', data: { reason: { kind: 'completed' } } };
    f.ctx.hooks.get('session/event')(f.agents.get(active.sessionId).session, end);
    status({ agent: f.agents.get(active.sessionId), status: 'idle' });
    await unitUntil(() => units.task('root', archive.id)?.status === 'failed');
    assert.equal(units.task('root', publish.id)?.sessionId, undefined);
    assert.equal(units.task('root', archive.id)?.sessionId, undefined);
    assert.deepEqual(transitions, [publish.id, archive.id]);
    assert.equal(notices().length, 0);
    root.running = false;
    status({ agent: f.root, status: 'idle' });
    status({ agent: f.root, status: 'idle' });
    await unitUntil(() => notices().length === 1);
    await new Promise(r => setTimeout(r, 35));
    const disk = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    const goal = disk.goals.find((g) => g.id === batch.goalId);
    assert.equal(goal.status, 'failed');
    assert.equal(goal.notified, notices()[0]?.[1].requestId);
    assert.equal(notices().length, 1);
});
test('unit events: controller-free closeout requires native idle and empty step and turn queues', async (t) => {
    const f = await fixture(t);
    delete f.services.sessionController;
    const runtime = registerSessionRuntime(f.ctx, f.settings, { isActive: (s) => s.active, ready: async () => null });
    const session = f.root.session;
    session.deriveMessages = () => [];
    const agent = { session, status: 'running', inbox: { nextTurn: [{}], nextStep: [{}] } };
    const unit = () => runtime.units.get(session.id);
    const notify = async () => {
        f.ctx.hooks.get('agent/status')({ agent, status: agent.status });
        await new Promise(r => setImmediate(r));
    };
    await f.ctx.hooks.get('agent/pre-step')({ agent, signal: new AbortController().signal }, async () => ({ kind: 'enter', messages: [{ source: { kind: 'user' } }] }));
    await notify();
    const proof = await runtime.closeout(agent, 'read-only');
    assert.equal(proof.verdict, 'VERIFIED');
    f.ctx.hooks.get('session/event')(session, { seq: 1, type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await new Promise(r => setImmediate(r));
    assert.notEqual(unit()?.status, 'completed');
    agent.status = 'idle';
    await notify();
    assert.equal(unit()?.status, 'waiting');
    agent.inbox.nextTurn = [];
    await notify();
    assert.equal(unit()?.status, 'waiting');
    agent.inbox.nextStep = [];
    await notify();
    assert.equal(unit()?.status, 'completed');
});
test('unit events: confirmed idle releases a same-cwd peer and a duplicate event cannot dispatch twice', async (t) => {
    const f = await fullFixture(t);
    const peer = addCoordinator(f, 'coord-B');
    await f.tasks.setEnabled('coord-B', true);
    const a = await f.start('owner');
    await f.plan(a, 'shared');
    const b = await pollPeer(f, peer, (await dispatchPeer(f, peer, 'waiter')).tasks[0].id);
    await f.plan(b, 'shared/one');
    const event = (w) => f.ctx.hooks.get('agent/status')({ agent: f.agents.get(w.sessionId), status: 'idle' });
    f.stop(b);
    event(b);
    await unitUntil(() => f.tasks.units.task('coord-B', b.id)?.execution === 'parked');
    await f.work(a, { action: 'report', verdict: 'BLOCKED', evidence: 'unable to complete' });
    f.stop(a);
    event(a);
    event(a);
    await unitUntil(() => f.tasks.units.task('coord-B', b.id)?.status === 'running');
    event(a);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(f.calls.filter(([kind, req]) => kind === 'prompt' && req.sessionId === b.sessionId).length, 2);
});
test('unit events: a late idle response cannot finalize a newer run, error or waiting state', async (t) => {
    const f = await fullFixture(t);
    const task = await f.start('protected');
    const status = f.ctx.hooks.get('agent/status');
    const agent = f.agents.get(task.sessionId);
    const entered = deferred(), gate = deferred();
    const controller = f.services.sessionController, original = controller.state;
    let delayed = true;
    controller.state = async (args) => {
        if (args.sessionId === task.sessionId && delayed) {
            delayed = false;
            entered.resolve();
            await gate.promise;
            return { running: false, queue: [], pendingInput: [] };
        }
        return original(args);
    };
    status({ agent, status: 'idle' });
    await entered.promise;
    f.states.get(task.sessionId).pendingInput = [{}];
    status({ agent, status: 'running' });
    gate.resolve();
    await unitUntil(() => f.tasks.units.task('root', task.id)?.status === 'waiting');
    assert.equal(f.tasks.units.get(task.sessionId)?.taskId, task.id);
});
test('unit events: read-only recheck passes first, later project change blocks publication without a child or parent polling', async (t) => {
    const { f, native, rows, follow, b, put } = await followFixture(t, true, true);
    const batch = await follow([rows[0], { id: 'beta2', continuesTaskId: b.id, readOnly: true, prompt: 'Run all tests' }, rows[1]]);
    const a2 = await f.started(batch.tasks[0]), b2 = await f.started(batch.tasks[1]), c = batch.tasks[2];
    const units = f.tasks.units;
    const finish = async (task) => {
        await f.work(task, { action: 'report', verdict: 'PASS', evidence: 'checked' });
        f.stop(task);
        f.ctx.hooks.get('agent/status')({ agent: f.agents.get(task.sessionId), status: 'idle' });
        await unitUntil(() => units.task('root', task.id)?.status === 'completed');
    };
    assert.equal((await native.check(b2, 'node')).passed, true);
    await finish(b2);
    await f.plan(a2, 'basis.txt');
    await put('basis.txt', '2');
    assert.equal((await native.check(a2, 'custom', 'cat basis.txt')).passed, true);
    f.states.get('root').running = false;
    await finish(a2);
    await unitUntil(() => units.task('root', c.id)?.status === 'failed');
    const notices = () => f.calls.filter(([kind, r]) => kind === 'prompt' && r.requestId.startsWith('root/' + batch.goalId + '/'));
    await unitUntil(() => notices().length === 1);
    assert.equal(units.task('root', c.id)?.sessionId, undefined);
    const path = join(f.cwd, '.pstack/workspace-tasks/root.json');
    await new Promise(r => setTimeout(r, 35));
    const disk = JSON.parse(await readFile(path, 'utf8'));
    const goal = disk.goals.find((g) => g.id === batch.goalId);
    assert.equal(goal.status, 'failed');
    assert.equal(goal.notified, notices()[0]?.[1].requestId);
    assert.match(disk.tasks.find((x) => x.id === c.id).error, /changed previous/);
    assert.equal(notices().length, 1);
});
test('unit events: reused session changes ownership, bounded terminal history never republishes on save', async () => {
    const { createWorkUnits } = await import('../lib/work-units.mjs');
    const control = new AbortController(), units = createWorkUnits(control.signal);
    const previous = { id: 'old', sessionId: 'shared', status: 'completed' };
    const current = { id: 'new', sessionId: 'shared', status: 'running' };
    let calls = 0;
    const stop = units.subscribe(() => { calls++; });
    units.commit('parent', [previous], true);
    assert.equal(calls, 0);
    units.commit('parent', [previous, current]);
    assert.equal(units.get('shared')?.taskId, 'new');
    assert.equal(units.task('parent', 'old')?.status, 'completed');
    assert.equal(calls, 1);
    current.sessionId = 'rotated';
    units.commit('parent', [previous, current]);
    assert.equal(units.get('shared'), undefined);
    assert.equal(units.get('rotated')?.taskId, 'new');
    const history = Array.from({ length: 300 }, (_, i) => ({ id: 'job-' + i, sessionId: 'finished-' + i, status: 'completed' }));
    units.commit('parent', [previous, current, ...history]);
    const count = calls;
    units.commit('parent', [previous, current, ...history]);
    assert.equal(calls, count);
    assert.equal(units.get('finished-0'), undefined);
    assert.equal(units.task('parent', 'job-0'), undefined);
    assert.equal(units.get('rotated')?.status, 'running');
    stop();
    current.status = 'failed';
    units.commit('parent', [current]);
    assert.equal(calls, count);
    control.abort();
    assert.equal(units.get('rotated'), undefined);
});
// The public task summary intentionally omits raw checks.
async function persistedTask(f, id) {
    const disk = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
    const task = disk.tasks.find((t) => t.id === id);
    assert.ok(task?.checks?.length);
    return task;
}
for (const scenario of ['renew', 'input', 'unrelated', 'local', 'late', 'before'])
    test('cross-round delivery: replacement project run renews only its own change ' + scenario, async (t) => {
        const { f, native, follow, get, put, b } = await followFixture(t, false, true, true, true);
        const original = await persistedTask(f, b.id);
        if (scenario === 'before')
            await put('other.txt', 'unexpected');
        const batch = await follow();
        const a = await f.started(batch.tasks[0]);
        const path = scenario === 'input' ? 'basis.txt' : 'trial.test.mjs';
        await f.plan(a, path);
        if (scenario === 'input')
            await native.edit(a, path, '2');
        else
            await native.write(a, path, "import test from 'node:test';test('trial',()=>{})");
        if (scenario === 'unrelated')
            await put('other.txt', 'unexpected');
        const check = await f.definitions.get('pstack_check').definition.execute({ suite: 'node', checkScope: scenario === 'local' ? 'task' : 'project' }, { agent: f.agents.get(a.sessionId), signal: new AbortController().signal, callId: 'after' });
        assert.equal(check.passed, true, JSON.stringify(check));
        await f.work(a, { action: 'report', verdict: 'PASS', evidence: 'checked' });
        f.stop(a);
        await f.sync();
        assert.equal((await get(a.id)).status, 'completed');
        const current = () => get(batch.tasks[1].id);
        if (!['renew', 'late'].includes(scenario)) {
            assert.match((await current()).error, /changed previous/);
            assert.equal((await current()).sessionId, undefined);
            return;
        }
        const c = await f.started(current());
        await native.write(c, 'summary.md', '1');
        assert.equal((await f.work(c, { action: 'report', verdict: 'PASS', evidence: 'published' })).accepted, false);
        if (scenario === 'late')
            await put('trial.test.mjs', '// changed');
        const fresh = await native.check(c, 'node');
        if (scenario === 'late') {
            assert.equal(fresh.accepted, false);
            return;
        }
        assert.equal(fresh.passed, true, JSON.stringify(fresh));
        assert.match(fresh.output, /price/);
        assert.match(fresh.output, /trial/);
        await f.work(c, { action: 'report', verdict: 'PASS', evidence: 'published' });
        f.stop(c);
        await f.sync();
        assert.equal((await current()).status, 'completed');
        assert.ok((await f.started(get('task-6'))).sessionId);
        assert.deepEqual((await persistedTask(f, b.id)).checks, original.checks);
    });
test('delivery alias: reject wrong source, redispatch and reuse the unchanged delivery without a worker', async (t) => {
    const { createNativeTrace } = await import('../lib/native-trace.mjs');
    const { replayTrace } = await import('./trace-replay.mjs');
    const { f, b, a, follow, rows, verify, get, native } = await followFixture(t);
    const trace = createNativeTrace(join(f.cwd, '.pstack', 'traces'), {});
    t.after(async () => { await trace.close(); });
    const requests = () => f.calls.filter(([k, r]) => k === 'prompt' && r.sessionId === b.sessionId).length;
    const prior = async () => JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8')).tasks.find((r) => r.id === b.id);
    const original = await prior(), before = requests();
    const dispatch = (id) => follow([rows[0], { id: 'beta', reuseTaskId: id, prompt: '复用beta交付（原价目表及回归，上轮已完成），不重做。' },
        { ...rows[1], dependencies: ['alpha2', 'beta'] }]);
    await assert.rejects(dispatch(a.id), /verified previous delivery/);
    const batch = await dispatch(b.id);
    assert.equal(batch.tasks.length, 2);
    assert.deepEqual(batch.tasks.map((w) => w.job), ['alpha2', 'publish']);
    assert.equal(batch.reusedDeliveries[0].taskId, b.id);
    const [retry, c] = batch.tasks;
    assert.deepEqual(c.carried[0].checks, original.checks.map((v) => v.id));
    assert.equal(c.sessionId, undefined);
    const active = await f.started(retry);
    await assert.rejects(f.plan(active, 'price.txt'), /read-only/);
    await verify(active, 'basis.txt');
    const publisher = await f.started(get(c.id));
    await native.write(publisher, 'summary.md', '1');
    await verify(publisher, 'summary.md');
    assert.equal(requests(), before);
    assert.equal(await readFile(join(f.cwd, 'price.txt'), 'utf8'), '1');
    assert.deepEqual((await prior()).checks, original.checks);
    assert.deepEqual(await trace.close(), []);
    const replay = replayTrace(await readFile(trace.file, 'utf8'));
    const events = replay.timeline.filter((e) => ['pstack.dispatch', 'pstack.dispatch-failed', 'pstack.receipt'].includes(e.type));
    assert.deepEqual(events.map((e) => e.type), ['pstack.dispatch', 'pstack.dispatch-failed', 'pstack.dispatch', 'pstack.receipt']);
    assert.equal(events[1].causedBy, events[0].id);
    assert.equal(events[1].payload.accepted, false);
    assert.equal(events[3].causedBy, events[2].id);
    assert.deepEqual(events[3].payload.tasks, [retry.id, c.id]);
});
for (const fault of ['stale', 'failed', 'input', 'late', 'another', 'controls', 'work']) {
    test('delivery alias: preserve checks and worker semantics ' + fault, async (t) => {
        const { f, follow, b, put, rows, get, verify } = await followFixture(t, fault === 'failed');
        const row = { id: 'beta', reuseTaskId: b.id, prompt: fault === 'work' ? '复用beta交付（请更新说明），不重做。' : '复用beta交付，上轮已完成，不重做。',
            ...(fault === 'controls' ? { holdSlot: true } : {}) };
        const dispatch = () => follow([rows[0], row, { ...rows[1], dependencies: ['alpha2', 'beta'] },
            ...(fault === 'another' ? [{ id: 'new', prompt: 'Publish', dependencies: ['beta'] }] : [])]);
        if (fault === 'stale')
            await put('price.txt', 'changed');
        if (fault === 'input')
            await put('basis.txt', 'changed');
        if (fault !== 'late') {
            await assert.rejects(dispatch(), fault === 'failed' ? /verified previous/ : fault === 'another' ? /same prior/ : ['work', 'controls'].includes(fault) ? /Retain the previous/ : /changed previous/);
            assert.equal((await f.view()).goals.length, 1);
            return;
        }
        const batch = await dispatch();
        await put('price.txt', 'changed');
        await verify(await f.started(batch.tasks[0]), 'basis.txt');
        const c = await get(batch.tasks[1].id);
        assert.equal(c.status, 'failed');
        assert.equal(c.sessionId, undefined);
    });
}
test('delivery alias: explicit reference survives restart, controls cannot disappear', async (t) => {
    const { f, rows, follow, b } = await followFixture(t);
    const alias = { id: 'beta', reuseDelivery: true, reuseTaskId: b.id, prompt: 'Previous price' };
    const consumer = { ...rows[1], dependencies: ['alpha2', 'beta'] };
    for (const override of [{ readOnly: true }, { holdSlot: true }, { outputFile: 'price.txt' }, { prompt: '复核旧产物' }]) {
        await assert.rejects(follow([rows[0], { ...alias, ...override }, consumer]), /Delivery reuse needs/);
    }
    await assert.rejects(follow([rows[0], alias, consumer, { id: 'other', prompt: 'Wait', afterCheckpoint: 'beta' }]), /Delivery reuse needs/);
    await assert.rejects(follow([rows[0], { ...alias, reuseDelivery: false, prompt: 'Reuse delivery' }, consumer]), /Retain the previous/);
    for (const prompt of ['复用beta交付，不重做，但请修复错误', '复用beta交付，不重做，补测', '复用beta交付，不重做，其他要求', '复用beta交付，另做报告，不重做']) {
        await assert.rejects(follow([rows[0], { id: 'beta', reuseTaskId: b.id, prompt }, consumer]), /Retain the previous/);
    }
    const batch = await follow([rows[0], alias, consumer]);
    const [retry, c] = batch.tasks;
    const worker = await f.started(retry);
    await f.unload();
    const restored = f.make();
    await restored.list(f.root);
    await assert.rejects(f.plan(worker, 'price.txt'), /read-only/);
    const { check } = native104({ ...f, tasks: restored });
    assert.equal((await check(worker, 'custom', 'cat basis.txt')).passed, true);
    await f.work(worker, { action: 'report', verdict: 'PASS', evidence: 'verified' });
    f.stop(worker);
    await restored.list(f.root);
    const after = await f.started(restored.get(f.root, c.id), restored);
    assert.equal(after.carried[0].taskId, b.id);
    assert.equal(after.status, 'running');
    assert.equal((await restored.get(f.root, b.id)).sessionId, b.sessionId);
});
// The first writer settles before its sibling even creates the new module.
// The original project digest therefore cannot be the next round's baseline.
for (const scenario of ['explicit', 'implicit', 'implicit-edit', 'interleaved', 'registered', 'recheck', 'recheck-edit',
    'registered-first', 'registered-first-interleaved', 'registered-first-amend',
    'registered-first-changed-output', 'registered-first-changed-race',
    'required-custom', 'required-custom-edit', 'required-custom-changed-input', 'changed-grant', 'changed-after-edit', 'changed-test', 'changed-input',
    'recheck-changed-test', 'changed-extra', 'changed-failed-output', 'changed-index'])
    test('cross-round project evidence: ' + scenario, async (t) => {
        const f = await fullFixture(t), { write, edit, check } = native104(f);
        if (scenario === 'changed-index')
            privateGit(f.cwd, 'init', '-q');
        const put = (file, body) => writeFile(join(f.cwd, file), body);
        const get = (id) => f.tasks.get(f.root, id);
        const report = (w) => f.work(w, { action: 'report', verdict: 'PASS', evidence: 'verified' });
        const finish = async (w) => {
            await report(w);
            f.stop(w);
            await f.sync();
            assert.equal((await get(w.id)).status, 'completed');
        };
        const project = async (w) => {
            const r = await f.definitions.get('pstack_check').definition.execute({ suite: 'node', checkScope: 'project' }, { agent: f.agents.get(w.sessionId), signal: new AbortController().signal, callId: 'full-' + w.id });
            assert.equal(r.passed, true, JSON.stringify(r));
            assert.equal(r.testFiles, undefined);
            assert.match(r.output, /amount/);
            return r.output;
        };
        const bound = scenario.startsWith('required-custom');
        const verifyAmount = async (w) => {
            await project(w);
            if (bound) {
                const evidence = await f.definitions.get('pstack_check').definition.execute({ suite: 'custom', criterionId: 'C1', script: 'test "$(cat amount.txt)" = 1 && echo verified' }, { agent: f.agents.get(w.sessionId), signal: new AbortController().signal, callId: 'required' });
                assert.equal(evidence.passed, true);
            }
            else
                assert.equal((await check(w, 'custom', 'cat amount.txt')).passed, true);
            await finish(w);
        };
        const amountTest = "import test from 'node:test';import fs from 'node:fs';test('amount',()=>{if(fs.readFileSync('amount.txt','utf8')!=='1')throw Error()})";
        await put('rate.txt', '1');
        await put('amount.test.mjs', amountTest);
        const first = await dispatchBatch(f, [{ id: 'catalog', prompt: 'Check duplicate keys', stopOnExit: 1 },
            { id: 'amount', prompt: 'Save amount', criteria: ['Amount equals 1'], outputFile: 'amount.txt' },
            { id: 'publish', prompt: 'Publish', dependencies: ['catalog', 'amount'] }], '使用 L2 标准验收');
        const a = await f.started(first.tasks[0]), b = await f.started(first.tasks[1]);
        if (scenario === 'recheck')
            await mkdir(join(f.cwd, 'optional'));
        await f.plan(b, 'amount.txt', { readFiles: ['rate.txt'], writeScopes: ['amount.txt', 'amount.test.mjs',
                ...(scenario === 'recheck' ? ['optional.txt', 'optional'] : [])] });
        await put('amount.txt', '1');
        const keySource = "export const unique=keys=>new Set(keys).size===keys.length;if(!unique(process.argv.slice(2)))process.exit(1)";
        const registeredFirst = scenario.startsWith('registered-first');
        const interleaved = scenario.endsWith('interleaved');
        if (registeredFirst)
            await f.plan(a, 'keys.mjs', { writeScopes: ['keys.mjs', 'keys.test.mjs'] });
        if (interleaved)
            await write(a, 'keys.mjs', keySource);
        await verifyAmount(b);
        const original = await persistedTask(f, b.id);
        const prompts = () => f.calls.filter(([k, r]) => k === 'prompt' && r.sessionId === b.sessionId).length;
        const before = prompts();
        const keyTest = "import test from 'node:test';import {unique} from './keys.mjs';test('duplicate',()=>{if(unique(['x','x']))throw Error()})";
        const lostRace = scenario === 'registered-first-changed-race';
        if (lostRace) {
            // Even identical bytes belong to the other writer when it wins creation.
            await assert.rejects(write(a, 'keys.mjs', keySource, () => put('keys.mjs', keySource)), /EEXIST/);
        }
        else if (!interleaved)
            await write(a, 'keys.mjs', keySource);
        await write(a, 'keys.test.mjs', keyTest);
        if (scenario === 'registered-first-amend')
            await edit(a, 'keys.test.mjs', keyTest + '\n');
        if (scenario === 'registered-first-changed-output')
            await put('keys.test.mjs', keyTest + '\n');
        assert.equal((await check(a, 'custom', 'node keys.mjs x x')).stopped, true);
        f.stop(a);
        await f.sync();
        assert.equal((await get(a.id)).status, 'failed');
        if (registeredFirst) {
            const saved = await persistedTask(f, a.id);
            assert.deepEqual(saved.createdFiles.map((c) => c.file), lostRace ? ['keys.test.mjs'] : ['keys.mjs', 'keys.test.mjs']);
        }
        const recheck = scenario.startsWith('recheck');
        const prior = recheck ? [{ id: 'amount', continuesTaskId: b.id, readOnly: true, prompt: 'Recheck amount' }] :
            scenario === 'explicit' ? [{ id: 'amount', reuseTaskId: b.id, reuseDelivery: true, prompt: 'Reuse amount' }] : [];
        const tasks = [{ id: 'retry', continuesTaskId: a.id, prompt: 'Validate distinct keys' }, ...prior,
            { id: 'publish', prompt: 'Publish', outputFile: 'summary.md', dependencies: ['retry', ...prior.map(r => r.id)] }];
        const message = { source: { kind: 'user' }, content: [{ type: 'text', text: '继续上轮，重派失败任务，复用已有交付，使用 L2 标准验收' }] };
        f.ctx.hooks.get('agent/inbox/claimed')({ agent: f.root, message });
        const next = await f.definitions.get('pstack_task_parallel').definition.execute({ tasks, followUpOf: first.goalId }, { agent: f.root, callId: 'next' });
        assert.equal(next.tasks.length, recheck ? 3 : 2);
        const retry = await f.started(next.tasks[0]), out = next.tasks.at(-1);
        if (recheck) {
            const reader = await f.started(next.tasks[1]);
            assert.deepEqual(reader.recheckFiles, ['amount.txt', 'amount.test.mjs']);
            await verifyAmount(reader);
        }
        if (scenario.endsWith('-edit') || scenario === 'changed-grant') {
            await f.plan(retry, 'keys.test.mjs');
            const revised = keyTest + ";test('distinct',()=>{if(!unique(['x','y']))throw Error()})";
            if (scenario === 'changed-grant')
                await put('keys.test.mjs', revised);
            else
                await edit(retry, 'keys.test.mjs', revised);
            if (scenario === 'changed-after-edit')
                await put('keys.test.mjs', revised + '\n');
            assert.match(await project(retry), /distinct/);
        }
        if (scenario.endsWith('changed-test'))
            await put('amount.test.mjs', amountTest + '\n');
        if (scenario.endsWith('changed-input'))
            await put('rate.txt', '2');
        if (scenario === 'changed-extra')
            await put('outside.txt', 'unexpected');
        if (scenario === 'changed-failed-output')
            await put('keys.test.mjs', keyTest + '\n');
        if (scenario === 'changed-index')
            privateGit(f.cwd, 'add', '--', 'rate.txt');
        assert.equal((await check(retry, 'custom', 'node keys.mjs x y && echo verified')).passed, true);
        await finish(retry);
        const publisher = await f.started(get(out.id));
        if (scenario.includes('changed-')) {
            assert.equal(publisher.status, 'failed');
            assert.equal(publisher.sessionId, undefined);
            assert.match(publisher.error, /changed previous/);
            return;
        }
        assert.equal(publisher.status, 'running', publisher.error);
        assert.equal(publisher.carried[0].taskId, recheck ? next.tasks[1].id : b.id);
        const priorId = b.id + '/C1';
        const recheckAmount = (criterionId = priorId, script = 'test "$(cat amount.txt)" = 1 && echo checked') => f.definitions.get('pstack_check').definition.execute({ suite: 'custom', criterionId, script }, { agent: f.agents.get(publisher.sessionId), signal: new AbortController().signal, callId: 'assert-' + criterionId });
        if (bound) {
            const prompt = required(f.calls.findLast(([k, r]) => k === 'prompt' && r.sessionId === publisher.sessionId))[1].content[0].text;
            assert.ok(prompt.includes(priorId) && prompt.includes('Amount equals 1'), prompt);
            await f.plan(publisher, 'summary.md');
            assert.equal((await recheckAmount(a.id + '/C1')).code, 'PSTACK_ARGUMENTS');
            assert.equal((await recheckAmount(b.id + '/C2')).code, 'PSTACK_ARGUMENTS');
            assert.equal((await recheckAmount('C1')).passed, true);
            await assert.rejects(write(publisher, 'summary.md', 'premature'), /task-2\/C1/);
            const ready = await recheckAmount();
            assert.equal(ready.passed, true);
            assert.match(ready.next, /Write only your declared output/);
            assert.equal((await recheckAmount(priorId, 'echo failed && exit 1')).passed, false);
            await assert.rejects(write(publisher, 'summary.md', 'premature'), /task-2\/C1/);
            assert.equal((await recheckAmount()).passed, true);
        }
        if (scenario === 'registered')
            await f.plan(publisher, 'summary.md');
        await write(publisher, 'summary.md', 'verified');
        if (scenario === 'registered')
            await edit(publisher, 'summary.md', 'updated');
        const diagnostic = await check(publisher, 'custom', 'cat summary.md');
        assert.equal(diagnostic.passed, true, JSON.stringify(diagnostic));
        if (bound)
            assert.match(diagnostic.next, /task-2\/C1/);
        else
            assert.match(diagnostic.next, /checkScope=project/);
        assert.equal((await report(publisher)).accepted, false);
        assert.match(await project(publisher), /duplicate/);
        let finalAssertion;
        if (bound) {
            assert.equal((await report(publisher)).accepted, false);
            assert.equal((await recheckAmount('C1')).passed, true);
            assert.equal((await report(publisher)).accepted, false);
            finalAssertion = await recheckAmount();
            assert.equal(finalAssertion.passed, true);
        }
        await finish(publisher);
        const review = await f.started(get(recheck ? 'task-7' : 'task-6'));
        assert.equal(review.role, 'acceptance');
        if (bound) {
            const brief = required(f.calls.findLast(([k, r]) => k === 'prompt' && r.sessionId === review.sessionId))[1].content[0].text;
            assert.ok(brief.includes('priorCriteriaToVerify') && brief.includes('Amount equals 1'));
        }
        assert.equal((await check(review, 'node')).passed, true);
        await f.work(review, { action: 'report', verdict: 'PASS', evidence: 'verified', coverage: ['verified'] });
        finishChild(f, review);
        f.stop(review);
        await f.sync();
        const disk = JSON.parse(await readFile(join(f.cwd, '.pstack/workspace-tasks/root.json'), 'utf8'));
        assert.equal(disk.goals[1].status, 'verified');
        const renewals = disk.goals[1].history.filter((h) => h.event === 'delivery-renewed');
        assert.equal(renewals.length, 1);
        const node = disk.tasks.find((t) => t.id === out.id).checks.find((c) => c.suite === 'node');
        assert.deepEqual(renewals[0].detail, { taskId: out.id, source: publisher.carried[0].taskId, check: node.id, fingerprint: node.fingerprint,
            ...(bound ? { assertions: [finalAssertion.id] } : {}) });
        assert.equal(prompts(), before);
        assert.deepEqual(disk.tasks.find((t) => t.id === b.id).checks, original.checks);
    });
test('parallel checks: a failed criterion cannot be cleared by another or an unlabelled custom check', async (t) => {
    const f = await fullFixture(t);
    native104(f);
    const batch = await dispatchBatch(f, [{ id: 'format', prompt: 'Check fields', criteria: ['Count', 'Order'] },
        { id: 'publish', prompt: 'Publish', dependencies: ['format'] }]);
    const worker = await f.started(batch.tasks[0]);
    await f.plan(worker, 'fields.txt');
    await writeFile(join(f.cwd, 'fields.txt'), 'one two\n');
    let seq = 0;
    const check = (args) => f.definitions.get('pstack_check').definition.execute(args, {
        agent: f.agents.get(worker.sessionId), signal: new AbortController().signal, callId: 'criterion-' + ++seq
    });
    const custom = (script, criterionId) => check({ suite: 'custom', script, ...(criterionId ? { criterionId } : {}) });
    const report = () => f.work(worker, { action: 'report', verdict: 'PASS', evidence: 'Verified count and order' });
    for (const invalid of [await custom('echo invalid', 'C3'), await custom('echo invalid', '1'), await check({ suite: 'node', criterionId: 'C1' })]) {
        assert.equal(invalid.accepted, false);
        assert.equal(invalid.code, 'PSTACK_ARGUMENTS');
    }
    assert.equal((await custom('test "$(wc -w <fields.txt)" -eq 3', 'C1')).passed, false);
    assert.equal((await custom('grep "one two" fields.txt', 'C2')).passed, true);
    const probe = await custom('cat fields.txt');
    assert.equal(probe.passed, true);
    assert.match(probe.next, /custom:C1/);
    await assert.rejects(report(), { code: 'PSTACK_CHECK_REQUIRED' });
    await f.plan(worker, 'fields.txt');
    assert.match((await custom('cat fields.txt')).next, /custom:C1.*custom:C2/);
    await assert.rejects(report(), /custom:C1.*custom:C2/);
    assert.equal((await custom('grep "one two" fields.txt', 'C2')).passed, true);
    assert.equal((await custom('test "$(wc -w <fields.txt)" -eq 2 && echo verified', 'C1')).passed, true);
    await report();
    f.stop(worker);
    await f.sync();
    assert.equal((await f.tasks.get(f.root, worker.id)).status, 'completed');
});
