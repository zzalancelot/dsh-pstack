// Generated from tests/check-seatbelt.test.mts by npm run build:tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { composeSeatbelt, withSeatbelt } from '../lib/check-seatbelt.mjs';
const base = '(version 1) (allow default) (deny file-write*) (allow file-write* (literal "/dev/null"))';
const scope = { command: 'wrapped', inner: 'node --test', loopback: false, scratch: '/private/tmp/check' };
const request = (profile = base, command = scope.command) => ['sandbox-exec', '-p', profile, '--', 'bash', '-c', command];
test('Seatbelt keeps host restrictions and only combines matching local checks', () => {
    const original = request();
    const combined = composeSeatbelt(original, scope);
    assert.equal(combined.at(-1), scope.inner);
    assert.ok(combined[2].startsWith(base));
    assert.match(combined[2].slice(base.length), /deny file-write.*require-not.*deny network/);
    assert.doesNotMatch(combined[2].slice(base.length), /allow /);
    const granted = composeSeatbelt(original, { ...scope, loopback: 18443 })[2];
    assert.match(granted, /localhost:18443/);
    assert.doesNotMatch(granted, /network-bind|network-inbound|localhost:\*/);
    assert.throws(() => composeSeatbelt(original, { ...scope, loopback: 70000 }), /Invalid loopback port/);
    for (const other of [request(base + ' (deny network*)'), request(base, 'other'), ['bash', '-c', scope.command],
        request('(version 1) (allow default)'), [...original, 'more']])
        assert.equal(composeSeatbelt(other, scope), other);
});
test('Seatbelt separates concurrent native calls and restores provider after failure', { skip: process.platform !== 'darwin' }, async () => {
    const confine = async (argv) => ({ argv });
    const provider = { confine };
    const call = async () => (await provider.confine(request())).argv.at(-1);
    await Promise.all(['a', 'b'].map(inner => withSeatbelt(provider, { ...scope, inner }, async () => {
        await Promise.resolve();
        assert.equal(await call(), inner);
    })).concat([call().then(command => assert.equal(command, scope.command))]));
    assert.equal(provider.confine, confine);
    await assert.rejects(withSeatbelt(provider, scope, async () => { throw new Error('abort'); }), /abort/);
    assert.equal(provider.confine, confine);
});
