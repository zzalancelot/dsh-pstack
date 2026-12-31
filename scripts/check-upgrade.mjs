#!/usr/bin/env node
// Generated from scripts/check-upgrade.mts by npm run build:tools.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const name = 'ds-harness-pstack';
const baseline = '3caa38b168d6368bad89ee2506d377fc384fe9a8';
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
const save = (path, data) => writeFile(path, JSON.stringify(data) + '\n');
async function checkUpgrade() {
    const root = process.cwd();
    const repack = process.argv.includes('--repack');
    const { version } = await json(join(root, 'package.json'));
    const tmp = await mkdtemp(join(tmpdir(), 'pstack-upgrade-'));
    const env = {
        PATH: process.env.PATH, HOME: tmp, USERPROFILE: tmp, TMPDIR: tmp,
        DSH_HOME: join(tmp, 'profile'), DSH_PSTACK_CACHE_KEY_DIR: join(tmp, 'keys'),
        npm_config_cache: join(tmp, 'npm-cache'), npm_config_offline: 'true',
        npm_config_userconfig: join(tmp, '.npmrc'), npm_config_update_notifier: 'false',
    };
    const run = (cmd, args, cwd = tmp) => execFileSync(cmd, args, { cwd, env, maxBuffer: 32 * 1024 * 1024 });
    const npm = (args, cwd) => run(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, cwd);
    async function pack(dir, target) {
        await mkdir(target);
        const [report] = JSON.parse(npm(['pack', '--ignore-scripts', '--json', '--pack-destination', target], dir).toString());
        return join(target, report.filename);
    }
    try {
        assert.doesNotMatch(String(npm(['pack', '--help'])), /Usage:\s+pnpm pack/i, 'Use the npm CLI for this check');
        let old = join(root, 'artifacts', 'refactor', name + '-0.70.3.tgz');
        if (repack || !existsSync(old)) {
            const source = join(tmp, 'baseline');
            await mkdir(source);
            run('git', ['archive', '--format=tar', '-o', join(tmp, 'source.tar'), baseline], root);
            run('tar', ['-xf', 'source.tar', '-C', source]);
            old = await pack(source, join(tmp, 'old'));
        }
        let current = join(root, 'artifacts', name + '-' + version + '.tgz');
        if (repack || !existsSync(current))
            current = await pack(root, join(tmp, 'current'));
        const entry = (archive) => run('tar', ['-xOf', archive, 'package/index.js']);
        assert.ok(!entry(old).equals(entry(current)), 'Expected two distinct plugin builds');
        await save(join(tmp, 'package.json'), { private: true, type: 'module' });
        await mkdir(env.DSH_HOME);
        await copyFile(new URL(import.meta.url), join(tmp, 'probe.mjs'));
        for (const [stage, archive] of [['baseline', old], ['upgrade', current], ['rollback', old]]) {
            // Keep node_modules and the lockfile. Both builds may have the same version.
            npm(['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', archive]);
            const installed = join(tmp, 'node_modules', name);
            assert.ok(entry(archive).equals(await readFile(join(installed, 'index.js'))), stage + ' installed the wrong build');
            // A new process drops module and in-memory caches at each host restart.
            process.stdout.write(run(process.execPath, ['probe.mjs', stage]));
        }
    }
    finally {
        await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
}
function profileFile(name) {
    assert.ok(process.env.DSH_HOME);
    return join(process.env.DSH_HOME, name);
}
async function configuration(stage, load) {
    const { readConfiguration, saveConfiguration } = await load('settings-persistence');
    const file = profileFile('settings.json');
    const original = {
        alias: 'legacy', autoAuthorizeModels: false, models: { custom: 'demo/old', 'bug-fix': 'inherit' },
        cliPaths: { codex: '/example/custom-cli' }, stageLimits: { revisions: 7, futureBudget: 60 },
        futureOption: { retain: true },
    };
    if (stage === 'baseline')
        await save(file, original);
    const entry = { options: { config: await json(file) } };
    const editor = { async edit(_, change) { await save(file, change(await json(file))); } };
    const { raw, revision, config } = readConfiguration({ fiber: { entry }, get: () => editor }, {});
    const expected = structuredClone(original);
    if (stage !== 'baseline')
        expected.discussionAgents = 2;
    if (stage === 'rollback') {
        expected.stageLimits.executionTokens = 12;
        expected.models['bug-fix'] = 'demo/new';
    }
    assert.deepEqual(raw, expected);
    assert.deepEqual(config.aliases, ['legacy']);
    assert.equal(config.autoAuthorizeModels, false);
    if (stage === 'rollback')
        return;
    const patch = stage === 'baseline' ? { discussionAgents: 2 }
        : { stageLimits: { executionTokens: 12 }, models: { 'bug-fix': 'demo/new' } };
    await saveConfiguration(editor, entry, revision, patch);
    await assert.rejects(saveConfiguration(editor, entry, revision, { discussionAgents: 5 }), { status: 409 });
}
async function ledger(stage, load) {
    const { createRunLedger, readRunLedger } = await load('run-ledger');
    if (stage !== 'rollback') {
        const ledger = createRunLedger();
        const session = { id: 'primary', snapshotEvents: () => [] };
        ledger.start(session, process.cwd(), stage, []);
        ledger.event(session, { seq: 0, type: 'assistant/message', data: {
                turn: 1, step: 1, message: { source: { provider: 'demo', model: 'old' } },
                usage: { inputTokens: 20, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 },
            } });
        ledger.outcome(session, 'verification', { verdict: 'ISSUES' });
        ledger.event(session, { seq: 1, type: 'turn/end', data: { reason: { kind: 'completed' } } });
        await ledger.flush();
    }
    const { runs, unreadable } = await readRunLedger();
    assert.equal(unreadable, 0);
    assert.deepEqual(runs.map((run) => run.taskId).sort(), stage === 'baseline' ? ['baseline'] : ['baseline', 'upgrade']);
    for (const run of runs) {
        assert.deepEqual(run.tokens, { input: 20, output: 2, cacheRead: 3, cacheWrite: 4, total: 29 });
        assert.deepEqual(run.sessions[0].verification, ['ISSUES']);
        assert.equal(run.models[0].name, 'demo/old');
    }
}
async function history(stage, load) {
    const { historyPlan, recallHistory } = await load('history');
    const file = profileFile('session.json');
    const payload = 'original output '.repeat(10000);
    if (stage === 'baseline') {
        const events = [];
        const add = (type, data, surfaceOp) => events.push({ type, data, surfaceOp, seq: events.length });
        add('turn/start', { turn: 1 });
        add('user/message', { source: { kind: 'pstack-audit' }, content: [] }, 'append');
        add('assistant/message', { turn: 1, step: 1, message: { content: [
                    { type: 'reasoning', text: 'excluded' }, { type: 'tool-call', name: 'read', id: 'a', arguments: '{}' },
                ] } }, 'append');
        add('tool/result', { turn: 1, step: 1, message: { source: { callId: 'a' }, content: [{ type: 'text', text: payload }] } }, 'append');
        add('assistant/message', { turn: 1, step: 2, message: { content: [{ type: 'text', text: 'done' }] } }, 'append');
        add('turn/end', { turn: 1, reason: { kind: 'completed' } });
        add('turn/start', { turn: 3 });
        const [, [type, data, intent]] = historyPlan(events, [1, 2, 3, 4], 3, (m) => JSON.stringify(m.content).length / 4);
        events.push({ type, data, seq: events.length, ...intent });
        await save(file, events);
    }
    const events = await json(file);
    const session = { readEvents: async () => events, surface: { nodes: [events.length - 1] },
        deriveEventMessage: (event) => event.data.message, isOwnSeq: () => true };
    let offset = 0, text = '';
    do {
        const page = await recallHistory(session, { id: 2, offset });
        text += page.text;
        assert.ok(page.nextOffset === null || page.nextOffset > offset);
        offset = page.nextOffset;
    } while (offset !== null);
    assert.deepEqual(JSON.parse(text), { name: 'read', arguments: '{}', output: [payload] });
}
async function review(stage, load, normalizeConfig) {
    const { verifyProject } = await load('verification');
    const cwd = join(process.cwd(), 'review');
    if (stage === 'baseline') {
        await mkdir(cwd);
        await writeFile(join(cwd, 'source.js'), 'export const value = 1\n');
    }
    const cli = profileFile('reviewer');
    if (stage === 'baseline')
        await writeFile(cli, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const settings = normalizeConfig({ verificationCli: 'codex', cliPaths: { codex: cli } });
    // Package version contributes to the review key. A future release must
    // preserve the old receipt but run a fresh review when the key changes.
    const { version } = await json(new URL(import.meta.resolve(name + '/package.json')));
    const reuse = stage !== 'baseline' && version === '0.70.3';
    const result = await verifyProject(settings, cwd, 'upgrade fixture', AbortSignal.timeout(10000), {
        probeVersion: async () => 'fixture-1',
        async runReviewer(_, args) {
            assert.equal(reuse, false, 'Expected the original signed review to be reused');
            const index = args.indexOf('--output-last-message');
            assert.ok(index >= 0);
            await save(args[index + 1], { verdict: 'PASS', summary: 'fixture', findings: [] });
            return { code: 0, timedOut: false, cancelled: false, diagnostics: { stage: 'completed', timeoutMs: 10000, timings: {} } };
        },
    });
    assert.equal(result.verdict, 'PASS');
    assert.equal(result.reused, reuse);
    const original = profileFile('receipt.json');
    if (stage === 'baseline')
        await save(original, result);
    const receipt = await json(original);
    if (reuse) {
        assert.equal(result.id, receipt.id);
        assert.equal(result.cacheKey, receipt.cacheKey);
    }
    else if (stage !== 'baseline')
        assert.notEqual(result.cacheKey, receipt.cacheKey);
    assert.equal((await json(join(cwd, receipt.evidence))).id, receipt.id);
}
async function approvals(stage, load, normalizeConfig) {
    const { registerWorkspaceTasks } = await load('workspace-tasks');
    const cwd = join(process.cwd(), 'project');
    const records = profileFile('worker.json');
    if (stage === 'baseline')
        await mkdir(cwd);
    const events = stage === 'baseline' ? [] : await json(records);
    const session = (id) => ({
        id, header: { cwd, agentPreset: 'fixture' },
        append(type, data) { events.push({ seq: events.length, type, data }); },
        snapshotEvents: () => id === 'worker' ? events : [{ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'review' }] } }],
    });
    const tools = new Map(), disposers = [];
    const root = { session: session('root') };
    const worker = { session: session('worker'), inject() { }, ctx: { get: (key) => key === 'tools' ? { restrict: () => () => { } } : undefined } };
    const agents = new Map([['root', root], ['worker', worker]]);
    const state = { running: stage === 'rollback', queue: [], pendingInput: [] };
    const services = {
        workingDirectory: { get: () => cwd },
        sessions: { get: (id) => agents.get(id)?.session, flush: async () => { } },
        tools: { register: (definition) => tools.set(definition.name, definition) },
        userQuestions: { ask: async () => undefined },
        sessionController: {
            async create() { assert.equal(stage, 'baseline'); return { sessionId: 'worker' }; },
            async resolveAgent(id) { return { agent: agents.get(id) }; },
            async prompt() { state.running = true; return { accepted: true }; },
            async state({ sessionId }) { return sessionId === 'worker' ? state : { ...state, running: false }; },
            async wait() { return { reason: state.running ? 'timeout' : 'idle', state, output: { records: [], truncated: false } }; },
            async cancel() { assert.fail('Unexpected cancellation'); },
        },
    };
    const ctx = { get: (key) => services[key], effect: (setup) => disposers.push(setup()), on() { } };
    const runtime = { enabled: true, isActive: (session) => session === root.session, execution: () => ({ participants: [] }) };
    const tasks = registerWorkspaceTasks(ctx, normalizeConfig({ taskConcurrency: 1 }), runtime);
    const started = async (id) => {
        const deadline = Date.now() + 5000;
        for (;;) {
            const task = await tasks.get(root, id);
            if (task.status !== 'starting')
                return task;
            assert.ok(Date.now() < deadline, 'Worker failed to start');
            await delay(10);
        }
    };
    try {
        if (stage === 'baseline') {
            assert.equal(await tasks.setEnabled('root', true), true);
            const signal = AbortSignal.timeout(10000);
            const receipt = await tools.get('pstack_task_create').execute({ title: 'review', prompt: 'review' }, { agent: root, signal, callId: 'request', concludeTurn() { } });
            const task = await started(receipt.id);
            assert.equal(task.status, 'running');
            assert.equal(task.mode, 'lite');
            if (tools.has('pstack_route')) {
                await tools.get('pstack_route').execute({ action: 'direct' }, { agent: worker, signal });
                worker.session.append('turn/end', { reason: { kind: 'completed' } });
                state.running = false;
                await tasks.list(root);
                assert.equal((await started(receipt.id)).status, 'running');
            }
            await tools.get('pstack_work').execute({ action: 'upgrade', question: 'Need review' }, { agent: worker, signal });
            worker.session.append('turn/end', { reason: { kind: 'completed' } });
            state.running = false;
            await tasks.list(root);
        }
        assert.equal(await tasks.isEnabled('root'), true);
        const [goal] = (await tasks.full.center('root')).goals;
        const [approval] = goal.approvals;
        assert.equal(approval.kind, 'upgrade');
        assert.equal(approval.authority, 'user');
        assert.equal(approval.status, stage === 'rollback' ? 'answered' : 'pending');
        if (stage === 'rollback') {
            assert.equal(approval.actor, 'user');
            assert.equal(approval.answer, 'approve');
        }
        const request = { goalId: goal.id, action: 'decide', approvalId: approval.id, answer: 'approve' };
        if (stage === 'upgrade') {
            await assert.rejects(tasks.full.control('root', request), /User approval/);
            await tasks.full.control('root', request, 'user');
        }
        if (stage !== 'baseline') {
            await assert.rejects(tasks.full.control('root', request, 'user'), /Stale/);
            const task = await started(goal.tasks[0].id);
            assert.equal(task.mode, 'standard');
            assert.equal(task.sessionId, 'worker');
            assert.equal(task.status, 'running');
        }
        await save(records, events);
    }
    finally {
        for (const dispose of disposers.reverse())
            await dispose();
    }
}
async function probe(stage) {
    const entry = import.meta.resolve(name);
    const load = (module) => import(new URL('./lib/' + module + '.mjs', entry).href);
    const { apply } = await import(name);
    const { normalizeConfig } = await load('settings');
    let provider;
    apply({ get: () => undefined, skills: { registerProvider: (factory) => { provider = factory(); } } }, {});
    assert.ok(provider);
    const skill = (await provider.list()).find(item => item.name === 'pstack');
    assert.ok(skill);
    assert.ok((await provider.get(skill)).content.length);
    await configuration(stage, load);
    await ledger(stage, load);
    await history(stage, load);
    await review(stage, load, normalizeConfig);
    await approvals(stage, load, normalizeConfig);
    console.log(stage + ' verified plugin loading, settings, ledger, history, review receipt and worker approval');
}
if (process.argv[1] === join(process.cwd(), 'probe.mjs'))
    await probe(process.argv[2]);
else
    await checkUpgrade();
