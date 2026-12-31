// Generated from scripts/native-trace.test.mts by npm run build:tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createNativeTrace } from '../lib/native-trace.mjs';
import { registerSessionRuntime } from '../lib/session-runtime.mjs';
import { normalizeConfig } from '../lib/settings.mjs';
import { replayTrace } from './trace-replay.mjs';
async function fixture(t) {
    const dir = await mkdtemp(join(tmpdir(), 'native-trace-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    return dir;
}
test('snapshot is detached at publication, replay is deterministic, and closure stops observation', async (t) => {
    const dir = await fixture(t);
    const trace = createNativeTrace(dir, { key: 'SECRET' });
    t.after(async () => { await trace.close(); });
    const scope = { session: 's', goal: 'g', rpcId: 'r', callId: 'c', at: 1 };
    const task = { id: 'task', goalId: 'g', status: 'queued', prompt: 'SECRET', writeScopes: ['a'] };
    const data = { coordinatorSessionId: 's', tasks: [task] };
    channel('pstack.dispatch').publish(scope);
    channel('pstack.persist').publish({ data, at: 2 });
    task.status = 'running';
    task.writeScopes.push('b');
    channel('pstack.receipt').publish({ ...scope, tasks: ['task'] });
    channel('pstack.persist').publish({ data, at: 3 });
    const before = { sections: [{ name: 'rules', text: 'SECRET' }] };
    trace.context('s', before, { sections: [] }, [{ name: 'read' }], [{ name: 'rules', action: 'omit', reason: 'worker-default' }]);
    assert.equal(before.sections[0].text, 'SECRET');
    await trace.flush();
    const read = () => readFile(trace.file, 'utf8');
    assert.equal(replayTrace(await read()).integrity.closed, false);
    assert.deepEqual(await trace.close(), []);
    channel('pstack.persist').publish({ data, at: 4 });
    const json = await read();
    assert.ok(!json.includes('SECRET'));
    const result = replayTrace(json);
    assert.equal(result.through, 5);
    assert.equal(result.timeline[2].causedBy, 1);
    assert.deepEqual(replayTrace(json, 2).workspaces.s.tasks[0].writeScopes, ['a']);
    assert.equal(result.workspaces.s.tasks[0].status, 'running');
    assert.equal(result.contexts.s.before.sections[0].chars, 6);
    assert.equal(result.contexts.s.after.sections.length, 0);
    assert.deepEqual(result.contexts.s.decisions, [{ name: 'rules', action: 'omit', reason: 'worker-default' }]);
    assert.throws(() => replayTrace(json.replace('queued', 'failed')), /checksum/);
    const cli = spawnSync(process.execPath, [fileURLToPath(new URL('./trace-replay.mjs', import.meta.url)), trace.file, '2'], { encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(JSON.parse(cli.stdout), replayTrace(json, 2));
});
test('runtime traces overlapping calls by session across turns and preserves compression usage', async (t) => {
    const dir = await fixture(t);
    const old = process.env.PSTACK_TRACE_DIR;
    process.env.PSTACK_TRACE_DIR = dir;
    t.after(() => { if (old === undefined)
        delete process.env.PSTACK_TRACE_DIR;
    else
        process.env.PSTACK_TRACE_DIR = old; });
    const hooks = new Map(), cleanup = [];
    const ctx = {
        get: (name) => name === 'tools' ? { register: () => () => { } } : name === 'sessions' ? { get: () => undefined } : undefined,
        on: (key, fn) => { if (!hooks.has(key))
            hooks.set(key, []); hooks.get(key).push(fn); },
        effect: (setup) => cleanup.push(setup())
    };
    registerSessionRuntime(ctx, normalizeConfig({}));
    const emit = (id, seq, type, data) => {
        const session = { id, header: {}, isOwnSeq: () => true, deriveMessages: () => [], snapshotEvents: () => [] };
        for (const fn of hooks.get('session/event'))
            fn(session, Object.freeze({ seq, type, data: Object.freeze(data) }));
    };
    emit('a', 0, 'tool/call', { name: 'read', callId: 'same', arguments: 'SECRET' });
    emit('b', 0, 'tool/call', { name: 'read', callId: 'same' });
    emit('b', 1, 'tool/result', { callId: 'same', isError: true });
    emit('a', 1, 'tool/result', { callId: 'same' });
    emit('a', 2, 'turn/end', { reason: { kind: 'stop' } });
    emit('a', 3, 'turn/start', {});
    emit('a', 4, 'compaction/summary', { usage: { totalTokens: 77 }, text: 'SECRET' });
    emit('a', 5, 'turn/end', { reason: { kind: 'stop' } });
    for (const close of cleanup.reverse())
        await close();
    const files = await readdir(dir);
    assert.equal(files.length, 1);
    const json = await readFile(join(dir, files[0]), 'utf8');
    assert.ok(!json.includes('SECRET'));
    const { timeline, integrity } = replayTrace(json);
    assert.equal(integrity.closed, true);
    assert.deepEqual(integrity.issues, []);
    assert.equal(timeline[2].causedBy, 2);
    assert.equal(timeline[2].payload.failed, true);
    assert.equal(timeline[3].causedBy, 1);
    assert.equal(timeline[6].payload.totalTokens, 77);
});
test('observation gaps and unavailable storage do not break publishers', async (t) => {
    const dir = await fixture(t);
    const path = join(dir, 'unavailable');
    await writeFile(path, 'keep');
    const trace = createNativeTrace(path, {});
    channel('pstack.persist').publish({ data: null });
    trace.host({ id: 'root' }, { seq: 1, type: 'turn/start', data: {} });
    trace.host({ id: 'root' }, { seq: 3, type: 'tool/call', data: { callId: 'pending' } });
    assert.deepEqual(await trace.close(), ['projection-error', 'sequence-gap', 'unfinished-turn', 'unfinished-operation', 'storage-error']);
    assert.equal(await readFile(path, 'utf8'), 'keep');
});
test('failed dispatch closes only its own operation and leaves a genuine unfinished dispatch visible', async (t) => {
    const trace = createNativeTrace(await fixture(t), {});
    const scope = { session: 's', goal: 'g', rpcId: 'r', callId: 'first', at: 1 };
    channel('pstack.dispatch').publish(scope);
    channel('pstack.dispatch').publish({ ...scope, callId: 'second' });
    channel('pstack.dispatch-failed').publish({ ...scope, at: 2, error: 'PRIVATE' });
    assert.deepEqual(await trace.close(), ['unfinished-operation']);
    const json = await readFile(trace.file, 'utf8');
    const replay = replayTrace(json);
    assert.equal(replay.timeline[2].causedBy, 1);
    assert.deepEqual(replay.timeline[2].payload, { at: 2, accepted: false });
    assert.equal(replay.counts['pstack.receipt'], undefined);
    assert.ok(!json.includes('PRIVATE'));
});
