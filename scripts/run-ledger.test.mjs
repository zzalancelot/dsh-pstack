// Generated from scripts/run-ledger.test.mts by npm run build:tools.
import { required } from './fixture-values.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRunLedger, runDirectory, readRunLedger } from '../lib/run-ledger.mjs';
import { foldSessionUsage, totalsOfBuckets } from '../lib/session-usage.mjs';
async function fixture(t) {
    const base = await mkdtemp(join(tmpdir(), 'pstack-ledger-'));
    t.after(() => rm(base, { recursive: true, force: true }));
    const cwd = join(base, 'project'), root = join(base, 'host');
    await mkdir(cwd);
    const dir = runDirectory(cwd, root);
    const events = [];
    const session = { id: 'root', snapshotEvents: () => events };
    const read = async (key) => JSON.parse(await readFile(join(dir, key + '.json'), 'utf8'));
    const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./pstack-runs.mjs', import.meta.url)), ...args], { cwd, encoding: 'utf8', env: { ...process.env, DSH_HOME: base, PSTACK_RUNS_ROOT: root } });
    function open(options = {}) {
        const ledger = createRunLedger({ root, ...options });
        const start = (key) => ledger.start(session, cwd, key, [{ kind: 'user', text: 'SECRET' }]);
        const emit = (type, data, surfaceOp) => {
            const event = { type, data, seq: events.length, surfaceOp };
            events.push(event);
            ledger.event(session, event);
        };
        return { ledger, start, emit };
    }
    return { open, session, events, dir, cwd, root, read, cli, base };
}
const step = { turn: 2, step: 1 };
const message = (inputTokens) => ({ ...step, message: { source: { provider: 'demo', model: 'actual/v2' },
        content: ['SECRET'], reasoning: 'SECRET' }, usage: { inputTokens, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 } });
test('projection reconciliation, data minimization, readable comparisons and explicit export', async (t) => {
    const f = await fixture(t);
    const { ledger, start, emit } = f.open();
    start('old');
    emit('request/header', { header: { config: { provider: 'demo', model: 'requested', reasoning_effort: 'high', key: 'SECRET' } } });
    emit('assistant/attempt', { ...step, stream: [{ type: 'chunk', chunk: { type: 'usage', usage: message(900).usage } }] });
    emit('assistant/message', message(20));
    emit('llm/retry-started', { ...step, error: 'SECRET' });
    emit('assistant/message', message(10));
    emit('tool/call', { ...step, name: 'bash', callId: 'SECRET', arguments: { command: 'echo SECRET' } });
    emit('tool/result', { message: { source: { callId: 'SECRET' }, content: [{ type: 'tool-result', isError: true, text: 'SECRET' }] } });
    emit('skill/loaded', { name: 'review', content: 'SECRET' });
    ledger.outcome(f.session, 'verification', { verdict: 'BLOCKED', summary: 'SECRET' });
    emit('turn/end', { reason: { kind: 'error', message: 'SECRET' } });
    await ledger.flush();
    const run = await f.read('old');
    assert.doesNotMatch(JSON.stringify(run), /SECRET|echo|requested/);
    const folded = foldSessionUsage(f.events);
    assert.equal(run.tokens.total, totalsOfBuckets(folded.byRoute.get('demo/actual/v2')).totalTokens);
    assert.deepEqual(run.tokens, { input: 30, output: 4, cacheRead: 6, cacheWrite: 8, total: 48 });
    assert.equal(run.sessions[0].calls.length, 2);
    assert.deepEqual(await readdir(f.cwd), []);
    start('new');
    emit('assistant/message', message(5));
    emit('turn/end', { reason: { kind: 'completed' } });
    await ledger.flush();
    const show = f.cli('show', 'old');
    assert.equal(show.status, 0, show.stderr);
    assert.equal(f.cli('--', 'show', 'old').stdout, show.stdout);
    for (const word of ['bash/failed', 'load/review', 'demo/actual/v2@high', 'BLOCKED', '1 retries'])
        assert.ok(show.stdout.includes(word));
    const diff = f.cli('diff', 'old', 'new').stdout;
    for (const word of ['paths differ', 'total 48 → 14 delta -34', 'route demo/actual/v2', 'session root', 'tool bash 19'])
        assert.ok(diff.includes(word), diff);
    assert.equal(f.cli('export', 'old').status, 0);
    assert.deepEqual(JSON.parse(await readFile(join(f.cwd, '.pstack/runs/old.json'), 'utf8')), run);
    assert.equal(f.cli('export', '../old').status, 1);
});
test('missing observations, shutdown and reload leave independent incomplete records and isolate corruption', async (t) => {
    const f = await fixture(t);
    const { ledger, start } = f.open();
    start('open');
    ledger.child({ id: 'missing', parentSessionId: 'root', runId: 'job' }, new Map());
    await ledger.shutdown();
    const old = await f.read('open');
    assert.equal(old.complete, false);
    assert.equal(old.tokens, null);
    assert.ok(old.issues.includes('missing-log'));
    assert.ok(old.issues.includes('disposed'));
    await writeFile(join(f.dir, 'bad.json'), '{');
    const next = f.open();
    next.start('next');
    await next.ledger.shutdown();
    assert.deepEqual(await f.read('open'), old);
    const list = f.cli('list');
    assert.match(list.stdout, /next/);
    assert.match(list.stderr, /Unreadable run/);
    assert.equal(f.cli('show', 'bad').status, 1);
});
test('failed writes recover and retention is bounded', async (t) => {
    const f = await fixture(t);
    await writeFile(f.root, 'blocked');
    const { ledger, start, emit } = f.open({ keep: 2 });
    start('first');
    await ledger.flush();
    await rm(f.root);
    emit('turn/end', { reason: { kind: 'aborted' } });
    await ledger.flush();
    assert.ok((await f.read('first')).issues.includes('storage-error'));
    await utimes(join(f.dir, 'first.json'), 1, 1);
    for (const key of ['second', 'third']) {
        start(key);
        await ledger.flush();
    }
    assert.equal((await readdir(f.dir)).length, 2);
    assert.deepEqual((await readdir(f.dir)).sort(), ['second.json', 'third.json']);
});
test('retention does not disconnect another running coordinator in the workspace', async (t) => {
    const f = await fixture(t);
    const { start, emit, ledger } = f.open({ keep: 1 });
    start('earlier');
    emit('assistant/message', message(5));
    ledger.start({ id: 'other', snapshotEvents: () => [] }, f.cwd, 'later', []);
    await ledger.flush();
    assert.deepEqual(await readdir(f.dir), ['later.json']);
    emit('turn/end', { reason: { kind: 'completed' } });
    await ledger.flush();
    assert.deepEqual(await readdir(f.dir), ['earlier.json']);
    assert.equal((await f.read('earlier')).complete, true);
});
test('retrying a native session replays no earlier usage, and missing catalog children stay visible', async (t) => {
    const f = await fixture(t);
    const { start, emit, ledger } = f.open();
    start('retry');
    emit('assistant/message', message(1));
    emit('subagent/catalog', { childId: 'lost', label: 'SECRET' });
    const events = [{ seq: 0, type: 'assistant/message', data: message(1) }];
    const child = { id: 'agent', snapshotEvents: () => events, inheritedEventCount: 1 };
    const sessions = new Map([[child.id, child]]);
    for (const runId of ['a', 'b']) {
        events.push({ seq: events.length, type: 'assistant/message', data: message(2) });
        ledger.child({ id: child.id, parentSessionId: 'root', runId }, sessions);
        ledger.end({ id: child.id, runId, stopReason: runId === 'a' ? 'error' : 'completed' });
    }
    emit('turn/end', { reason: { kind: 'completed' } });
    await ledger.flush();
    const run = await f.read('retry');
    assert.equal(run.tokens.total, 32);
    assert.deepEqual(run.sessions.map((row) => row.status), ['completed', 'error', 'completed']);
    assert.deepEqual(run.issues, ['missing-child']);
    assert.doesNotMatch(JSON.stringify(run), /SECRET/);
});
test('native prunes preserve event continuity without recording phantom results', async (t) => {
    const f = await fixture(t);
    const { ledger, start, emit } = f.open();
    start('pruned');
    emit('assistant/message', message(10));
    emit('tool/call', { ...step, name: 'read', callId: 'read-id' });
    const result = { message: { source: { callId: 'read-id' } } };
    emit('tool/result', result, 'append');
    emit('compaction/prune', { shadowedSeqs: [2] });
    emit('tool/result', result, { op: 'replace', startSeq: 2, endSeq: 2 });
    emit('turn/end', { reason: { kind: 'completed' } });
    await ledger.flush();
    const run = await f.read('pruned');
    assert.deepEqual(run.issues, []);
    assert.deepEqual(run.sessions[0].tools, [{ ...step, name: 'read', outcome: 'ok' }]);
});
test('ledger API spans workspaces and skips broken records without exposing arbitrary fields', async (t) => {
    const { registerConfigRoute } = await import('../lib/settings-route.mjs');
    const f = await fixture(t);
    const saved = process.env.PSTACK_RUNS_ROOT;
    process.env.PSTACK_RUNS_ROOT = f.root;
    t.after(() => {
        if (saved === undefined)
            delete process.env.PSTACK_RUNS_ROOT;
        else
            process.env.PSTACK_RUNS_ROOT = saved;
    });
    let handler;
    const services = {
        sessions: { get: (key) => key === 'root' ? f.session : key === 'peer' ? { header: { cwd: join(f.cwd, 'elsewhere') } } : undefined },
        workingDirectory: { get: (session) => session === f.session ? f.cwd : undefined },
        webServer: { register: (spec) => { assert.equal(spec.auth, 'required'); handler = spec.handler; } },
    };
    const { ledger, start, emit } = f.open();
    registerConfigRoute({ get: (key) => services[key], effect() { } }, {}, null, { flushRuns: ledger.flush });
    const get = async (session, method = 'GET') => {
        let status, body = {};
        await handler({ url: '/api/dsh-pstack/runs?cwd=/tmp&session=' + session, method }, { writeHead(code) { status = code; }, end(payload) { body = JSON.parse(payload); } });
        return { status, body };
    };
    assert.equal((await get('../')).status, 400);
    assert.equal((await get('missing')).status, 404);
    assert.equal((await get('root', 'POST')).status, 405);
    assert.deepEqual((await get('root')).body.runs, []);
    start('first');
    emit('assistant/message', message(20));
    ledger.workers([{ coordinatorTaskId: 'first', id: 'task-1', status: 'completed',
            checks: [{ passed: true, durationMs: 45, output: 'SECRET' }] }]);
    emit('turn/end', { reason: { kind: 'completed' } });
    await ledger.flush();
    const record = await f.read('first');
    record.sessions[0].calls[0].secret = 'SECRET';
    await writeFile(join(f.dir, 'first.json'), JSON.stringify(record));
    await writeFile(join(f.dir, 'bad.json'), '{');
    start('second');
    ledger.start({ id: 'peer', snapshotEvents: () => [] }, join(f.cwd, 'elsewhere'), 'third', []);
    const { status, body } = await get('root');
    assert.equal(status, 200);
    assert.equal(body.unreadable, 1);
    assert.equal(body.runs.length, 3);
    assert.deepEqual((await get('peer')).body, body);
    assert.equal(body.runs.find((r) => r.taskId === 'third').rootSession, 'peer');
    assert.ok(body.runs.every((r, i) => !i || r.started <= body.runs[i - 1].started));
    assert.equal(body.runs.find((r) => r.taskId === 'second').tokens, null);
    const first = body.runs.find((r) => r.taskId === 'first');
    assert.deepEqual(first.efficiency, [{ checks: 1, passed: 1, checkMs: 45, retries: 0, blocked: 0 }]);
    assert.deepEqual(first.tokens, record.tokens);
    assert.equal(first.models[0].tokens, first.tokens.total);
    assert.equal(first.sessions[0].tokens, first.tokens.total);
    assert.doesNotMatch(JSON.stringify(body), /SECRET/);
    // Read the live global archive list on every request, including changes
    // made after the settings route was registered.
    services.workspaceRegistry = { archivedSessionIds: ['root'] };
    const filtered = (await get('peer')).body;
    assert.deepEqual(filtered.runs.map((r) => r.taskId), ['third']);
    assert.equal(filtered.unreadable, 1);
    services.workspaceRegistry.archivedSessionIds = [];
    assert.deepEqual((await get('peer')).body, body);
});
test('confirmed global clear serializes with pending saves and preserves new runs and exports', async (t) => {
    const { registerConfigRoute } = await import('../lib/settings-route.mjs');
    const f = await fixture(t);
    const { ledger, start, emit } = f.open();
    const peer = { id: 'peer', snapshotEvents: () => [] };
    const peerCwd = join(f.cwd, 'other');
    ledger.start(peer, peerCwd, 'peer-task', []);
    start('old');
    emit('assistant/message', message(12));
    await ledger.flush();
    assert.equal(f.cli('export', 'old').status, 0);
    const exportPath = join(f.cwd, '.pstack/runs/old.json');
    const original = await readFile(exportPath, 'utf8');
    await writeFile(join(f.dir, 'unrelated.json'), '{}');
    const server = { register(spec) { this.handler = spec.handler; } };
    registerConfigRoute({ get: (key) => key === 'webServer' ? server : undefined, effect() { } }, {}, null, { clearRuns: ledger.clear });
    const clear = async (method, headers) => {
        let status, body = {};
        await server.handler({ url: '/api/dsh-pstack/runs/clear', method, headers }, { writeHead(code) { status = code; }, end(payload) { body = JSON.parse(payload); } });
        return { status, body };
    };
    const headers = { 'x-pstack-action': 'clear-all-runs' };
    assert.equal((await clear('GET', headers)).status, 405);
    assert.equal((await clear('POST', {})).status, 403);
    assert.equal((await clear('POST', { ...headers, 'sec-fetch-site': 'cross-site' })).status, 403);
    emit('assistant/message', message(15));
    const result = clear('POST', headers);
    start('new');
    assert.deepEqual(await result, { status: 200, body: { ok: true, removed: 2, failed: 0 } });
    ledger.event(peer, { type: 'turn/end', data: { reason: { kind: 'completed' } }, seq: 0 });
    await ledger.flush();
    assert.deepEqual(await readdir(runDirectory(peerCwd, f.root)), []);
    assert.deepEqual((await readdir(f.dir)).sort(), ['new.json', 'unrelated.json']);
    assert.equal(await readFile(exportPath, 'utf8'), original);
    assert.equal((await clear('POST', headers)).body.removed, 1);
    assert.equal((await clear('POST', headers)).body.removed, 0);
});
test('Full history shows only coordinator runs and counts child usage once', async (t) => {
    const f = await fixture(t);
    const { ledger, start, emit } = f.open();
    start('parent');
    emit('assistant/message', message(20));
    ledger.workers([{ coordinatorTaskId: 'parent', sessionId: 'worker', id: 'task-1', status: 'running' }]);
    ledger.event({ id: 'worker' }, { type: 'assistant/message', seq: 0, data: message(10) });
    await ledger.flush();
    const parent = await f.read('parent');
    const old = f.open();
    old.ledger.start({ id: 'worker', snapshotEvents: () => [] }, join(f.cwd, 'child-worktree'), 'standalone', []);
    await old.ledger.flush();
    start('another');
    await ledger.flush();
    const { runs } = await readRunLedger(f.root);
    assert.deepEqual(runs.map(r => r.taskId).sort(), ['another', 'parent']);
    const row = required(runs.find(r => r.taskId === 'parent'));
    assert.deepEqual(row.sessions.map((s) => s.id), ['root', 'worker']);
    assert.deepEqual(row.tokens, parent.tokens);
    assert.equal(required(row.tokens).total, row.sessions[0].tokens + row.sessions[1].tokens);
    assert.deepEqual((await readRunLedger(f.root, new Set(['root']))).runs, [], 'archived parents cannot expose a standalone child from another workspace');
});
test('archiving a worker removes its nested usage, models and checks without rewriting history', async (t) => {
    const f = await fixture(t);
    const { ledger, start, emit } = f.open();
    start('parent');
    emit('assistant/message', message(20));
    emit('turn/end', { reason: { kind: 'completed' } });
    ledger.workers(['keep', 'hide'].map((sessionId, index) => ({
        coordinatorTaskId: 'parent', sessionId, id: 'task-' + index, status: 'completed',
        checks: [{ passed: true, durationMs: index + 1 }],
    })));
    for (const name of ['keep', 'hide']) {
        ledger.event({ id: name }, { type: 'assistant/message', seq: 0, data: message(10) });
        ledger.event({ id: name }, { type: 'turn/end', seq: 1, data: { reason: { kind: 'completed' } } });
    }
    await ledger.flush();
    const original = await f.read('parent');
    const hidden = original.sessions.find((s) => s.id === 'hide');
    hidden.calls[0].model = 'archived-only';
    original.sessions.push({ ...hidden, id: 'nested', parentSession: 'hide', role: 'subagent' });
    await writeFile(join(f.dir, 'parent.json'), JSON.stringify(original));
    const { runs, unreadable } = await readRunLedger(f.root, new Set(['hide']));
    assert.equal(unreadable, 0);
    const visible = required(runs[0]);
    assert.deepEqual(visible.sessions.map((s) => s.id), ['root', 'keep']);
    assert.deepEqual(visible.tokens, { input: 30, output: 4, cacheRead: 6, cacheWrite: 8, total: 48 });
    assert.deepEqual(visible.models, [{ name: 'demo/actual/v2', calls: 2, tokens: 48 }]);
    assert.deepEqual(visible.efficiency?.map((item) => item.checkMs), [1]);
    await mkdir(join(f.base, 'storages'));
    const archive = join(f.base, 'storages/workspace.json');
    await writeFile(archive, JSON.stringify({ global: { archivedSessionIds: ['hide'] } }));
    assert.match(f.cli('list').stdout, /48 tokens.*2 sessions/);
    await writeFile(archive, JSON.stringify({ global: { archivedSessionIds: ['root'] } }));
    assert.match(f.cli('list').stdout, /No runs/);
    assert.equal((await readRunLedger(f.root, new Set())).runs[0]?.tokens?.total, 86);
    assert.deepEqual(await f.read('parent'), original);
});
test('ledger isolates corrupt worker rows without hiding old calls or partial metrics', async (t) => {
    const f = await fixture(t);
    const { ledger, start, emit } = f.open();
    start('valid');
    emit('assistant/message', message(10));
    await ledger.flush();
    const original = await f.read('valid');
    const write = (taskId, data) => writeFile(join(f.dir, taskId + '.json'), JSON.stringify({ ...original, taskId, ...data }));
    const sessions = structuredClone(original.sessions);
    delete sessions[0].calls[0].model;
    delete sessions[0].calls[0].provider;
    await write('old', { sessions, workers: [{ metrics: { checks: 2, futureField: true } }] });
    await write('bad-worker', { workers: [true] });
    await write('bad-metrics', { workers: [{ metrics: ['unexpected'] }] });
    await write('bad-calls', { sessions: [{ ...sessions[0], calls: [{ tokens: { total: 12 } }] }] });
    const { runs, unreadable } = await readRunLedger(f.root);
    assert.equal(unreadable, 3);
    assert.deepEqual(runs.map(run => run.taskId).sort(), ['old', 'valid']);
    const old = required(runs.find(run => run.taskId === 'old'));
    assert.equal(old.models[0].name, 'unknown/unknown');
    assert.deepEqual(old.efficiency, [{ checks: 2, passed: 0, checkMs: 0, retries: 0, blocked: 0 }]);
    assert.deepEqual(old.tokens, original.tokens);
});
test('Full summaries resume their own intake across other turns and flag missing dispatches', async (t) => {
    const f = await fixture(t);
    const { ledger, emit } = f.open();
    for (const [task, usage, parent] of [['one', 10], ['two', 20], ['summary', 30, 'one'], ['orphan', 40, 'unknown']]) {
        ledger.start(f.session, f.cwd, task, [], parent);
        emit('assistant/message', message(usage));
        emit('turn/end', { reason: { kind: 'completed' } });
    }
    await ledger.flush();
    assert.deepEqual((await readdir(f.dir)).sort(), ['one.json', 'orphan.json', 'two.json']);
    const resumed = await f.read('one');
    assert.equal(resumed.complete, true);
    assert.equal(resumed.tokens.input, 40);
    assert.equal((await f.read('two')).tokens.input, 20);
    const orphan = await f.read('orphan');
    assert.equal(orphan.complete, false);
    assert.deepEqual(orphan.issues, ['missing-dispatch']);
});
test('Full reload restores worker and terminal summary to the original ledger without duplicate events', async (t) => {
    const f = await fixture(t);
    const first = f.open();
    first.start('dispatch');
    first.emit('assistant/message', message(10));
    first.emit('turn/end', { reason: { kind: 'completed' } });
    const task = { id: 'task-1', sessionId: 'analyst', coordinatorTaskId: 'dispatch', status: 'parked' };
    first.ledger.workers([task]);
    const session = { id: 'analyst' };
    const events = [{ type: 'assistant/message', seq: 0, data: message(20) },
        { type: 'turn/end', seq: 1, data: { reason: { kind: 'completed' } } }];
    for (const event of events)
        first.ledger.event(session, event);
    await first.ledger.shutdown();
    assert.deepEqual((await f.read('dispatch')).issues, ['unfinished-worker']);
    const second = f.open();
    second.ledger.restoreWorkers('other', f.cwd, [task]);
    assert.equal(second.ledger.usage('dispatch'), undefined);
    second.ledger.restoreWorkers('root', f.cwd, [task]);
    for (const event of events)
        second.ledger.event(session, event);
    second.ledger.event(session, { seq: 2, type: 'turn/start', data: { turn: 3 } });
    second.ledger.event(session, { seq: 3, type: 'assistant/message', data: { ...message(30), turn: 3 } });
    second.ledger.event(session, { seq: 4, type: 'turn/end', data: { reason: { kind: 'completed' } } });
    second.ledger.workers([{ ...task, status: 'completed' }]);
    assert.deepEqual(second.ledger.usage('dispatch')?.buckets, { intake: 19, 'task-1': 68 });
    await second.ledger.shutdown();
    const third = f.open();
    third.ledger.start(f.session, f.cwd, 'summary', [], 'dispatch');
    third.emit('assistant/message', message(40));
    third.emit('turn/end', { reason: { kind: 'completed' } });
    await third.ledger.flush();
    const record = await f.read('dispatch');
    assert.deepEqual(await readdir(f.dir), ['dispatch.json']);
    assert.deepEqual(record.issues, []);
    assert.equal(record.complete, true);
    assert.equal(record.tokens.input, 100);
    assert.equal(record.tokens.total, 136);
    assert.equal(record.sessions.length, 2);
    assert.equal(record.sessions[1].calls.length, 2);
});
test('CLI review ledger distinguishes requested, reported, unknown and reused without counting native tokens', async (t) => {
    const f = await fixture(t);
    const { ledger, start, emit } = f.open();
    start('cli-models');
    const usage = { cli: 'codex', configured: 'default', requested: 'wanted', reported: 'served' };
    emit('assistant/message', message(10));
    ledger.outcome(f.session, 'verification', { verdict: 'PASS', cliModel: { ...usage, extra: 'SECRET' } });
    ledger.outcome(f.session, 'verification', { verdict: 'PASS', reused: true, cliModel: { ...usage, reported: '' } });
    emit('turn/end', { reason: { kind: 'completed' } });
    await ledger.flush();
    const { runs } = await readRunLedger(f.root);
    assert.deepEqual(runs[0].sessions[0].cliReviews, [{ ...usage, reused: false }, { ...usage, reported: '', reused: true }]);
    assert.equal(runs[0].models.length, 1);
    assert.doesNotMatch(JSON.stringify(await f.read('cli-models')), /SECRET/);
    const output = f.cli('show', 'cli-models').stdout;
    assert.match(output, /请求模型 wanted · CLI 回报 served/);
    assert.match(output, /复用评审.*未确认/);
});
