// Generated from scripts/benchmark.mts by npm run build:tools.
// Fresh process per observation, warm filesystem cache, no network or model.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const entry = new URL('../index.js', import.meta.url);
if (process.argv.includes('--sample')) {
    const start = performance.now();
    const { apply } = await import(entry.href);
    let provider;
    apply({ get: () => undefined, skills: { registerProvider: (factory) => { provider = factory(); } } }, {});
    const ready = performance.now();
    assert.ok(provider);
    const mode = (await provider.list()).find(entry => entry.name === 'pstack');
    assert.ok(mode);
    const first = await provider.get(mode);
    const loaded = performance.now();
    const again = await provider.get(mode);
    const end = performance.now();
    assert.equal(first.content, again.content);
    console.log(JSON.stringify({ startMs: ready - start, firstMs: loaded - ready, warmMs: end - loaded,
        rssKiB: process.resourceUsage().maxRSS }));
}
else {
    const startup = [fileURLToPath(import.meta.url), '--sample'];
    const dispatch = [fileURLToPath(new URL('measure-prompts.mjs', import.meta.url)), '--timings'];
    const run = (args) => JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }));
    const rows = Array.from({ length: 20 }, () => ({ ...run(startup), ...run(dispatch) }));
    const report = {};
    for (const key of Object.keys(rows[0])) {
        const values = rows.map(row => row[key]).sort((a, b) => a - b);
        report[key] = [values[0], values[9], values[18], values[19]].map(v => +v.toFixed(3));
    }
    console.log(JSON.stringify(report));
}
