// Generated from scripts/check-generated.mts by npm run build:tools.
// Run after the build, against the index of the CI checkout or local snapshot.
import { execFileSync } from 'node:child_process';
const paths = ['assets/registry.json', 'assets/references/coverage.md', 'client.js',
    'lib', 'shared', 'scripts', 'tests', '.github', 'pstack-e2e'];
function files(...args) {
    return execFileSync('git', [...args, '-z', '--', ...paths], { encoding: 'utf8' }).split('\0').filter(Boolean);
}
const changed = files('diff', '--name-only');
const missing = files('ls-files', '--others', '--exclude-standard');
if (changed.length || missing.length) {
    const message = 'Generated files differ. Run npm ci --ignore-scripts and npm run build, then review and include the generated files.';
    console.error(process.env.GITHUB_ACTIONS ? '::error title=Generated files::' + message : message);
    for (const name of changed)
        console.error('changed ' + name);
    for (const name of missing)
        console.error('untracked ' + name);
    if (changed.length)
        execFileSync('git', ['diff', '--stat', '--', ...paths], { stdio: 'inherit' });
    process.exitCode = 1;
}
else
    console.log('Generated files match the checkout.');
