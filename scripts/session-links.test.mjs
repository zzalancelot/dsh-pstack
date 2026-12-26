// Generated from scripts/session-links.test.mts by npm run build:tools.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { registerSessionArchives } from '../lib/session-archives.mjs';
import { attachWorkerSession, sessionLinks } from '../lib/session-links.mjs';
test('sidebar links use persisted worker IDs and only existing parents in the same project', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'pstack-sidebar-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const dir = join(cwd, '.pstack', 'task-sessions');
    await mkdir(dir, { recursive: true });
    const marker = (sessionId, coordinatorSessionId) => writeFile(join(dir, sessionId + '.json'), JSON.stringify({
        sessionId, coordinatorSessionId, cwd, taskId: 'task-1', writeScopes: [], context: { prompt: 'PRIVATE' },
    }));
    await marker('worker', 'parent');
    await marker('orphan', 'missing');
    await marker('other', 'foreign');
    await marker('self', 'self');
    await marker('first', 'second');
    await marker('second', 'first');
    await marker('native', 'parent');
    await marker('deleted', 'parent');
    await writeFile(join(dir, 'broken.json'), '{');
    await symlink(join(dir, 'worker.json'), join(dir, 'linked.json'));
    const records = ['parent', 'worker', 'ordinary', 'orphan', 'self', 'other', 'first', 'second', 'broken', 'linked']
        .map(id => ({ header: { id, cwd } }));
    const links = await sessionLinks([...records, { header: { id: 'native', cwd, origin: 'subagent' } },
        { header: { id: 'foreign', cwd: join(cwd, 'elsewhere') } }]);
    assert.deepEqual(links, [{ sessionId: 'worker', parentSessionId: 'parent' }]);
});
test('native archive follows the parent on startup and on later events without reentering DSH writes', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'pstack-archive-'));
    const controller = new AbortController();
    t.after(() => { controller.abort(); return rm(cwd, { recursive: true, force: true }); });
    const dir = join(cwd, '.pstack', 'task-sessions');
    const store = join(cwd, '.pstack', 'workspace-tasks');
    await mkdir(dir, { recursive: true });
    await mkdir(join(store, 'parent'), { recursive: true });
    const task = (id, status = 'completed') => ({ id, status, sessionId: id + '-worker' });
    const workers = ['past', 'done', 'busy', 'manual', 'unconfirmed', 'other'];
    for (const id of workers) {
        const { sessionId } = task(id);
        await writeFile(join(dir, sessionId + '.json'), JSON.stringify({
            sessionId, cwd, coordinatorSessionId: id === 'other' ? 'later' : 'parent', taskId: id,
        }));
    }
    const index = { version: 1, coordinatorSessionId: 'parent', archivedBatches: ['batch-1'] };
    const save = (status) => writeFile(join(store, 'parent.json'), JSON.stringify({
        ...index, tasks: [task('done', 'failed'), task('busy'), { ...task('busy', status), id: 'continuation' }, task('manual')],
    }));
    await save('running');
    await writeFile(join(store, 'parent', 'batch-1.json'), JSON.stringify({
        ...index, batchId: 'batch-1', tasks: [{ ...task('past'), batchId: 'batch-1' }],
    }));
    await writeFile(join(store, 'later.json'), JSON.stringify({
        version: 1, coordinatorSessionId: 'later', tasks: [task('other')],
    }));
    const records = ['parent', 'later', ...workers.map(id => task(id).sessionId)].map(id => ({ header: { id, cwd } }));
    const archivedSessionIds = ['parent', 'manual-worker'];
    const calls = [];
    let notify;
    const registry = {
        archivedSessionIds,
        async archiveSession(sessionId) {
            calls.push(sessionId);
            archivedSessionIds.push(sessionId);
            notify({ sessionId });
        },
    };
    const services = { workspaceRegistry: registry, sessionQuery: { listSessions: async () => records } };
    const schedule = registerSessionArchives({
        get: (key) => services[key],
        on(event, listener) {
            assert.equal(event, 'workspace/session-archived');
            notify = listener;
        },
    }, controller.signal);
    async function waitFor(count) {
        const deadline = Date.now() + 3000;
        while (calls.length < count && Date.now() < deadline)
            await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(calls.length, count);
    }
    await waitFor(2);
    assert.deepEqual([...calls].sort(), ['done-worker', 'past-worker']);
    archivedSessionIds.push('later');
    assert.equal(notify({ sessionId: 'later' }), undefined);
    notify({ sessionId: 'later' });
    assert.equal(calls.length, 2);
    await waitFor(3);
    assert.equal(calls[2], 'other-worker');
    await save('cancelled');
    schedule('parent');
    await waitFor(4);
    assert.equal(calls[3], 'busy-worker');
});
test('worker attachment supports 0.3 paths and respects 0.4 environment ownership', async () => {
    const cwd = process.cwd();
    const attached = [];
    const workspace = {
        path: cwd, sessionIds: ['parent'],
        async attachSession(id) { attached.push(id); },
    };
    const legacy = { list: () => [workspace] };
    await attachWorkerSession(legacy, 'parent', 'legacy', cwd);
    await attachWorkerSession(legacy, 'other', 'unrelated', cwd);
    await attachWorkerSession(legacy, 'parent', 'different', tmpdir());
    const modern = { list: () => [{ ...workspace, defaultEnvironmentId: 'env' }] };
    await attachWorkerSession(modern, 'parent', 'missing-environment', cwd);
    await attachWorkerSession({ ...modern, environments: { mainDirectory: () => tmpdir() } }, 'parent', 'stale-path', cwd);
    await attachWorkerSession({ ...modern, environments: { mainDirectory: () => cwd } }, 'parent', 'modern', cwd);
    assert.deepEqual(attached, ['legacy', 'modern']);
});
