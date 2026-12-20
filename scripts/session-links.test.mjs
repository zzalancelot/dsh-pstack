// Generated from scripts/session-links.test.mts by npm run build:tools.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sessionLinks } from '../lib/session-links.mjs';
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
