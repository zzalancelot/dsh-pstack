// Generated from scripts/workspace-snapshots.test.mts by npm run build:tools.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { chmod, link, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, {} from 'node:test';
import { TaskSnapshots } from '../lib/workspace-snapshots.mjs';
async function fixture(t) {
    const root = await mkdtemp(join(tmpdir(), 'pstack-snapshots-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const cwd = join(root, 'work'), storage = join(root, 'private');
    await mkdir(cwd);
    await mkdir(storage, { mode: 0o700 });
    const owner = { cwd, sessionId: 'root', taskId: 'task-1', createdAt: 1 };
    const store = new TaskSnapshots(storage);
    const file = (path) => join(cwd, path);
    const read = (path) => readFile(file(path), 'utf8');
    const write = (path, content) => writeFile(file(path), content);
    const blobs = () => existsSync(storage)
        ? readdirSync(storage, { recursive: true, withFileTypes: true })
            .filter(entry => entry.isFile() && /^[a-f0-9]{64}$/.test(entry.name))
        : [];
    const snapshot = () => {
        const status = store.status(owner);
        assert.ok(status);
        return status;
    };
    return { cwd, storage, store, owner, file, read, write, blobs, snapshot };
}
test('task rollback restores the first local bytes and permissions across writes and restart without Git', async (t) => {
    const { store, storage, owner, file, write, snapshot, blobs } = await fixture(t);
    const original = Buffer.from([0x00, 0x80, 0xff, 0x0d, 0x0a]);
    await writeFile(file('draft'), original);
    await chmod(file('draft'), 0o751);
    assert.equal(store.status(owner), undefined);
    await store.capture(owner, ['draft'], async () => {
        await write('draft', 'worker version 1');
        await chmod(file('draft'), 0o600);
    });
    const stale = snapshot().id;
    await store.capture(owner, ['draft'], async () => write('draft', 'worker version 2'));
    const { id } = snapshot();
    assert.throws(() => store.discard(owner, stale));
    assert.throws(() => store.rollback(owner, stale));
    assert.equal(snapshot().count, 1);
    assert.equal(blobs().length, 1);
    const restored = new TaskSnapshots(storage);
    assert.equal(restored.status(owner)?.id, id);
    restored.rollback(owner, id);
    assert.deepEqual(await readFile(file('draft')), original);
    assert.equal((await stat(file('draft'))).mode & 0o777, 0o751);
    assert.equal(new TaskSnapshots(storage).status(owner), undefined);
    assert.equal(blobs().length, 0);
});
test('multi-path rollback undoes a rename, a deletion and a new file without confusing identical originals', async (t) => {
    const { store, owner, file, read, write, snapshot, blobs } = await fixture(t);
    await write('source', 'same original');
    await write('deleted', 'same original');
    await store.capture(owner, ['source', 'destination', 'deleted', 'created'], async () => {
        await rename(file('source'), file('destination'));
        await unlink(file('deleted'));
        await write('created', 'new');
    });
    assert.equal(snapshot().count, 4);
    assert.equal(blobs().length, 1);
    store.rollback(owner, snapshot().id);
    assert.equal(await read('source'), 'same original');
    assert.equal(await read('deleted'), 'same original');
    assert.equal(existsSync(file('destination')), false);
    assert.equal(existsSync(file('created')), false);
    assert.equal(blobs().length, 0);
});
test('rollback preflights every path before restoring any and explicit discard keeps the live workspace', async (t) => {
    const { store, owner, write, read, snapshot, blobs, storage } = await fixture(t);
    await write('a', 'old');
    await store.capture(owner, ['a', 'b', 'c'], async () => {
        await write('a', 'worker');
        await write('b', 'worker');
        await write('c', 'worker');
    });
    const { id } = snapshot();
    await write('b', 'user edit');
    assert.throws(() => store.rollback(owner, id));
    assert.equal(await read('a'), 'worker');
    assert.equal(await read('b'), 'user edit');
    assert.equal(await read('c'), 'worker');
    assert.equal(new TaskSnapshots(storage).status(owner)?.id, id);
    assert.equal(blobs().length, 1);
    store.discard(owner, id);
    assert.equal(store.status(owner), undefined);
    assert.equal(blobs().length, 0);
    assert.equal(await read('a'), 'worker');
    assert.equal(await read('b'), 'user edit');
    assert.equal(await read('c'), 'worker');
});
test('a later write by the same task cannot hide an intervening external edit', async (t) => {
    const { store, owner, write, read, snapshot, storage } = await fixture(t);
    await write('shared', 'before');
    await store.capture(owner, ['shared'], async () => write('shared', 'first'));
    await write('shared', 'external');
    await store.capture(owner, ['shared'], async () => write('shared', 'last'));
    const { id } = snapshot();
    const restored = new TaskSnapshots(storage);
    assert.equal(restored.status(owner)?.state, 'conflict');
    assert.throws(() => restored.rollback(owner, id));
    assert.equal(await read('shared'), 'last');
    assert.equal(restored.status(owner)?.id, id);
});
test('an unfinished write has no trusted receipt after restart and cannot be discarded in flight', async (t) => {
    const { store, owner, write, read, snapshot, storage } = await fixture(t);
    await write('draft', 'original');
    let release, begin;
    const gate = new Promise(resolve => { release = resolve; });
    const entered = new Promise(resolve => { begin = resolve; });
    const inFlight = store.capture(owner, ['draft'], async () => {
        await write('draft', 'in flight');
        begin();
        await gate;
    });
    try {
        await Promise.race([entered, inFlight.then(() => assert.fail('missing write'))]);
        const { id } = snapshot();
        assert.throws(() => store.rollback(owner, id));
        assert.throws(() => store.discard(owner, id));
        await assert.rejects(store.capture(owner, ['draft'], async () => write('draft', 'racing')));
        const restarted = new TaskSnapshots(storage);
        assert.equal(restarted.status(owner)?.state, 'conflict');
        assert.throws(() => restarted.rollback(owner, id));
        assert.equal(await read('draft'), 'in flight');
    }
    finally {
        release();
        await inFlight;
    }
});
test('a process exit after writing leaves the original but no trusted receipt', async (t) => {
    const { owner, storage, file, write, read, snapshot, blobs, store } = await fixture(t);
    await write('draft', 'private draft');
    const code = `
    import { TaskSnapshots } from ${JSON.stringify(new URL('../lib/workspace-snapshots.mjs', import.meta.url).href)}
    import { writeFileSync } from 'node:fs'
    const store = new TaskSnapshots(${JSON.stringify(storage)})
    await store.capture(${JSON.stringify(owner)}, ['draft'], async () => {
      writeFileSync(${JSON.stringify(file('draft'))}, 'partial')
      process.exit(73)
    })
  `;
    const child = spawnSync(process.execPath, ['--input-type=module', '--eval', code], { timeout: 10000, encoding: 'utf8' });
    assert.equal(child.status, 73, child.stderr);
    const { id, state } = snapshot();
    assert.equal(state, 'conflict');
    assert.equal(blobs().length, 1);
    assert.throws(() => store.rollback(owner, id));
    assert.equal(await read('draft'), 'partial');
    store.discard(owner, id);
    assert.equal(blobs().length, 0);
});
test('a failed tool that changed its target never grants rollback authority', async (t) => {
    const { store, owner, write, read, snapshot } = await fixture(t);
    await write('partial', 'original');
    await assert.rejects(store.capture(owner, ['partial'], async () => {
        await write('partial', 'unknown writer');
        throw Error('tool failed');
    }), /tool failed/);
    const { id, state } = snapshot();
    assert.equal(state, 'conflict');
    assert.throws(() => store.rollback(owner, id));
    assert.equal(await read('partial'), 'unknown writer');
});
test('a rejected path leaves no unpublished backups and preserves prior deduplicated bytes', async (t) => {
    const { store, owner, write, read, blobs, snapshot } = await fixture(t);
    await write('one', 'private');
    await write('two', 'private');
    await write('three', 'different');
    const reject = async () => assert.fail('unexpected dispatch');
    await assert.rejects(store.capture(owner, ['one', '../escape'], reject));
    assert.equal(blobs().length, 0);
    assert.equal(store.status(owner), undefined);
    await store.capture(owner, ['one'], async () => write('one', 'worker'));
    await assert.rejects(store.capture(owner, ['two', 'three', '../escape'], reject));
    assert.equal(blobs().length, 1);
    assert.equal(snapshot().count, 1);
    store.rollback(owner, snapshot().id);
    assert.equal(await read('one'), 'private');
});
test('matching bytes in a replacement workspace do not authorize a rollback', async (t) => {
    const { store, cwd, owner, write, read, snapshot } = await fixture(t);
    await write('one', 'original');
    await store.capture(owner, ['one'], async () => write('one', 'worker'));
    const { id } = snapshot();
    await rename(cwd, cwd + '-saved');
    await mkdir(cwd);
    await write('one', 'worker');
    assert.throws(() => store.rollback(owner, id));
    assert.equal(await read('one'), 'worker');
    assert.equal(snapshot().state, 'conflict');
});
test('startup completes interrupted cleanup and leaves other live snapshots alone', async (t) => {
    const { store, owner, storage, blobs, write, snapshot } = await fixture(t);
    await write('a', 'first draft');
    await store.capture(owner, ['a'], async () => write('a', 'second draft'));
    const dir = join(storage, readdirSync(storage)[0]);
    await rename(dir, dir + '.released-00000000-0000-0000-0000-000000000001');
    await store.capture(owner, ['a'], async () => write('a', 'third draft'));
    assert.equal(blobs().length, 2);
    const restored = new TaskSnapshots(storage);
    assert.equal(restored.inventory(assert.fail).size, 1);
    assert.equal(blobs().length, 1);
    assert.equal(restored.status(owner)?.id, snapshot().id);
});
test('a partial rollback can resume after restart without overwriting files restored earlier', async (t) => {
    const { store, cwd, storage, file, owner, write, read, snapshot } = await fixture(t);
    await mkdir(join(cwd, 'nested'));
    await write('a', 'original');
    await write('nested/b', 'second');
    await store.capture(owner, ['a', 'nested/b'], async () => {
        await write('a', 'worker');
        await unlink(file('nested/b'));
        await rm(file('nested'), { recursive: true });
    });
    const { id } = snapshot();
    assert.throws(() => store.rollback(owner, id));
    assert.equal(await read('a'), 'original');
    assert.equal(snapshot().state, 'conflict');
    await mkdir(file('nested'));
    const restored = new TaskSnapshots(storage);
    restored.rollback(owner, id);
    assert.equal(await read('a'), 'original');
    assert.equal(await read('nested/b'), 'second');
    assert.equal(restored.status(owner), undefined);
});
test('a pending rollback survives restart and retries only after a conflicting holder releases', async (t) => {
    const { store, owner, write, read, snapshot, storage } = await fixture(t);
    await write('shared', 'before');
    await store.capture(owner, ['shared'], async () => write('shared', 'worker'));
    const { id } = snapshot();
    store.requestRollback(owner, id);
    const restored = new TaskSnapshots(storage);
    assert.equal(restored.pending(owner), true);
    await assert.rejects(restored.capture(owner, ['shared'], async () => write('shared', 'late')));
    const inspected = [];
    assert.throws(() => restored.rollback(owner, id, (paths) => {
        inspected.push(paths);
        return 'other-task';
    }));
    assert.deepEqual(inspected, [['shared']]);
    assert.equal(await read('shared'), 'worker');
    assert.equal(restored.status(owner)?.state, 'conflict');
    restored.rollback(owner, id, () => undefined);
    assert.equal(await read('shared'), 'before');
    assert.equal(restored.status(owner), undefined);
});
for (const [kind, alias] of [['symlink', symlink], ['hard link', link]]) {
    test('snapshot refuses a ' + kind + ' before tool dispatch', async (t) => {
        const { store, owner, file, write, read } = await fixture(t);
        await write('private', 'original');
        await alias(file('private'), file('target'));
        let invoked = false;
        await assert.rejects(async () => store.capture(owner, ['target'], async () => { invoked = true; }));
        assert.equal(invoked, false);
        assert.equal(await read('private'), 'original');
    });
    test('rollback rejects a substituted ' + kind + ' even when the bytes match', async (t) => {
        const { store, owner, file, write, read, snapshot } = await fixture(t);
        await write('target', 'old');
        await store.capture(owner, ['target'], async () => write('target', 'same'));
        const { id } = snapshot();
        await write('private', 'same');
        await unlink(file('target'));
        await alias(file('private'), file('target'));
        assert.throws(() => store.rollback(owner, id));
        assert.equal(await read('private'), 'same');
        assert.equal(await read('target'), 'same');
        assert.equal(snapshot().id, id);
    });
}
