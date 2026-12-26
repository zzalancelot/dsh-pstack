// Generated from scripts/host-compatibility.test.mts by npm run build:tools.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
const root = process.env.DSH_HOST_MODULE_ROOT;
test('DSH accepts the bundle on 0.3 and 0.4 without version exemptions', { skip: !root }, async () => {
    if (!root)
        return;
    const boot = pathToFileURL(join(root, 'dsh-app-boot/lib/index.js'));
    const { evaluatePluginCompatibility } = await import(boot.href);
    const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    for (const version of [
        '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4',
        '0.3.0-rc.5', '0.3.0', '0.4.0-alpha.1', '0.4.0',
    ])
        assert.equal(evaluatePluginCompatibility(manifest, {}, version), undefined, version);
    for (const version of ['0.2.2-rc.5', '0.5.0-alpha.1']) {
        assert.ok(evaluatePluginCompatibility(manifest, {}, version), version);
    }
});
