import { required } from './fixture-values.mjs'
import type { Fixture } from './fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerConfigRoute } from '../lib/settings-route.mjs'
import { normalizeConfig } from '../lib/settings.mjs'

test('the preview endpoint serves the full original GIF unchanged through either API mount', async () => {
  const original = await readFile(new URL('../assets/avatar/lauren-tan-original.gif', import.meta.url))
  assert.match(original.subarray(0, 6).toString(), /^GIF8[79]a$/)
  assert.ok(original.readUInt16LE(6) > 64 && original.readUInt16LE(8) > 64, 'the preview asset must not be the 64px icon')
  let handler: ((req: Fixture, res: Fixture) => Promise<void>) | undefined
  registerConfigRoute({ effect() {}, get: (key: string) => key === 'webServer' ? { register: (spec: Fixture) => { handler = spec.handler } } : undefined }, normalizeConfig({}))
  for (const prefix of ['/api/dsh-pstack', '/dsh-pstack']) {
    let status, headers, bytes
    await required(handler)({ method: 'GET', url: `${prefix}/avatar-original.gif` }, {
      writeHead(code: number, fields: Fixture) { status = code; headers = fields }, end(body: Fixture) { bytes = body },
    })
    assert.equal(status, 200)
    assert.equal(required(headers)['content-type'], 'image/gif')
    assert.equal(required(headers)['content-length'], original.length)
    assert.deepEqual(bytes, original, 'preserve all original frames; no resize, mask or re-encoding')
  }
})
