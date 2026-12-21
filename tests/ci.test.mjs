// Generated from tests/ci.test.mts by npm run build:tools.
import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, {} from 'node:test';
function fixture(t) {
    const cwd = mkdtempSync(join(tmpdir(), 'pstack-ci-test-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const env = { ...process.env };
    for (const name of ['CI', 'GITHUB_ACTIONS', 'GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE'])
        delete env[name];
    return { cwd, env };
}
test('Build rejects a different installed compiler before regenerating tools', t => {
    const { cwd, env } = fixture(t);
    cpSync('build-tools.mjs', join(cwd, 'build-tools.mjs'));
    writeFileSync(join(cwd, 'tsconfig.tools.json'), '{}');
    const manifest = { devDependencies: { esbuild: '0.27.3' } };
    writeFileSync(join(cwd, 'package.json'), JSON.stringify(manifest));
    writeFileSync(join(cwd, 'package-lock.json'), JSON.stringify({ packages: {
            '': manifest, 'node_modules/esbuild': { version: '0.27.3' },
        } }));
    mkdirSync(join(cwd, 'node_modules/esbuild'), { recursive: true });
    writeFileSync(join(cwd, 'node_modules/esbuild/package.json'), '{"version":"0.27.7"}');
    const result = spawnSync(process.execPath, ['build-tools.mjs'], { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /esbuild 0\.27\.7 \(expected 0\.27\.3\).*npm ci/);
});
test('Prompt checks name added, removed and changed samples and only update explicitly outside CI', t => {
    const { cwd, env } = fixture(t);
    for (const file of ['package.json', 'index.js', 'lib', 'shared', 'assets', 'scripts/measure-prompts.mjs']) {
        cpSync(file, join(cwd, file), { recursive: true });
    }
    mkdirSync(join(cwd, 'tests'));
    const path = join(cwd, 'tests/prompt-baseline.json');
    const expected = readFileSync('tests/prompt-baseline.json', 'utf8');
    const old = JSON.parse(expected);
    delete old.workerKickoff;
    old.retired = old.taskModeTools;
    old.taskModeTools = '0'.repeat(64);
    const stale = JSON.stringify(old);
    writeFileSync(path, stale);
    const run = (...args) => spawnSync(process.execPath, ['scripts/measure-prompts.mjs', ...args], { cwd, env, encoding: 'utf8' });
    const check = run('--check');
    assert.equal(check.status, 1);
    for (const reason of ['added workerKickoff', 'removed retired', 'changed taskModeTools', 'npm run update:prompts']) {
        assert.ok(check.stderr.includes(reason), check.stderr);
    }
    env.CI = 'true';
    assert.equal(run('--update').status, 1);
    delete env.CI;
    assert.equal(run('--check', '--update').status, 1);
    assert.equal(readFileSync(path, 'utf8'), stale);
    const update = run('--update');
    assert.equal(update.status, 0, update.stderr);
    assert.equal(readFileSync(path, 'utf8'), expected);
    assert.equal(run('--check').status, 0);
});
test('Generated file gate detects drift and untracked output, including filenames with spaces', t => {
    const { cwd, env } = fixture(t);
    const git = (...args) => execFileSync('git', args, { cwd, env });
    const check = () => spawnSync(process.execPath, [join(process.cwd(), 'scripts/check-generated.mjs')], { cwd, env, encoding: 'utf8' });
    git('init', '-q');
    mkdirSync(join(cwd, 'shared'));
    const file = join(cwd, 'shared/contracts.mjs');
    writeFileSync(file, 'original');
    git('add', 'shared');
    assert.equal(check().status, 0);
    writeFileSync(file, 'changed');
    writeFileSync(join(cwd, 'shared/extra file.mjs'), 'new');
    const drift = check();
    assert.equal(drift.status, 1);
    assert.match(drift.stderr, /changed shared\/contracts.mjs/);
    assert.match(drift.stderr, /untracked shared\/extra file.mjs/);
    assert.equal(readFileSync(file, 'utf8'), 'changed');
});
