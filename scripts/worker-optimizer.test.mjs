// Generated from scripts/worker-optimizer.test.mts by npm run build:tools.
import { inventory, required } from './fixture-values.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createWorkerOptimizer, purgeRequested } from '#plugin/worker-optimizer.mjs';
import { registerConfigRoute } from '../lib/settings-route.mjs';
async function fixture(t) {
    const home = await mkdtemp(join(tmpdir(), 'pstack-optimization-test-'));
    t.after(() => rm(home, { recursive: true, force: true }));
    const abort = new AbortController();
    t.after(() => abort.abort());
    const hooks = {}, requests = [], mounts = [];
    const services = {
        systemPrompt: { assemble: async () => ({ sections: [
                    { name: 'dsh-purge', text: 'private default-only' },
                    { name: 'harness:source', text: 'private sample delegation' },
                    { name: 'confidential', text: 'private data' },
                ] }) },
        webServer: { register(mount) { mounts.push(mount); return () => { }; } },
        subagentModelSelection: { allowedRoutes: () => [{ provider: 'test', model: 'strong' }] },
        llm: { resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'high' }] } }),
            async *stream(request) {
                requests.push(request);
                yield { type: 'text-delta', text: JSON.stringify({ omit: ['harness:source', 'harness:source'] }) };
                yield { type: 'finish', reason: { kind: 'stop' } };
            } },
    };
    const settings = { pools: { strong: 'test/forbidden,test/strong@high' } };
    const ctx = { get: (key) => services[key], on: (key, fn) => { hooks[key] = fn; },
        fiber: { entry: { options: { config: settings } } }, effect() { } };
    const make = () => createWorkerOptimizer(ctx, abort.signal, home);
    return { make, home, hooks, requests, services, settings, ctx, mounts, abort };
}
test('one authenticated click optimizes with one authorized strong route and persists validated sections', async (t) => {
    const f = await fixture(t), opt = f.make();
    registerConfigRoute(f.ctx, f.settings, null, null, { optimizeWorkers: opt.optimize });
    const post = async (headers) => {
        let status, value = {};
        await f.mounts[0].handler({ method: 'POST', url: '/api/dsh-pstack/optimize-workers', headers }, { writeHead(code) { status = code; }, end(raw) { value = JSON.parse(raw); } });
        return { status, value };
    };
    const headers = { 'x-pstack-action': 'optimize-workers' };
    assert.equal((await post({})).status, 403);
    assert.equal((await post({ ...headers, 'sec-fetch-site': 'cross-site' })).status, 403);
    const [a, b] = await Promise.all([post(headers), post(headers)]);
    assert.equal(a.status, 200);
    assert.deepEqual(a, b);
    assert.equal(a.value.route, 'test/strong');
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].reasoningEffort, 'high');
    assert.equal(f.requests[0].tools, undefined);
    const input = f.requests[0].messages[0].content[0].text;
    assert.match(input, /"chars":25,"topics":\["delegation"\]/);
    assert.doesNotMatch(input, /private|confidential/);
    const saved = opt.profile();
    assert.deepEqual(saved.omit, ['harness:source']);
    assert.doesNotMatch(input, /dsh-purge:capabilities|tool:schedule/);
    f.services.llm.stream = async function* () {
        yield { type: 'text-delta', text: '{"omit":["host:security"]}' };
        yield { type: 'finish', reason: { kind: 'stop' } };
    };
    assert.equal((await post(headers)).status, 502);
    await assert.rejects(opt.optimize({ pools: { strong: 'test/forbidden' } }), /强池/);
    assert.deepEqual(f.make().profile(), saved);
});
test('strong CLI runs from an isolated directory and never receives a workspace task', async (t) => {
    const f = await fixture(t), opt = f.make();
    const binary = join(f.home, 'codex');
    await writeFile(binary, `#!/bin/sh
test "$PWD" != "${process.cwd()}" || exit 4
while [ "$1" != "--output-last-message" ]; do shift; done
grep -q pstack || exit 2
echo '{"omit":["tool:schedule"]}' > "$2"`, { mode: 0o700 });
    await assert.rejects(opt.optimize({ disabledClis: ['codex'], pools: { strong: 'cli:codex' }, cliPaths: { codex: binary } }), /强池/);
    const result = await opt.optimize({ pools: { strong: 'cli:codex' }, cliPaths: { codex: binary } });
    assert.equal(result.route, 'cli:codex');
    assert.equal(f.requests.length, 0);
});
test('startup filters only the assigned worker, restores tools and queues exactly one continuation', async (t) => {
    const f = await fixture(t), opt = f.make();
    await opt.optimize(f.settings);
    let masked = false;
    const queue = [], events = [];
    const agent = { session: { snapshotEvents: () => events }, inject: (m) => queue.push(m),
        ctx: { get: () => ({ restrict({ allow }) {
                    assert.deepEqual(allow, []);
                    masked = true;
                    return () => { masked = false; };
                } }) } };
    const sections = ['host:security', 'dsh-purge', 'tool:schedule', 'computer-use:dsh-cua'].map(name => ({ name, text: name }));
    const run = (session) => f.hooks['system-prompt/assemble']({}, { session }, async () => ({ sections }));
    opt.prepare(agent, opt.profile());
    assert.ok(masked);
    assert.equal((await run({})).sections.length, 4);
    assert.deepEqual((await run(agent.session)).sections, [sections[0]]);
    const next = async () => ({ kind: 'enter', messages: ['user', 'skill-catalog', 'runtime-context'].map(kind => ({ source: { kind } })) });
    const first = await opt.preStep({ agent }, next);
    assert.deepEqual(first.messages.map((m) => m.source.kind), ['user', 'runtime-context', 'pstack-audit']);
    assert.equal(masked, false);
    events.push({ type: 'turn/start' });
    opt.prepare(agent, opt.profile());
    assert.equal(masked, false);
    assert.deepEqual(await opt.preStep({ agent }, next), await next());
    assert.equal(queue.length, 1);
});
test('installed DSH tool capture is empty on first step and respects prior denials on the second', { skip: !process.env.DSH_HOST_MODULE_ROOT }, async (t) => {
    const host = (name) => import(pathToFileURL(join(required(process.env.DSH_HOST_MODULE_ROOT), name, 'lib/index.js')).href);
    const { Context } = await host('cordis');
    const { createScope } = await host('dsh-scope');
    const { ToolsService } = await host('dsh-tools');
    const { NativeToolRegistry } = await host('dsh-tool-registry-native');
    const ctx = new Context();
    ctx.provide('systemPrompt', { tools: () => () => { }, section: () => () => { }, getSectionOrder: () => 0, getContextOrder: () => 0, context: () => () => { } });
    const tools = new ToolsService(ctx);
    tools.setRoot(new NativeToolRegistry());
    for (const name of ['read', 'write'])
        tools.register({ name, description: name, parameters: { type: 'object', properties: {} }, output: { schema: { type: 'object' }, render: () => [] }, execute: async () => ({}) });
    const agent = { session: { snapshotEvents: () => [] }, inject() { } };
    const scope = createScope(ctx, agent);
    agent.ctx = scope.ctx;
    t.after(() => scope.dispose());
    agent.ctx.get('tools').restrict({ deny: ['write'] });
    const f = await fixture(t);
    const opt = createWorkerOptimizer(ctx, f.abort.signal, f.home);
    opt.prepare(agent);
    assert.deepEqual(tools.getAll(agent), []);
    assert.equal(tools.getAll({}).length, 2);
    await opt.preStep({ agent }, async () => ({ kind: 'enter', messages: [] }));
    assert.deepEqual(tools.getAll(agent).map((t) => t.name), ['read']);
    // A subsequent ordinary Lite assignment uses the same DSH scoped host.
    // Its first capture keeps the original write denial and drops protocol tools.
    for (const name of ['bash', 'pstack_route', 'pstack_work', 'pstack_check'])
        tools.register({ name, description: name, parameters: { type: 'object', properties: {} },
            output: { schema: { type: 'object' }, render: () => [] }, execute: async () => ({}) });
    const task = { id: 't', role: 'worker', status: 'running' };
    opt.prepare(agent, undefined, false, () => ({ task }), { taskId: task.id, mode: 'lite', nativeLite: true });
    opt.pool.event(agent.session, { type: 'turn/start' });
    assert.deepEqual(tools.getAll(agent).map((t) => t.name).sort(), ['bash', 'read']);
    assert.equal(tools.getAll({}).length, 6);
    opt.pool.event(agent.session, { type: 'turn/end' });
});
test('installed DSH loop admits a tool-free worker request and continues automatically', { skip: !process.env.DSH_HOST_MODULE_ROOT }, async (t) => {
    const host = (name) => import(pathToFileURL(join(required(process.env.DSH_HOST_MODULE_ROOT), name, 'lib/index.js')).href);
    const { Context } = await host('cordis');
    const { SessionDataService, ArraySessionData } = await host('dsh-session-data');
    const { buildSessionHeader } = await host('dsh-session');
    const ctx = new Context(), data = new SessionDataService(ctx);
    new (await host('dsh-session-store')).SessionStore(ctx);
    await Promise.resolve();
    new (await host('dsh-session-projection')).SessionProjectionRegistry(ctx);
    const { Service } = await host('cordis');
    const agents = new (await host('dsh-agent')).AgentRegistry(ctx);
    await agents[Service.init]();
    const value = (current) => ({ get: () => current });
    const manifest = join(required(process.env.DSH_HOST_MODULE_ROOT), 'dsh-system-prompt', 'package.json');
    const { version } = JSON.parse(await readFile(manifest, 'utf8'));
    // 0.3 uses plain defaults. 0.4 exposes these settings as volatile values.
    const prompt = new (await host('dsh-system-prompt')).SystemPrompt(ctx, {
        ...(/^0[.]3[.]/.test(version) ? {} : {
            includeHarnessIdentity: value(true), includeRuntimeContext: value(true), toolOrder: value(undefined),
        }),
        personaPrefix: value(''), personaSuffix: value(''),
    });
    await prompt[Service.init]();
    const tools = new (await host('dsh-tools')).ToolsService(ctx);
    tools.setRoot(new (await host('dsh-tool-registry-native')).NativeToolRegistry());
    for (const name of ['read', 'write', 'bash', 'mcp__example__unknown'])
        tools.register({ name, description: name, parameters: { type: 'object', properties: {} },
            output: { schema: { type: 'object' }, render: () => [] }, execute: async () => ({}) });
    const requests = [], routes = [], switches = [];
    ctx.provide('subagentModelSelection', { allowedRoutes: () => [{ provider: 'fixture', model: 'backup' }] });
    ctx.provide('llm', { async resolveCallConfig(config) { return config; }, async prepareCall(config) {
            routes.push(config.model);
            return { config, async *stream(request) {
                    requests.push(request);
                    if ([6, 8].includes(requests.length)) {
                        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'TRANSPORT', message: 'reset' } } };
                        return;
                    }
                    yield { type: 'text-delta', index: 0, text: [1, 4].includes(requests.length) ? '{"needs":["filesystem.read"]}' : 'OK' };
                    yield { type: 'finish', reason: { kind: 'stop' } };
                } };
        } });
    prompt.context({ name: 'subagent:identity', order: 100, required: true, text: () => 'ROOT IDENTITY' });
    prompt.context({ name: 'sandbox:policy', order: 80, required: true, text: () => 'KEEP SANDBOX' });
    ctx.on('agent/pre-step', async (_, next) => {
        const decision = await next();
        return { ...decision, messages: [...decision.messages, ...['time-context', 'ptc-mode'].map(kind => ({
                    role: 'user', source: { kind }, content: [{ type: 'text', text: 'EXTRA REMINDER' }]
                }))] };
    }, { prepend: true });
    const loop = new (await host('dsh-agent-loop')).AgentLoop(ctx, { maxParallelToolCalls: 1 });
    await loop[Service.init]();
    const f = await fixture(t);
    const opt = createWorkerOptimizer(ctx, f.abort.signal, f.home);
    let native;
    ctx.provide('tokenMeter', { estimateMessage: () => 100 });
    ctx.on('agent/pre-step', (payload, next) => native?.get(payload.agent.session)
        ? native.step(payload, next) : opt.preStep(payload, next, { sessionId: payload.agent.session.id }), { prepend: true });
    ctx.on('system-prompt/assemble', async (_, _context, next) => {
        const assembly = await next();
        return { ...assembly, sections: [...assembly.sections,
                ...['tool:read', 'tool:subagent', 'context:file-reference', 'app:web-surface', 'harness:source',
                    'ui:deliverable-file-references', 'dsh-purge', 'dsh-purge:capabilities', 'dsh-purge:post', 'computer-use:dsh-cua']
                    .map(name => ({ name, order: 50, text: 'unrelated instruction ' + name }))] };
    }, { global: true, prepend: true });
    const memory = new ArraySessionData({ header: buildSessionHeader('worker-startup'), events: [], inheritedEventCount: 0 }, data);
    const handle = await ctx.agents.createFromData(memory, { mode: 'create', agentOptions: { provider: 'fixture', model: 'test' } });
    t.after(() => handle.dispose());
    const agent = handle.agent;
    // DSH CUA installs a program registry directly on a second scope for
    // this same agent. Even an empty inherited allow list leaves it visible.
    const { createScope } = await host('dsh-scope');
    const own = createScope(agent.ctx, agent);
    t.after(() => own.dispose());
    const entries = ['cua_run_code', 'mcp__local__owned'].map(name => ({ name, description: name,
        parameters: { type: 'object', properties: {} }, output: { schema: { type: 'object' }, render: () => [] },
        execute: async () => ({}) }));
    own.ctx.get('tools').include({ getAll: () => entries, get: (name) => entries.find(t => t.name === name) });
    const scoped = agent.ctx.get('tools');
    const undo = scoped.restrict({ allow: [], deny: ['cua_run_code'] });
    assert.deepEqual(tools.getAll(agent).map((t) => t.name), entries.map(t => t.name));
    undo();
    const root = tools.selectRoot(agent);
    const peer = {};
    const peerTools = tools.getAll(peer);
    ctx.on('session/event', (session, event) => opt.pool.event(session, event));
    const idle = inventory(await opt.pool.scan()).idle;
    await opt.pool.scan({ idle: { ...idle, steps: { ...idle.steps, 'filesystem.read': 1 } } });
    const restoreDispatch = opt.pool.mask(agent, new Set(['read']), false, true);
    assert.deepEqual(tools.getAll(agent).map((t) => t.name), ['read']);
    assert.deepEqual(tools.getAll(peer), peerTools);
    restoreDispatch();
    opt.prepare(agent, undefined, false, () => ({ task: { id: 'test' } }), { taskId: 'test', mode: 'lite' });
    assert.deepEqual(tools.getAll(agent), []);
    assert.deepEqual(tools.getAll(peer), peerTools);
    assert.equal(tools.get('cua_run_code', agent), undefined);
    agent.followup({ id: 'worker-input', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Inspect' }] });
    await agent.whenIdle();
    assert.equal(requests.length, 2, JSON.stringify(agent.session.snapshotEvents().at(-1)));
    const admitted = JSON.stringify(agent.session.snapshotEvents().filter((e) => e.type === 'user/message'));
    assert.ok(!/ROOT IDENTITY|EXTRA REMINDER/.test(admitted), admitted.slice(0, 800));
    assert.match(admitted, /KEEP SANDBOX/);
    assert.equal(requests[0].tools?.length ?? 0, 0);
    assert.deepEqual(requests[1].tools.map((t) => t.name), ['read']);
    assert.ok(!JSON.stringify(requests).includes('unrelated instruction'));
    assert.doesNotMatch(JSON.stringify(requests[0]), /read for files/);
    assert.match(JSON.stringify(requests[1]), /read for files/);
    assert.doesNotMatch(JSON.stringify(requests), /cua_run_code|mcp__local__owned/);
    assert.equal(tools.selectRoot(agent), root);
    assert.equal(tools.get('cua_run_code', agent), entries[0]);
    assert.deepEqual(tools.getAll(peer), peerTools);
    assert.deepEqual((inventory(await opt.pool.scan())).isolation, { status: 'filtered', tools: entries.map(t => t.name) });
    const { isolateHistory } = await import('../lib/worker-history.mjs');
    const { TokenMeter } = await host('dsh-token-meter');
    const env = { get: () => ({ estimateMessage: (m) => TokenMeter.prototype.estimateMessage(m) }) };
    const prior = agent.session.snapshotEvents();
    assert.equal(isolateHistory(env, agent.session, { previousStageId: 'test', eventStart: prior.length }), true);
    assert.ok(agent.session.snapshotEvents().some((e) => e.type === 'user/message' && e.data.id === 'worker-input'));
    assert.ok(!agent.session.deriveMessages().some((m) => m.id === 'worker-input'));
    agent.followup({ id: 'next-input', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Next assignment' }] });
    await agent.whenIdle();
    assert.equal(requests.length, 3);
    assert.match(JSON.stringify(requests[2].messages), /Next assignment/);
    assert.equal(requests[2].tools?.length ?? 0, 0);
    assert.doesNotMatch(JSON.stringify(requests[2]), /read for files|unrelated instruction tool:read/);
    assert.doesNotMatch(JSON.stringify(requests[2].messages), /worker-input|Inspect/);
    assert.match(JSON.stringify(requests[2].messages), /KEEP SANDBOX/);
    const { standardWorkers } = await import('../lib/standard-workers.mjs');
    native = standardWorkers(ctx, { isActive: () => true, taskId: () => 1, transport: (...args) => switches.push(args[3]) }, opt, f.abort.signal);
    const header = { ...buildSessionHeader('native-child'), parentSession: agent.session.id,
        origin: 'subagent', agentPreset: 'pstack-readonly', delegationDepth: 1 };
    const child = await ctx.agents.createFromData(new ArraySessionData({ header, events: [], inheritedEventCount: 0 }, data), { mode: 'create', agentOptions: { provider: 'fixture', model: 'test' } });
    t.after(() => child.dispose());
    native.attach(child.agent);
    assert.ok(native.get(child.agent.session));
    child.agent.followup({ id: 'native-input', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Inspect' }] });
    await child.agent.whenIdle();
    assert.equal(requests.length, 5);
    assert.equal(requests[3].tools?.length ?? 0, 0);
    assert.deepEqual(requests[4].tools.map((t) => t.name).sort(), ['pstack_worker', 'read']);
    assert.doesNotMatch(JSON.stringify(requests[4].tools), /pageId|"page"/);
    native.get(child.agent.session).dispatch = { taskId: 1, route: 'fixture/test', candidates: [
            { route: 'fixture/backup', status: 'available', invocation: { provider: 'fixture', model: 'backup' } }
        ] };
    child.agent.followup({ id: 'native-retry', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Continue' }] });
    await child.agent.whenIdle();
    await new Promise(resolve => setImmediate(resolve));
    await child.agent.whenIdle();
    assert.deepEqual(switches, ['fixture/backup']);
    assert.deepEqual(routes.slice(5), ['test', 'backup']);
    child.agent.followup({ id: 'native-exhausted', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Continue' }] });
    await child.agent.whenIdle();
    assert.deepEqual(switches, ['fixture/backup', undefined]);
    assert.equal(requests.length, 8);
    assert.deepEqual(requests[5].tools.map((t) => t.name), ['pstack_worker']);
    assert.equal(opt.pool.request(agent, 'filesystem.read').status, 'granted');
    // Simulate shutdown between capture and pre-step.
    opt.pool.capture(agent.session);
    assert.deepEqual(tools.getAll(agent).map((t) => t.name), ['read']);
    f.abort.abort();
    assert.equal(tools.selectRoot(agent), root);
    assert.equal(tools.get('cua_run_code', agent), entries[0]);
});
test('no saved plan needed for worker filtering and Full coordinator purge opt-in', async (t) => {
    const f = await fixture(t);
    let prompt = '不要注入 dsh-purge';
    const parent = { snapshotEvents: () => [
            { type: 'agent/inbox/spliced', data: { target: 'next-turn', inserted: [
                        { source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] },
                    ] } }, { type: 'turn/start' },
        ] };
    const opt = createWorkerOptimizer(f.ctx, f.abort.signal, f.home, (s) => s === parent);
    const session = { snapshotEvents: () => [{ type: 'turn/start' }] };
    const sections = ['dsh-purge', 'dsh-purge:capabilities', 'dsh-purge:post', 'computer-use:dsh-cua',
        'deployment:persona-prefix', 'host:security'].map(name => ({ name }));
    const contexts = ['subagent:identity', 'sandbox:policy', 'approval:policy', 'working-directory:current'].map(name => ({ name }));
    const run = (s) => f.hooks['system-prompt/assemble']({}, { session: s }, async () => ({ sections, contexts }));
    opt.prepare({ session });
    assert.deepEqual(await run(session), { sections: sections.slice(-1), contexts: contexts.slice(1) });
    assert.deepEqual((await run(parent)).sections, sections.slice(3));
    assert.deepEqual((await run({})).sections, sections);
    prompt = '请启用 dsh-purge，检查目录';
    assert.deepEqual((await run(parent)).sections, sections);
    const prior = parent.snapshotEvents();
    parent.snapshotEvents = () => [...prior, { type: 'turn/end' }, { type: 'turn/start' }];
    assert.deepEqual((await run(parent)).sections, sections.slice(3));
    opt.prepare({ session }, undefined, purgeRequested(prompt));
    assert.deepEqual((await run(session)).sections, [...sections.slice(0, 3), sections.at(-1)]);
    assert.equal(purgeRequested('不要启用 dsh-purge'), false);
    assert.equal(purgeRequested('分析 dsh-purge 提示词'), false);
});
test('worker prompt follows visible tools, grants, browser leases and role changes in one session', async (t) => {
    const f = await fixture(t), opt = f.make();
    const events = [], session = { snapshotEvents: () => events };
    const agent = { session, inject() { }, ctx: { get: () => ({ restrict: () => () => { } }) } };
    const task = { role: 'worker', title: 'Read package metadata', writeScopes: ['src'],
        resourcePools: [{ name: 'web', guardTools: ['browser_click'] }] };
    const current = () => ({ task, goal: { objective: 'Read package metadata' } });
    const sections = ['context:file-reference', 'tool:bash', 'tool:read', 'tool:write', 'tool:edit',
        'tool:apply_patch', 'tool:glob', 'tool:grep', 'tool:subagent', 'ui:deliverable-file-references',
        'harness:source', 'app:web-surface', 'tool:bridge-browser', 'host:security'].map(name => ({ name, text: name }));
    const contexts = ['sandbox:policy', 'approval:policy', 'harness:source', 'app:web-surface'].map(name => ({ name }));
    const declarations = ['read', 'glob', 'grep', 'write', 'browser_click'].map(name => ({ name }));
    const run = () => f.hooks['system-prompt/assemble']({}, { session, toolStep: { declarations: events.length ? declarations : [] } }, async () => ({ sections, contexts }));
    const names = async () => (await run()).sections.map((s) => s.name);
    opt.prepare(agent, undefined, false, current);
    assert.deepEqual(await run(), { sections: [sections.at(-1)], contexts: contexts.slice(0, 2) });
    events.push({ type: 'turn/start' });
    await opt.preStep({ agent }, async () => ({ kind: 'enter', messages: [] }));
    const basic = ['context:file-reference', 'host:security'];
    assert.deepEqual(await names(), basic);
    const hint = (await run()).sections[0].text;
    assert.match(hint, /read for files, glob for paths, grep for content/);
    assert.ok(hint.length < 150);
    task.granted = true;
    assert.deepEqual(await names(), [basic[0], 'tool:write', basic[1]]);
    task.resourceLease = { resources: [{ name: 'web' }] };
    assert.ok((await names()).includes('tool:bridge-browser'));
    task.resourceLease = undefined;
    task.role = 'acceptance';
    task.prompt = 'delivery evidence: DSH Web GUI';
    assert.deepEqual(await names(), basic);
    task.role = 'worker';
    opt.prepare(agent, undefined, false, () => ({ ...current(), readOnly: true }));
    task.prompt = 'inspect DSH source';
    assert.deepEqual(await names(), [basic[0], 'harness:source', basic[1]]);
    task.prompt = 'inspect DSH Web GUI';
    assert.deepEqual(await names(), [basic[0], 'harness:source', 'app:web-surface', basic[1]]);
    assert.deepEqual((await run()).contexts, contexts);
    assert.equal(sections[0].text, 'context:file-reference');
});
test('strong classification only receives anonymous features and cannot grant access', async (t) => {
    const f = await fixture(t);
    f.services.tools = { getAll: () => [{ name: 'mcp__confidential__operation', description: 'secret issue branch' }] };
    f.services.llm.stream = async function* (request) {
        const body = request.messages[0].content[0].text;
        assert.doesNotMatch(body, /secret|confidential|private sample/);
        assert.match(body, /"signals":\["issue","branch"\]/);
        yield { type: 'text-delta', text: '{"omit":["tool:goal"],"categories":["git"]}' };
        yield { type: 'finish', reason: { kind: 'stop' } };
    };
    const opt = f.make();
    assert.equal((await opt.optimize(f.settings)).classified, 1);
    const fresh = f.make();
    assert.equal(required((inventory(await fresh.pool.scan())).rows.find((r) => r.kind === 'tool')).category, 'git');
    assert.deepEqual(await fresh.pool.scan({ candidates: true }), []);
});
test('ordinary Lite receives a compact first prompt without a role, handshake or report instruction', async (t) => {
    const f = await fixture(t), opt = f.make();
    const session = { id: 'ordinary', snapshotEvents: () => [] };
    let identity;
    const prompt = { getContextOrder: () => 1, context(value) { identity = value; return () => { }; } };
    const definitions = ['read', 'edit', 'bash', 'apply_patch', 'pstack_work', 'pstack_check'];
    let denied = [];
    const available = () => definitions.filter(n => !denied.includes(n)).map(name => ({ name }));
    f.services.tools = { getAll: available };
    const scoped = { restrict({ deny }) { denied = deny; return () => { denied = []; }; } };
    const agent = { session, ctx: { get: (name) => name === 'systemPrompt' ? prompt : scoped } };
    const task = { id: 't', role: 'worker', status: 'starting' };
    const job = { taskId: task.id, mode: 'lite', nativeLite: true };
    opt.prepare(agent, undefined, false, () => ({ task }), job);
    opt.pool.event(session, { type: 'turn/start' });
    assert.deepEqual(available().map(t => t.name), ['read', 'edit', 'bash']);
    assert.equal(identity?.text(), '');
    const sections = ['host:security', 'tool:read', 'tool:edit', 'tool:bash', 'tool:apply_patch', 'subagent:identity']
        .map(name => ({ name, text: name }));
    const assembly = await f.hooks['system-prompt/assemble']({}, { session, toolStep: { declarations: available() } }, async () => ({ sections }));
    assert.deepEqual(assembly.sections.map((s) => s.name), ['host:security', 'tool:read', 'tool:edit', 'tool:bash']);
    assert.match(assembly.sections[1].text, /read for files/);
    const next = async () => ({ kind: 'enter', messages: [{ source: { kind: 'user' } }] });
    assert.deepEqual(await opt.preStep({ agent }, next), await next());
});
test('hosts without injection expose only the capability entry before execution', async (t) => {
    const f = await fixture(t), opt = f.make(), session = { snapshotEvents: () => [] };
    let denied = [];
    f.services.tools = { getAll: () => ['pstack_work', 'read', 'bash'].filter(n => !denied.includes(n)).map(name => ({ name })) };
    const agent = { session, ctx: { get: () => ({ restrict({ deny }) {
                    denied = deny;
                    return () => { denied = []; };
                } }) } };
    opt.prepare(agent, undefined, false, () => ({ task: { id: 't' } }), { taskId: 't', mode: 'lite' });
    opt.pool.event(session, { type: 'turn/start' });
    assert.deepEqual(f.services.tools.getAll().map((t) => t.name), ['pstack_work']);
    const first = await opt.preStep({ agent }, async () => ({ kind: 'enter', messages: [] }));
    assert.match(first.messages.at(-1).content[0].text, /action="capabilities"/);
    assert.equal(opt.pool.request(agent, 'read').status, 'granted');
    opt.pool.event(session, { type: 'step/end' });
    assert.deepEqual(f.services.tools.getAll().map((t) => t.name), ['pstack_work', 'read']);
});
test('unsupported agent-owned tool filtering identifies the plugin and removes the inherited mask', async (t) => {
    const f = await fixture(t), opt = f.make();
    let masked = false;
    const session = { id: 'owned', snapshotEvents: () => [] };
    const agent = { session, inject() { }, ctx: { get: () => ({ restrict() {
                    masked = true;
                    return () => { masked = false; };
                } }) } };
    f.services.tools = { getAll: () => [{ name: 'custom_plugin_tool' }] };
    assert.throws(() => opt.prepare(agent), /残留工具 custom_plugin_tool/);
    assert.equal(masked, false);
    assert.deepEqual((inventory(await opt.pool.scan())).isolation, { status: 'blocked', tools: ['custom_plugin_tool'] });
});
test('a late declaration cannot leak into the first request or bypass the next capability selection', async (t) => {
    const f = await fixture(t), opt = f.make();
    const session = { id: 'late', snapshotEvents: () => [] };
    const agent = { session, inject() { }, ctx: { get: () => ({ restrict: () => () => { } }) } };
    opt.prepare(agent, undefined, false, () => ({ task: { id: 't' } }), { taskId: 't', mode: 'lite' });
    const run = (name) => f.hooks['system-prompt/assemble']({}, { session, toolStep: { declarations: [{ name }] } }, async () => ({ sections: [] }));
    await assert.rejects(run('late_tool'), /残留工具 late_tool/);
    await opt.preStep({ agent }, async () => ({ kind: 'enter', messages: [] }));
    await assert.rejects(run('bash'), /残留工具 bash/);
    await run('pstack_work');
});
test('worker removes host reminders by source while retaining sandbox, approval and user text', async (t) => {
    const f = await fixture(t), opt = f.make();
    const session = { snapshotEvents: () => [] };
    const agent = { session, inject() { }, ctx: { get: () => ({ restrict: () => () => { } }) } };
    opt.prepare(agent);
    const sections = [{ name: 'sandbox:policy', text: 'read-only' }, { name: 'subagent:identity', text: 'root agent' }, { name: 'approval:policy', text: 'never' }];
    const next = async () => ({ kind: 'enter', messages: [
            { source: { kind: 'user' }, content: [{ type: 'text', text: 'time-context request' }] },
            { source: { kind: 'ptc-mode' } }, { source: { kind: 'time-context' } },
            { source: { kind: 'runtime-context', sections }, content: [{ type: 'text', text: 'read-only\nroot agent\nnever' }] },
        ] });
    for (let i = 0; i < 2; i++) {
        const result = await opt.preStep({ agent }, next);
        assert.doesNotMatch(JSON.stringify(result), /root agent|ptc-mode|"time-context"/);
        assert.match(result.messages[1].content[0].text, /read-only\s+never/);
        assert.equal(result.messages[0].content[0].text, 'time-context request');
    }
});
test('worker reads first capability selection from current step history before next capture', async (t) => {
    const f = await fixture(t), opt = f.make();
    const events = [], session = { snapshotEvents: () => events };
    const names = ['glob', 'read', 'write', 'pstack_work'];
    const masks = [];
    f.services.tools = { getAll: () => names.filter(n => masks.every(m => !m.has(n))).map(name => ({ name })) };
    const agent = { session, inject() { }, ctx: { get: () => ({ restrict({ allow, deny }) {
                    const mask = new Set(allow ? names : deny);
                    masks.push(mask);
                    return () => masks.splice(masks.indexOf(mask), 1);
                } }) } };
    const task = { id: 'task-1', status: 'starting' };
    opt.prepare(agent, undefined, false, () => ({ task, readOnly: true }), { taskId: task.id, mode: 'lite' });
    assert.deepEqual(f.services.tools.getAll(), []);
    await opt.preStep({ agent }, async () => ({ kind: 'enter', messages: [] }));
    events.push({ type: 'assistant/message', data: { turn: 1, step: 1, message: {
                content: [{ type: 'text', text: '{"needs":["filesystem.read","filesystem.write"]}' }],
            } } });
    opt.pool.event(session, { type: 'step/end', data: { turn: 1, step: 1 } });
    assert.deepEqual(f.services.tools.getAll().map((t) => t.name), ['glob', 'read', 'pstack_work']);
});
test('unidentified calls cannot authorize history replacement', async () => {
    const { isolateHistory, retireToolHints } = await import('../lib/worker-history.mjs');
    const ctx = { get: () => ({ estimateMessage: () => 1000 }) };
    const task = { sessionId: 'worker', native: true, eventStart: 1 };
    for (const id of [undefined, '', null]) {
        const assistant = { role: 'assistant', content: [{ type: 'tool-call', name: 'read', id }] };
        const result = { role: 'tool', toolCallId: id, content: [{ type: 'text', text: 'x'.repeat(2000) }] };
        const events = [null,
            { seq: 1, type: 'assistant/message', data: { turn: 1, step: 1, message: assistant } },
            { seq: 2, type: 'tool/result', data: { turn: 1, step: 1, message: result } },
        ];
        const session = { id: 'worker', surface: { nodes: [1, 2] }, eventAt: (seq) => events[seq],
            isOwnSeq: () => true, snapshotEvents: () => events.slice(1), deriveEventMessage: (e) => e.data.message,
            append: () => assert.fail('must retain an incomplete exchange') };
        assert.equal(isolateHistory(ctx, session, { ...task, eventStart: 3, previousStageId: 'prev' }), false);
        retireToolHints(ctx, session, new Set(['filesystem.read']));
        assert.deepEqual(session.surface.nodes, [1, 2]);
    }
});
test('retiring read tools preserves all complete research results', async () => {
    const { retireToolHints } = await import('../lib/worker-history.mjs');
    const events = [], replaced = [];
    function add(type, payload) {
        events.push({ seq: events.length, type, data: { turn: 1, step: 1, ...payload } });
    }
    for (const id of ['first', 'second']) {
        add('assistant/message', { message: { role: 'assistant', content: [{ type: 'tool-call', name: 'read', id }] } });
        add('tool/call', { name: 'read', callId: id, arguments: JSON.stringify({ file_path: id }) });
        const text = '1: ' + 'x'.repeat(5000) + '\n2: last\n\n(End of file - total 2 lines)\n</content>';
        add('tool/result', { message: { role: 'tool', toolCallId: id, content: [{ type: 'text', text }] } });
    }
    const session = { id: 'worker', surface: { nodes: events.map(e => e.seq) }, eventAt: (seq) => events[seq],
        snapshotEvents: () => events, deriveEventMessage: (e) => e.data.message,
        append: (batch) => { for (const [type, data] of batch)
            if (type === 'compaction/prune')
                replaced.push(...data.shadowedSeqs); } };
    retireToolHints({ get: () => ({ estimateMessage: () => 1000 }) }, session, new Set(['filesystem.read']));
    assert.deepEqual(replaced, []);
});
test('retiring tools keeps original DSH results across tool groups', async () => {
    const { retireToolHints } = await import('../lib/worker-history.mjs');
    const { session, ctx, nodes, add } = historyFixture();
    for (const name of ['read', 'glob', 'grep', 'edit', 'write', 'browser_snapshot', 'pstack_check']) {
        add('assistant/message', { role: 'assistant', content: [{ type: 'tool-call', id: name, name }] });
        const text = name + 'x'.repeat(16000) + 'END';
        const seq = add('tool/result', { role: 'tool', toolCallId: name, content: [{ type: 'text', text }] });
        retireToolHints(ctx, session, new Set(['filesystem.read', 'filesystem.write', 'browser']));
        assert.equal(nodes.at(-1), seq);
        assert.equal(session.eventAt(seq).data.message.content[0].text, text);
    }
});
test('idle projection removes only named tool hints from a mixed system update', async () => {
    const { retireToolHints } = await import('../lib/worker-history.mjs');
    const message = { role: 'system', source: { kind: 'system-prompt',
            sections: ['sandbox:policy', 'tool:browser_click', 'approval:policy', 'tool:read']
                .map((name, contentIndex) => ({ name, contentIndex })) },
        content: ['sandbox', 'browser hints', 'approval', 'read hints'].map(text => ({ type: 'text', text })) };
    const event = { type: 'system/message', seq: 1, data: { message } };
    const changes = [];
    const session = { id: 'worker', surface: { nodes: [1] }, eventAt: () => event, snapshotEvents: () => [event],
        deriveEventMessage: () => message, append(batch) { changes.push(...batch); } };
    const ctx = { get: () => ({ estimateMessage: () => 100 }) };
    retireToolHints(ctx, session, new Set(['browser']));
    assert.equal(changes[1][0], 'system/message');
    const update = changes[1][1].message;
    assert.deepEqual(update.content.map((part) => part.text), ['sandbox', 'approval', 'read hints']);
    assert.deepEqual(update.source.sections.map((s) => s.contentIndex), [0, 1, 2]);
    assert.equal(message.content.length, 4);
});
test('optimizer skips a disabled provider even when DSH authorizes its strong model', async (t) => {
    const f = await fixture(t);
    await assert.rejects(f.make().optimize({ ...f.settings, disabledProviders: ['test'] }), /强池/);
    assert.equal(f.requests.length, 0);
});
test('a CLI pool model overrides the global selection in the actual optimizer command', async (t) => {
    const f = await fixture(t);
    const binary = join(f.home, 'codex');
    await writeFile(binary, `#!/bin/sh
[ "$1" = "exec" ] && [ "$2" = "--model" ] && [ "$3" = "pool-model" ] || exit 4
while [ "$1" != "--output-last-message" ]; do shift; done
grep -q pstack || exit 2
echo '{"omit":["tool:schedule"]}' > "$2"
echo '{"type":"turn.completed","model":"served-model"}'`, { mode: 0o700 });
    const result = await f.make().optimize({ pools: { strong: 'cli:codex@pool-model' },
        cliModels: { codex: 'global-model' }, cliPaths: { codex: binary } });
    assert.equal(result.route, 'cli:codex@pool-model');
    assert.equal(result.cliModel.requested, 'pool-model');
    assert.equal(result.cliModel.reported, 'served-model');
});
function historyFixture() {
    const events = [];
    const nodes = [];
    const add = (type, message, meta = {}) => {
        const seq = events.length;
        events.push({ type, seq, data: { ...(type === 'user/message' ? message : { message }), ...meta } });
        nodes.push(seq);
        return seq;
    };
    const session = { id: 's', surface: { nodes }, eventAt: (seq) => events[seq],
        snapshotEvents: () => events, isOwnSeq: () => true,
        deriveEventMessage: (e) => e.data.message ?? e.data,
        append(batch) {
            for (const [type, data, options] of batch) {
                const seq = events.length;
                events.push({ type, data, seq, ...options });
                if (!options?.surfaceOp)
                    continue;
                const { startSeq, endSeq } = options.surfaceOp;
                const start = nodes.indexOf(startSeq), end = nodes.indexOf(endSeq);
                assert.ok(start >= 0 && end >= start);
                nodes.splice(start, end - start + 1, seq);
            }
        } };
    return { session, events, nodes, add, ctx: { get: () => ({ estimateMessage: () => 100 }) } };
}
test('task isolation retains every native registry delta and policy message', async () => {
    const { isolateHistory } = await import('../lib/worker-history.mjs');
    const { session, ctx, nodes, events, add } = historyFixture();
    const registry = (type, toolName) => add('developer/message', {
        role: 'developer', source: { kind: 'tool-registry' }, content: [{ type, toolName }]
    });
    const policy = add('developer/message', { role: 'developer', source: { kind: 'tool-registry' },
        content: [{ type: 'text', text: 'Policy survives' }] });
    const unique = registry('tool-removal', 'web');
    for (let i = 0; i < 200; i++) {
        registry('tool-addition', 'read');
        add('user/message', { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'prior' }] });
        registry('tool-removal', 'read');
    }
    const last = nodes.at(-1);
    const current = add('user/message', { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'current' }] });
    isolateHistory(ctx, session, { previousStageId: 'prev', eventStart: current });
    assert.ok([policy, unique, last, current].every(seq => nodes.includes(seq)));
    assert.equal(nodes.filter(seq => events[seq].type === 'developer/message').length, 402);
    assert.ok(!nodes.includes(3));
    assert.equal(events[3].data.content[0].text, 'prior');
});
test('large batches preserve native reads, recent results and errors after idle eviction', async () => {
    const { retireToolHints } = await import('../lib/worker-history.mjs');
    const { session, ctx, nodes, add } = historyFixture();
    const read = (step, isError = false) => {
        const id = 'read-' + nodes.length;
        add('assistant/message', { role: 'assistant', content: [{ type: 'tool-call', id, name: 'read' }] }, { turn: 1, step });
        return add('tool/result', { role: 'tool', toolCallId: id, isError,
            content: [{ type: 'text', text: id + 'x'.repeat(4000) }] }, { turn: 1, step });
    };
    const first = read(1), failed = read(1, true);
    for (let i = 0; i < 6; i++)
        read(2);
    const latest = read(3);
    const before = [...nodes];
    retireToolHints(ctx, session, new Set(['filesystem.read']));
    assert.deepEqual(nodes, before);
    assert.ok(nodes.includes(first) && nodes.includes(failed) && nodes.includes(latest));
});
test('coordinator folds only authenticated, answered notifications and keeps verbatim public history', async () => {
    const { pruneCoordinator } = await import('../lib/worker-history.mjs');
    const { session, ctx, nodes, add, events } = historyFixture();
    const goals = [], retained = [], folded = [];
    for (let i = 1; i <= 8; i++) {
        const id = 'G-' + i, notified = 's/' + id + '/1/verified/task-' + i;
        goals.push({ id, revision: 1, status: 'verified', notified });
        const input = add('user/message', { source: { kind: 'user', rpcId: i === 1 ? 'other' : notified },
            role: 'user', content: [{ type: 'text', text: '[pstack-result] ' + 'x'.repeat(1800) }] });
        const answer = add('assistant/message', { role: 'assistant', content: [{ type: 'text', text: 'Answer ' + i }] });
        add('turn/end', {}, { reason: { kind: i === 2 ? 'max-tokens' : 'completed' } });
        nodes.pop();
        retained.push(answer);
        if (i <= 2 || i > 6)
            retained.push(input);
        else
            folded.push(input);
    }
    pruneCoordinator(ctx, session, goals);
    assert.ok(retained.every(seq => nodes.includes(seq)));
    assert.ok(folded.every(seq => !nodes.includes(seq) && events[seq].data.content[0].text.length > 1800));
    const length = events.length;
    pruneCoordinator(ctx, session, goals);
    assert.equal(events.length, length);
});
test('worker isolation keeps native runtime snapshots intact', async () => {
    const { isolateHistory } = await import('../lib/worker-history.mjs');
    const { session, ctx, nodes, add } = historyFixture();
    const snapshot = (policy, suffix = ':') => {
        const sections = ['working-directory:current', 'sandbox:policy', 'approval:policy', 'subagent:identity']
            .map(name => ({ name, text: name === 'sandbox:policy' ? policy : name }));
        const text = '<system-reminder>\nThe following information describes your current session' +
            suffix + '\n\n' + sections.map(s => s.text).join('\n\n') + '\n</system-reminder>';
        return add('user/message', { role: 'user', source: { kind: 'runtime-context', form: 'snapshot', sections },
            content: [{ type: 'text', text }] });
    };
    const initial = snapshot('restricted');
    const extra = snapshot('restricted', ': additional instructions');
    const latest = snapshot('restricted', '. It replaces earlier versions of this context, including any retained in conversation summaries.');
    const changed = snapshot('read-only');
    isolateHistory(ctx, session, { previousStageId: 'previous', eventStart: nodes.length });
    assert.deepEqual(nodes, [initial, extra, latest, changed]);
});
test('terminal failure notices retain every diagnostic and leave verifier receipts untouched', async () => {
    const { checkNotice } = await import('../lib/workspace-checks.mjs');
    const diagnostics = { suite: 'runtime', terminal: true, passed: false, id: 'probe', exitCode: 7,
        shellExitCode: 0, failures: [{ name: 'exit', exitCode: 7 }], output: 'exit=7\nexit=0', durationMs: 134 };
    const receipt = Object.freeze({ ...diagnostics, fingerprint: 'project', outputHash: 'log', commandHash: 'script', at: 42 });
    assert.deepEqual(checkNotice(receipt), diagnostics);
    assert.equal(receipt.outputHash, 'log');
    const incomplete = { ...receipt, terminal: false };
    assert.equal(checkNotice(incomplete), incomplete);
});
test('create display removes only an exact single task duplicate and preserves the service result', async () => {
    const { createNotice } = await import('../lib/coordinator-messages.mjs');
    const first = { id: 'T', goalId: 'G', capabilities: { read: true }, status: 'running' };
    const receipt = { ...first, message: 'accepted', accepted: true };
    const service = { ...receipt, tasks: [structuredClone(first)] };
    assert.deepEqual(createNotice(service), receipt);
    assert.equal(service.tasks.length, 1);
    for (const tasks of [[first, first], [{ ...first, extra: 2 }], [{ ...first, capabilities: { read: false } }]]) {
        const value = { ...service, tasks };
        assert.equal(createNotice(value), value);
    }
});
test('long native reads remain citable past the previous character cutoff', async () => {
    const { evidenceIndex } = await import('../lib/workspace-evidence.mjs');
    const { session, add } = historyFixture();
    const task = { sessionId: session.id, eventStart: 0 };
    add('tool/call', {}, { name: 'read', callId: 'one', arguments: JSON.stringify({ file_path: 'src/service.ts' }) });
    const text = '<path>/project/src/service.ts</path>\n<type>file</type>\n<content>\n1: ' + 'x'.repeat(10000) + '\n2: last\n</content>';
    add('tool/result', { role: 'tool', toolCallId: 'one', content: [{ type: 'text', text }] });
    const [record] = evidenceIndex(session, task);
    assert.equal(record?.from, 1);
    assert.equal(record?.to, 2);
});
test('mixed registry deltas preserve the latest state of each tool and all unknown fields', async () => {
    const { isolateHistory } = await import('../lib/worker-history.mjs');
    const { session, ctx, nodes, events, add } = historyFixture();
    const read = { type: 'tool-addition', toolName: 'read' };
    const write = { type: 'tool-removal', toolName: 'write' };
    const registry = (content) => add('developer/message', {
        role: 'developer', source: { kind: 'tool-registry' }, content
    }, { headerSeq: 17 });
    const original = registry([read, write]);
    const unknown = registry([{ ...read, policy: 'preserve' }, write]);
    const last = registry([{ type: 'tool-removal', toolName: 'read' }]);
    isolateHistory(ctx, session, { previousStageId: 'previous', eventStart: nodes.length });
    const view = events[nodes[0]];
    assert.deepEqual(view.data.message.content, [read, write]);
    assert.equal(view.type, 'developer/message');
    assert.equal(view.data.headerSeq, 17);
    assert.equal(events[original].data.headerSeq, 17);
    if (process.env.DSH_HOST_MODULE_ROOT) {
        const host = await import(pathToFileURL(join(process.env.DSH_HOST_MODULE_ROOT, 'dsh-session', 'lib/index.js')).href);
        host.validateSessionEventData?.(view, 'preserved removal');
    }
    assert.deepEqual(nodes.slice(1), [unknown, last]);
    assert.deepEqual(events[original].data.message.content, [read, write]);
});
test('separate archived groups retain the current-assignment boundary across policy messages', async () => {
    const { isolateHistory } = await import('../lib/worker-history.mjs');
    const { session, ctx, nodes, events, add } = historyFixture();
    const old = () => add('user/message', { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'obsolete' }] });
    old();
    const policy = add('system/message', { role: 'system', content: [{ type: 'text', text: 'Keep read-only' }] });
    old();
    const current = old();
    isolateHistory(ctx, session, { previousStageId: 'previous', eventStart: current });
    assert.deepEqual(nodes.filter(id => id <= current), [policy, current]);
    const notices = nodes.filter(id => id > current).map(id => events[id].data.content[0].text);
    assert.equal(notices.length, 2);
    assert.ok(notices.every(text => /archived/i.test(text) && /current assignment only/i.test(text) && text.length <= 40));
});
test('mixed registry updates keep the original header when an addition survives', async () => {
    const { isolateHistory } = await import('../lib/worker-history.mjs');
    const { session, ctx, nodes, events, add } = historyFixture();
    const changes = ['read', 'write'].map(toolName => ({ type: 'tool-addition', toolName }));
    for (const content of [changes, changes.slice(1)])
        add('developer/message', {
            role: 'developer', source: { kind: 'tool-registry' }, content
        }, { headerSeq: 17 });
    isolateHistory(ctx, session, { previousStageId: 'previous', eventStart: nodes.length });
    const view = events[nodes[0]];
    assert.equal(view.data.headerSeq, 17);
    assert.deepEqual(view.data.message.content, changes);
    if (process.env.DSH_HOST_MODULE_ROOT) {
        const host = await import(pathToFileURL(join(process.env.DSH_HOST_MODULE_ROOT, 'dsh-session', 'lib/index.js')).href);
        host.validateSessionEventData?.(view, 'preserved addition');
    }
});
test('only successful Node summaries elide individual timings and preserve the original log', async () => {
    const { checkNotice } = await import('../lib/workspace-checks.mjs');
    const output = '✔ task (5ms) (0.123456ms)\n  ✔ nested (1ms)\nlog (3ms)\nℹ pass 2\nℹ duration_ms 4';
    const value = Object.freeze({ terminal: true, suite: 'node', passed: true, id: 'ok', outputHash: 'hash', output });
    assert.deepEqual(checkNotice(value), { terminal: true, suite: 'node', passed: true, id: 'ok',
        output: '✔ task (5ms)\n  ✔ nested\nlog (3ms)\nℹ pass 2\nℹ duration_ms 4' });
    for (const extra of [{ passed: false }, { suite: 'custom' }, { terminal: false }])
        assert.equal(checkNotice({ ...value, ...extra }).output, output);
    assert.equal(value.output, output);
});
test('PASS guidance tracks the latest check per suite against the current fingerprint', async () => {
    const { checkStatus } = await import('../lib/workspace-checks.mjs');
    const row = (suite, passed, fingerprint = 'current') => ({ suite, passed, fingerprint });
    const checks = [row('node', true, 'old'), row('runtime', false), row('inspect', false), row('inspect', true)];
    assert.deepEqual(checkStatus(checks, 'current').missing, ['node', 'runtime']);
    assert.deepEqual(checkStatus([...checks, row('runtime', true), row('node', true)], 'current').missing, []);
    assert.deepEqual(checkStatus([...checks, row('inspect', false)], 'current').missing, ['node', 'runtime', 'inspect']);
    assert.equal(checkStatus(undefined, 'current').latest.size, 0);
});
test('custom assertions accept only exact criterion IDs in this task', async () => {
    const { isCriterionId } = await import('#plugin/check-identity.mjs');
    const criteria = ['zero', 'multiple'];
    for (const id of ['C1', 'C2'])
        assert.equal(isCriterionId(id, criteria), true);
    for (const id of ['C0', 'C3', 'C01', 'c1', 'C1 ', 'C1\n', 'zero', 1, null, undefined])
        assert.equal(isCriterionId(id, criteria), false);
    assert.equal(isCriterionId('C1', undefined), false);
});
test('custom assertions are superseded by launch order only within their criterion', async () => {
    const { checkStatus, checkNotice } = await import('../lib/workspace-checks.mjs');
    const { recoveryChecks } = await import('../lib/worker-delivery.mjs');
    const failed = { suite: 'custom', criterionId: 'C1', id: 'first', passed: false, at: 20,
        terminal: true, commandHash: 'original', output: 'failed', outputHash: 'one', fingerprint: 'current' };
    const other = { ...failed, id: 'second', criterionId: 'C2', passed: true };
    const probe = { suite: 'custom', id: 'probe', passed: true, fingerprint: 'current' };
    const checks = [failed, other, probe];
    const task = { granted: true, writeScopes: [], baseline: { fingerprint: 'current' }, checks };
    assert.deepEqual(checkStatus(checks, 'current').missing, ['custom:C1']);
    assert.equal(recoveryChecks(task, 'current'), undefined);
    const retry = { ...failed, id: 'retry', passed: true, at: 10, commandHash: 'corrected', output: 'ok' };
    checks.push(retry);
    assert.deepEqual(checkStatus(checks, 'current').missing, []);
    assert.deepEqual(recoveryChecks(task, 'current')?.checks, ['retry', 'second', 'probe']);
    assert.equal(checkNotice(retry).criterionId, 'C1');
    assert.deepEqual(checkStatus([...checks, { ...other, fingerprint: 'old' }], 'current').missing, ['custom:C2']);
    assert.deepEqual(checkStatus([...checks, { ...retry, terminal: false, passed: false }], 'current').missing, ['custom:C1']);
    assert.deepEqual(checkStatus([...checks, { ...probe, passed: false }, retry], 'current').missing, ['custom']);
});
test('stage evidence and repair signatures distinguish identical scripts for different criteria', async () => {
    const { validateStages, hasReportEvidence } = await import('../lib/workspace-checks.mjs');
    const { repairDecision } = await import('../lib/workspace-repair.mjs');
    const first = { suite: 'custom', id: 'first', criterionId: 'C1', passed: true, terminal: true,
        commandHash: 'same', output: 'proof', fingerprint: 'current' };
    const other = { ...first, id: 'other', criterionId: 'C2', passed: false };
    const stage = [{ name: 'zero', evidence: 'verified', verdict: 'PASS', checkId: first.id }];
    validateStages({ checks: [first, other] }, stage, 'current');
    const retry = { ...other, criterionId: 'C1', commandHash: 'corrected' };
    assert.throws(() => validateStages({ checks: [first, retry] }, stage, 'current'), /stale stage/);
    assert.equal(hasReportEvidence({ checks: [{ ...first, terminal: false }, other] }, 'current'), false);
    const signature = (criterionId) => {
        const result = repairDecision({ parallel: true, original: 'edit', revision: 1 }, [], { checks: [{ ...other, criterionId }] }, { id: 'owner' });
        assert.ok('signature' in result);
        return result.signature;
    };
    assert.notEqual(signature('C1'), signature('C2'));
});
test('pre-write recovery refreshes idle tools once for the current writable grant only', async (t) => {
    const f = await fixture(t), opt = f.make();
    const names = ['read', 'write', 'edit', 'pstack_work'];
    const masks = [];
    f.services.tools = { getAll: () => names.filter(n => masks.every(m => !m.has(n))).map(name => ({ name })) };
    const session = { snapshotEvents: () => [] };
    const agent = { session, inject() { }, ctx: { get: () => ({ restrict({ deny }) {
                    const mask = new Set(deny);
                    masks.push(mask);
                    return () => masks.splice(masks.indexOf(mask), 1);
                } }) } };
    const task = { id: 'task', role: 'worker', taskType: 'development', status: 'running',
        granted: true, writeScopes: ['src'], resumedBeforeWrite: false };
    const view = { task, readOnly: false };
    opt.pool.bind(agent, { taskId: task.id, directWorker: true }, () => view);
    const visible = () => f.services.tools.getAll().map((item) => item.name);
    opt.pool.capture(session);
    assert.ok(!visible().includes('write'));
    task.resumedBeforeWrite = true;
    view.readOnly = true;
    opt.pool.capture(session);
    assert.ok(!visible().includes('write'));
    view.readOnly = false;
    task.granted = false;
    opt.pool.capture(session);
    assert.ok(!visible().includes('write'));
    task.granted = true;
    opt.pool.capture(session);
    assert.deepEqual(visible(), names);
    for (let step = 1; step <= 32; step++)
        opt.pool.event(session, { type: 'step/end', data: { turn: 2, step } });
    assert.ok(!visible().includes('write'));
});
test('568 shared prompt policy preserves authority, opt-in and live tools across roles and reuse', async (t) => {
    const f = await fixture(t);
    const makeSession = () => ({ snapshotEvents: () => [{ type: 'turn/start' }] });
    const parent = makeSession(), standard = makeSession(), session = makeSession(), peer = makeSession();
    const opt = createWorkerOptimizer(f.ctx, f.abort.signal, f.home, s => s === parent ? 'full' : s === standard);
    const sections = ['host:security', 'sandbox:policy', 'approval:policy', 'task:original', 'pstack:protocol',
        'tool:schedule', 'tool:read', 'dsh-purge', 'dsh-purge:post', 'harness:source'].map(name => ({ name, text: 'PRIVATE' }));
    const contexts = [{ name: 'dsh-purge', complete: true }, { name: 'tool:schedule', retire: true }, { name: 'dsh-purge:post' }];
    const run = async (target, tools = ['read']) => {
        const result = await f.hooks['system-prompt/assemble']({}, { session: target, toolStep: { declarations: tools.map(name => ({ name })) } }, async () => ({ sections, contexts }));
        assert.deepEqual(result.sections.slice(0, 5), sections.slice(0, 5));
        assert.deepEqual(result.contexts.slice(0, 2), contexts.slice(0, 2));
        return result.sections.map((s) => s.name);
    };
    assert.ok(!(await run(parent)).includes('tool:read'));
    assert.ok((await run(standard)).includes('tool:read'));
    const current = () => ({ task: { role: 'worker', prompt: 'Read DSH source' } });
    opt.prepare({ session }, { omit: ['harness:source', 'tool:schedule', 'dsh-purge', 'tool:schedule'] }, true, current);
    const names = await run(session, ['schedule', 'read']);
    assert.ok(names.includes('dsh-purge:post') && names.includes('tool:schedule') && !names.includes('harness:source'));
    const reasons = opt.explain(session);
    assert.ok(reasons.some((r) => r.reason === 'manual-profile' && r.name === 'harness:source'));
    assert.doesNotMatch(JSON.stringify(reasons), /PRIVATE/);
    assert.deepEqual(opt.explain(peer), []);
    opt.prepare({ session }, undefined, false, current);
    assert.deepEqual(opt.explain(session), []);
    const reused = await run(session, []);
    assert.ok(!reused.includes('dsh-purge') && !reused.includes('tool:read') && reused.includes('harness:source'));
    assert.ok((await run(session)).includes('tool:read'));
    assert.throws(() => opt.prepare({ session }, { omit: ['approval:policy'] }), /无效/);
    opt.dispose(session);
    assert.deepEqual(opt.explain(session), []);
    assert.deepEqual((await run(peer)), sections.map(s => s.name));
});
test('568 Standard defers duplicate transport events to native recovery and stops on cancellation or unknown effects', async (t) => {
    const f = await fixture(t);
    const { standardWorkers } = await import('../lib/standard-workers.mjs');
    const parent = { id: 'parent', snapshotEvents: () => [] };
    f.services.sessions = { get: () => parent };
    const events = [{ type: 'turn/start', data: { turn: 1 }, seq: 0 }];
    const agent = { session: { id: 'child', header: { parentSession: 'parent', origin: 'subagent', agentPreset: 'pstack-readonly' }, snapshotEvents: () => events },
        followup: () => assert.fail('unexpected plugin retry') };
    let blocked = 0, delegated = 0;
    const workers = standardWorkers(f.ctx, { isActive: () => true, transport: () => blocked++ }, f.make(), f.abort.signal);
    workers.attach(agent);
    const ctrl = new AbortController();
    const finish = (attemptId, next) => f.hooks['agent/request-finish']({
        agent, signal: ctrl.signal, turn: 1, step: 1, attemptId, reason: { kind: 'error', failure: { code: 'TRANSPORT' } }
    }, next);
    const native = async () => { delegated++; return { kind: 'retry' }; };
    assert.deepEqual(await Promise.all([finish('a', native), finish('a', native)]), [{ kind: 'retry' }, { kind: 'retry' }]);
    assert.equal(delegated, 1);
    assert.equal(blocked, 0);
    events.push({ type: 'llm/retry', seq: 1, data: { turn: 1, step: 1 } });
    await finish('b', async () => undefined);
    assert.equal(blocked, 0);
    events.push({ type: 'tool/call', seq: 2, data: { name: 'write', callId: 'unknown' } });
    await finish('c', native);
    assert.equal(delegated, 1);
    assert.equal(blocked, 1);
    events.push({ type: 'tool/result', seq: 3, data: { message: { toolCallId: 'unknown', isError: false, content: [] } } });
    assert.equal(await finish('d', async () => { ctrl.abort(); return { kind: 'retry' }; }), undefined);
    assert.equal(blocked, 1);
});
test('P1 Standard checks write aliases before native retry and accepts successful receipts', async (t) => {
    const f = await fixture(t);
    const { standardWorkers } = await import('../lib/standard-workers.mjs');
    const parent = { id: 'parent', snapshotEvents: () => [] };
    f.services.sessions = { get: () => parent };
    const blocked = [];
    const workers = standardWorkers(f.ctx, { isActive: () => true, transport: (_, id) => blocked.push(id) }, f.make(), f.abort.signal);
    for (const name of ['write_file', 'edit_file'])
        for (const failure of [true, false]) {
            const id = name + String(failure);
            const events = [{ type: 'turn/start', seq: 0, data: { turn: 1 } }, { type: 'tool/call', seq: 1, data: { name, callId: 'write' } },
                { type: 'tool/result', seq: 2, data: { message: { source: { callId: 'write' }, isError: failure, content: [] } } }];
            const agent = { session: { id, header: { parentSession: 'parent', origin: 'subagent', agentPreset: 'pstack-readonly' }, snapshotEvents: () => events },
                followup: () => assert.fail('must not replay a mutation') };
            workers.attach(agent);
            let native = 0;
            await f.hooks['agent/request-finish']({ agent, signal: f.abort.signal, turn: 1, step: 2, attemptId: 'attempt',
                reason: { kind: 'error', failure: { code: 'TRANSPORT' } } }, async () => { native++; return { kind: 'retry' }; });
            assert.equal(native, failure ? 0 : 1);
            assert.equal(blocked.includes(id), failure);
        }
});
