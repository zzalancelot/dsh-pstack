import { build } from 'esbuild'
import { readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
// Keep one ESM file per host module. Runtime asset URLs and module singletons
// must resolve identically from linked checkouts and installed packages.
for (const [source, outdir] of [['host', 'lib'], ['shared', 'shared']]) {
  const dir = 'src/' + source
  const entryPoints = (await readdir(dir, { recursive: true }).catch(error => {
    if (source === 'shared' && error.code === 'ENOENT') return []
    throw error
  }))
    .filter(path => path.endsWith('.mts') && !path.endsWith('.d.mts'))
    .map(path => dir + '/' + path)
  if (!entryPoints.length) continue
  await build({ entryPoints, outbase: dir, outdir, platform: 'node', target: 'node20',
    format: 'esm', outExtension: { '.js': '.mjs' }, charset: 'utf8',
    banner: { js: '// Generated from ' + dir + ' by npm run build.' } })
}
