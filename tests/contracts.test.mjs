// Generated from tests/contracts.test.mts by npm run build:tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isTaskModeRequest, isTaskModeResponse, isWorkerMode, errorMessage, RequestError } from '../shared/contracts.mjs';
import { parseModelRoute, nativeKey, splitEffort } from '../shared/models.mjs';
test('mode changes require an exact session id and a boolean, workers cannot request Full', () => {
    const session = 'session-a_1';
    assert.ok(isTaskModeRequest({ session, enabled: false }));
    assert.ok(isTaskModeResponse({ ok: true, session, taskMode: true }));
    for (const bad of [null, [], {}, '../etc', 'x'.repeat(129), '', 1]) {
        assert.equal(isTaskModeRequest({ session: bad, enabled: true }), false);
        assert.equal(isTaskModeResponse({ session: bad, ok: true, taskMode: false }), false);
    }
    for (const bad of ['true', 1, null]) {
        assert.equal(isTaskModeRequest({ session, enabled: bad }), false);
        assert.equal(isTaskModeResponse({ session, ok: true, taskMode: bad }), false);
    }
    assert.equal(isTaskModeResponse({ session, ok: false, taskMode: true }), false);
    assert.deepEqual(['lite', 'standard', 'full', null].filter(isWorkerMode), ['lite', 'standard']);
    const conflict = new RequestError(409, 'concurrent edit');
    assert.equal(conflict.status, 409);
    assert.equal(errorMessage(conflict), 'concurrent edit');
});
test('provider is part of identity, effort belongs to usage', () => {
    const [route, effort] = splitEffort('vendor/team/model@high');
    assert.equal(effort, 'high');
    assert.equal(nativeKey(parseModelRoute(route)), 'vendor/team/model');
    assert.notDeepEqual(parseModelRoute(route), parseModelRoute('other/team/model'));
    assert.deepEqual(parseModelRoute('cli:codex'), { kind: 'cli', id: 'codex' });
    for (const value of ['cli:', 'bad', 'vendor/', '/model'])
        assert.equal(parseModelRoute(value), undefined);
});
