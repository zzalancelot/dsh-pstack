// Generated from scripts/measure-prompts.mts by npm run build:tools.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { apply } from '../index.js';
import { normalizeConfig } from '../lib/settings.mjs';
import { registerSessionRuntime } from '../lib/session-runtime.mjs';
import { registerWorkspaceTasks } from '../lib/workspace-tasks.mjs';
import { registerDelegation } from '../lib/delegation.mjs';
import { registerCollaboration } from '../lib/collaboration.mjs';
import { registerPillTool } from '../lib/pill-tool.mjs';
import { createReviewDiagnostics } from '#plugin/review-diagnostics.mjs';
import { REVIEW_POLICY } from '../lib/verification.mjs';
const update = process.argv.includes('--update');
if (update && (process.env.CI || process.env.GITHUB_ACTIONS || process.argv.includes('--check'))) {
    throw new Error('Prompt updates are local only and cannot be combined with --check.');
}
const cwd = await mkdtemp(join(tmpdir(), 'pstack-measure-'));
process.env.PSTACK_RUNS_ROOT = join(cwd, 'runs');
const samples = {};
const timings = {};
const routes = ['demo/code', 'demo/review', 'other/fast'];
const configured = {
    verificationCli: 'codex',
    models: { 'feature-refactoring': routes[0], 'bug-fix': routes[0], 'perf-issue': routes[0], hillclimb: routes[2], 'judgment-and-prose': routes[1] },
    pools: { strong: routes.join(','), medium: routes.slice(1).join(','), weak: routes[2] },
};
async function measure(config, profile) {
    const hooks = new Map(), definitions = new Map();
    const settings = normalizeConfig(config);
    const signal = new AbortController().signal;
    const session = (id) => ({ id, header: { cwd }, snapshotEvents: () => [], append() { },
        deriveMessages: () => [{ source: { kind: 'skill-invocation', name: 'pstack' } }] });
    const root = session('root'), worker = session('worker');
    const agent = { session: root, options: { provider: 'demo', model: 'code' } };
    let provider;
    const services = {
        llm: { resolveModelInfo: () => ({ reasoning: { efforts: [{ id: 'high' }] } }), resolveCallConfig() { } },
        subagentModelSelection: { allowedRoutes: () => routes.map(route => { const [provider, model] = route.split('/'); return { provider, model }; }) },
        tools: { register: (definition, options) => definitions.set(definition.name, { definition, options }),
            execute() { }, get: () => ({ parameters: { properties: { provider: {}, model: {}, reasoning_effort: {} } } }) },
        sessions: { get: (id) => id === 'root' ? root : worker, list: () => [] },
    };
    const ctx = { get: (key) => services[key], on: (name, fn) => hooks.set(name, fn), effect() { } };
    apply({ ...ctx, get: (key) => key === 'llm' || key === 'tools' || key === 'sessions' ? services[key] : undefined,
        skills: { registerProvider: (factory) => { provider = factory(); } } }, config);
    assert.ok(provider);
    const entry = (await provider.list()).find(item => item.name === 'pstack');
    assert.ok(entry);
    samples[profile + 'Entry'] = (await provider.get(entry)).content;
    hooks.clear();
    definitions.clear();
    const runtime = registerSessionRuntime(ctx, settings);
    const preStep = hooks.get('agent/pre-step');
    const decision = await preStep({ agent, signal }, async () => ({ kind: 'enter', messages: root.deriveMessages() }));
    samples[profile + 'Preflight'] = decision.messages.at(-1).content[0].text.replaceAll(cwd, '/workspace');
    const invocation = { source: { kind: 'skill-invocation', form: 'instructions', name: 'pstack' },
        content: [{ type: 'text', text: samples[profile + 'Entry'] }] };
    root.deriveMessages = () => [invocation, decision.messages.at(-1)];
    const repeat = (message) => preStep({ agent, signal }, async () => ({ kind: 'enter', messages: [message] }));
    const followup = await repeat({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Continue' }] });
    samples[profile + 'FollowupNotice'] = followup.messages.at(-1).content[0].text.replaceAll(cwd, '/workspace');
    const reentry = await repeat(invocation);
    samples[profile + 'Reentry'] = reentry.messages[0].content[0].text;
    registerDelegation(ctx, runtime);
    const collaboration = { ...settings, runtime };
    registerCollaboration(ctx, collaboration);
    registerPillTool(ctx);
    const denied = new Set();
    const visible = (owner) => [...definitions.values()].filter(({ options, definition }) => options.when({ agent: owner }) && (owner === agent || !denied.has(definition.name)));
    const catalog = (owner = agent) => JSON.stringify(visible(owner)
        .map(({ definition: { name, description, parameters } }) => ({ name, description, parameters })));
    samples[profile + 'Tools'] = catalog();
    if (profile !== 'configured')
        return;
    const verify = definitions.get('pstack_verify').definition;
    for (const n of [20, 5000]) {
        const events = createReviewDiagnostics(600000);
        for (let i = 0; i < n; i++)
            events.output('stdout', '{"type":"item.completed","item":{"type":"reasoning"}}\n');
        const diagnostics = events.finish({ exitCode: 0 });
        // Normalize clock fields to keep the same synthetic payload across runs.
        diagnostics.recentEvents.forEach((event, i) => { event.atMs = i; });
        diagnostics.lastActivityMs = diagnostics.durationMs = n - 1;
        Object.assign(diagnostics.timings, { firstStdoutLineAt: 0, firstEventAt: 0, lastEventAt: n - 1,
            exitAt: n - 1, durationMs: n - 1 });
        const receipt = { id: 'abc', reviewer: 'cli:codex', verdict: 'PASS', summary: 'Regression checks passed.', findings: [],
            diagnostics, evidence: '.pstack/verification/abc.json', fingerprint: 'a'.repeat(64), cacheKey: 'b'.repeat(64), reused: false };
        samples['receipt' + n] = verify.output.render({}, receipt)[0].text;
    }
    const calls = [];
    services.tools.getAll = (owner = agent) => visible(owner).map(({ definition }) => definition);
    const scoped = { restrict({ deny = [] }) {
            deny.forEach(name => denied.add(name));
            return () => denied.clear();
        } };
    const child = { session: worker, inject() { },
        ctx: { get: (name) => name === 'tools' ? scoped : undefined } };
    services.sessionController = {
        create: () => { calls.push('create'); return { sessionId: worker.id }; }, resolveAgent: () => ({ agent: child }),
        state: ({ sessionId }) => ({ running: sessionId === worker.id, queue: [], pendingInput: [] }), cancel() { }, wait() { },
        prompt: (request) => { timings.kickoffMs = performance.now() - start; calls.push('prompt'); samples.workerKickoff = request.content[0].text; return { accepted: true }; },
    };
    const tasks = registerWorkspaceTasks(ctx, settings, runtime);
    await tasks.setEnabled('root', true);
    samples.taskModeTools = catalog();
    const start = performance.now();
    tasks.full.notice(agent, [{ source: { kind: 'user' }, content: [{ type: 'text', text: 'Update src/main.js and test it.' }] }]);
    let task = await definitions.get('pstack_task_create').definition.execute({}, { agent, callId: 'measure', signal });
    timings.receiptMs = performance.now() - start;
    const deadline = Date.now() + 3000;
    while (task.status === 'starting' && Date.now() < deadline) {
        await delay(10);
        task = await tasks.get(agent, task.id);
    }
    hooks.get('session/event')(worker, { type: 'turn/start', data: { turn: 1 } });
    // This catalog records only declarations added by the plugin. Native
    // DSH tools are supplied by the host and measured separately.
    samples.workerIntakeTools = catalog(child);
    assert.deepEqual(visible(child).map(({ definition }) => definition.name), []);
    assert.deepEqual(JSON.parse(samples.workerKickoff), { request: 'Update src/main.js and test it.' });
    if (calls.join(',') !== 'create,prompt')
        throw new Error('Unexpected worker calls: ' + calls);
    if (task.status !== 'running' || !samples.workerKickoff)
        throw new Error(task.error || 'Worker did not start');
}
try {
    await measure({}, 'default');
    await measure(configured, 'configured');
    samples.workerRules = await readFile(new URL('../assets/worker.md', import.meta.url), 'utf8');
    samples.workflow = await readFile(new URL('../assets/SKILL.md', import.meta.url), 'utf8');
    samples.reviewerPolicy = REVIEW_POLICY;
    const bytes = Object.fromEntries(Object.entries(samples).map(([key, value]) => [key, Buffer.byteLength(value)]));
    if (process.argv.includes('--check') || update) {
        // Normalize the Electron launcher and machine-specific paths before hashing.
        const launcher = process.versions.electron ? `ELECTRON_RUN_AS_NODE=1 '${process.execPath}'` : `'${process.execPath}'`;
        const checkout = fileURLToPath(new URL('..', import.meta.url)).slice(0, -1);
        const hashes = Object.fromEntries(Object.entries(samples).map(([key, text]) => [
            key, createHash('sha256').update(text.replaceAll(launcher, "'<node>'").replaceAll(process.execPath, '<node>').replaceAll(checkout, '<checkout>')).digest('hex'),
        ]));
        const baseline = new URL('../tests/prompt-baseline.json', import.meta.url);
        const previous = JSON.parse(await readFile(baseline, 'utf8'));
        const keys = new Set([...Object.keys(previous), ...Object.keys(hashes)]);
        const differences = [];
        for (const key of keys) {
            const before = previous[key], after = hashes[key];
            if (before === after)
                continue;
            const change = before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
            differences.push(`${change} ${key}: ${before?.slice(0, 12) ?? '-'} -> ${after?.slice(0, 12) ?? '-'}`);
        }
        if (!differences.length)
            console.error('Prompt baseline matches all ' + keys.size + ' samples.');
        else {
            for (const line of differences)
                console.error(line);
            if (update) {
                await writeFile(baseline, JSON.stringify(hashes, null, 2) + '\n');
                console.error('Updated tests/prompt-baseline.json. Review its diff before committing.');
            }
            else {
                const message = 'Prompt baseline mismatch. Review node scripts/measure-prompts.mjs --samples. For intentional changes run npm run update:prompts.';
                const names = differences.map(line => line.split(':')[0]).join(', ');
                console.error(process.env.GITHUB_ACTIONS ? '::error file=tests/prompt-baseline.json::' + message + ' ' + names : message);
                process.exitCode = 1;
            }
        }
    }
    const output = process.argv.includes('--samples') ? samples : process.argv.includes('--timings') ? timings : { bytes };
    console.log(JSON.stringify(output, null, 2));
}
finally {
    await rm(cwd, { recursive: true, force: true });
}
