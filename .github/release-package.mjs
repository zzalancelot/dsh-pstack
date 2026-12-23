// Generated from .github/release-package.mts by npm run build:tools.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const [action = '', version = ''] = process.argv.slice(2);
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.ok(['publish', 'attach', 'source'].includes(action));
const name = 'ds-harness-pstack';
const file = name + '-' + version + '.tgz';
// npm parses "artifacts/name.tgz" as a GitHub owner/repository shorthand.
const path = './artifacts/' + file;
const registry = 'https://registry.npmjs.org/' + name;
const hash = (data) => 'sha512-' + createHash('sha512').update(data).digest('base64');
const backfill = version === '0.70.2';
const FROZEN_INTEGRITY = 'sha512-8322qfHqwfIwAk8Z0gF5cFkMoPIPLxs0sRopGLzkpWH7V8xssLMjHBI1/HIMme24hRLYAKzyuBh6LLtiO7DKJw==';
// A failed lookup is not permission to publish. Only an explicit 404 is.
// Returns the published integrity, or null when the version is not on npm yet.
async function publishedIntegrity() {
    const response = await fetch(registry + '/' + version, { signal: AbortSignal.timeout(15000) });
    if (response.status === 404)
        return null;
    assert.ok(response.ok, 'npm lookup failed: ' + response.status);
    const pkg = await response.json();
    assert.equal(pkg.name, name);
    assert.equal(pkg.version, version);
    assert.equal(typeof pkg.dist?.integrity, 'string', 'npm metadata lacks dist.integrity');
    return pkg.dist.integrity;
}
const localIntegrity = () => existsSync(path) ? hash(readFileSync(path)) : null;
/** Fetch the bytes the registry actually accepted, replacing any local copy. */
async function fetchPublished() {
    const response = await fetch(registry + '/-/' + file, { signal: AbortSignal.timeout(60000) });
    assert.ok(response.ok, 'Cannot download the published npm package');
    const bytes = Buffer.from(await response.arrayBuffer());
    writeFileSync(path, bytes);
    return hash(bytes);
}
if (action === 'publish') {
    assert.ok(!backfill, 'Never republish 0.70.2');
    const published = await publishedIntegrity();
    if (published !== null) {
        // The version is immutable once accepted. A CI-built tarball can differ in
        // bytes from the one the registry kept, so publishing again would fail; the
        // Release step below reconciles the asset against npm instead.
        console.log(`${name}@${version} is already on npm; skipping publish`);
    }
    else {
        const [major, minor, patch] = execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim().split('.').map(Number);
        assert.ok(major > 11 || (major === 11 && (minor > 5 || (minor === 5 && patch >= 1))), 'Trusted publishing needs npm >= 11.5.1');
        execFileSync('npm', ['publish', path, '--provenance', '--access', 'public'], { stdio: 'inherit' });
    }
}
else {
    let published = await publishedIntegrity();
    // The registry can take minutes to expose a freshly published version to
    // unauthenticated readers, so the Release and mirror jobs wait it out.
    for (let retry = 0; published === null && retry < 120; retry++) {
        await delay(5000);
        published = await publishedIntegrity();
    }
    assert.ok(published !== null, 'Published version still missing from npm after 10 minutes');
    if (backfill) {
        assert.equal(published, FROZEN_INTEGRITY, 'npm bytes changed for the immutable 0.70.2 release');
    }
    // A Release asset must match the bytes npm serves, so fall back to them when
    // the CI artifact is absent or differs.
    if (localIntegrity() !== published) {
        assert.equal(await fetchPublished(), published, 'Downloaded bytes differ from the published integrity');
    }
}
if (action === 'attach') {
    const notes = readFileSync('CHANGELOG.md', 'utf8').split(/\n## v\d+\.\d+\.\d+\n/)[0];
    assert.ok(notes.startsWith('## v' + version + '\n'), 'Missing changelog entry for this release');
    writeFileSync('artifacts/notes.md', notes.slice(notes.indexOf('\n')).trim() + '\n');
}
