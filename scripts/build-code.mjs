// Generated from scripts/build-code.mts by npm run build:tools.
import { build } from 'esbuild';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
// Keep one ESM file per host module. Runtime asset URLs and module singletons
// must resolve identically from linked checkouts and installed packages.
for (const [source, outdir] of [['host', 'lib'], ['shared', 'shared']]) {
    const dir = 'src/' + source;
    const entryPoints = (await readdir(dir, { recursive: true }))
        .filter(path => path.endsWith('.mts') && !path.endsWith('.d.mts'))
        .map(path => dir + '/' + path);
    if (!entryPoints.length)
        throw new Error('No TypeScript modules in ' + dir);
    await build({ entryPoints, outbase: dir, outdir, platform: 'node', target: 'node20',
        format: 'esm', outExtension: { '.js': '.mjs' }, charset: 'utf8',
        banner: { js: '// Generated from ' + dir + ' by npm run build.' } });
}
// The DSH loader supplies React, React DOM and UI primitives via hostRequire.
await build({
    entryPoints: ['src/client/index.ts'], tsconfig: 'tsconfig.client.json',
    bundle: true, format: 'iife', globalName: 'pstack', platform: 'browser',
    target: 'es2022', outfile: 'client.js', charset: 'utf8',
    banner: { js: "window.__ModuleLoader__.load({ id: 'ds-harness-pstack', factory(hostRequire) {" },
    footer: { js: 'return pstack; } });' },
});
