// Generated from scripts/ci-local.mts by npm run build:tools.
// This entry runs before dependencies exist. Keep its imports in Node core.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
if (/Usage:\s+pnpm pack/i.test(execFileSync(npm, ['pack', '--help'], { encoding: 'utf8' }))) {
    throw Error('ci:local needs the real npm CLI. Put npm ahead of the pnpm proxy on PATH.');
}
// Preserve history for decision and upgrade checks. Include tracked edits and
// new project sources without copying local profiles, caches or dependencies.
const cwd = mkdtempSync(join(tmpdir(), 'pstack-ci-'));
const env = { ...process.env, CI: 'true' };
// A hook can export its own index. Never let the temporary git add touch it.
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY'])
    delete env[key];
function run(command, ...args) {
    console.log('\n> ' + [command, ...args].join(' '));
    execFileSync(command, args, { cwd, env, stdio: 'inherit' });
}
function snapshot(...args) {
    const files = execFileSync('git', ['ls-files', '-z', ...args], { cwd: root, encoding: 'utf8' });
    for (const name of files.split('\0')) {
        if (!name || !existsSync(join(root, name)))
            continue;
        if (!lstatSync(join(root, name)).isFile())
            throw Error('Expected a regular project file: ' + name);
        const dest = join(cwd, name);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(join(root, name), dest);
    }
}
try {
    console.log('Local CI on ' + process.version + ' in ' + cwd);
    run('git', 'clone', '--quiet', '--no-checkout', '--shared', root, '.');
    snapshot('--cached');
    snapshot('--others', '--exclude-standard', '--', 'src', 'assets', 'docs', 'locale', 'scripts', 'tests', 'lib', 'shared', 'pstack-e2e', '.github');
    run('git', 'add', '-A', '--', '.');
    run(npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund');
    for (const script of ['typecheck', 'lint', 'build', 'check:generated', 'check:prompts', 'check',
        'test:examples', 'test:decisions', 'test:integration', 'test:performance', 'check:pack', 'check:upgrade']) {
        run(npm, 'run', script);
    }
    const { version } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
    run(process.execPath, 'scripts/check-pack.mjs', '--github', version);
    console.log('Local CI passed on ' + process.version);
}
finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}
