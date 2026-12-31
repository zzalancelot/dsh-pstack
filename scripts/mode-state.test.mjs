// Generated from scripts/mode-state.test.mts by npm run build:tools.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createModeState, registerModeTracking } from '../lib/mode-state.mjs';
import { normalizeConfig } from '../lib/settings.mjs';
import { collectCatalogue, routeHealth } from '../lib/model-catalog.mjs';
test('mode records normalize ids without activating a different conversation', () => {
    const state = createModeState();
    assert.equal(state.query('missing').known, false);
    state.record(' alpha ', 'on');
    assert.equal(state.query('session-alpha').mode, 'on');
    assert.equal(state.query('other-id').known, false);
    state.record('beta', 'off');
    assert.equal(state.query('session-beta').mode, 'off');
    assert.equal(state.query('other-id').known, false);
    assert.equal(state.query('alpha').mode, 'on');
});
test('Lite requires explicit entry before exit and does not activate a saved Full preference', () => {
    const state = createModeState();
    const mode = (taskMode = false) => state.query('session-chat', { taskMode }).sessionMode;
    assert.equal(mode(true), 'normal');
    state.record('chat', 'off');
    assert.equal(mode(), 'normal');
    state.record('chat', 'on');
    assert.equal(mode(), 'standard');
    assert.equal(mode(true), 'full');
    state.record('chat', 'off');
    assert.equal(mode(true), 'lite');
    assert.equal(state.query('chat', { taskWorker: true }).sessionMode, 'normal');
    assert.equal(state.query('chat').mode, 'off');
    state.record('chat', 'off');
    assert.equal(mode(), 'lite');
    state.record('chat', 'on');
    assert.equal(mode(true), 'full');
    assert.equal(mode(), 'standard');
});
test('an explicit reset does not resurrect a legacy role or pool', () => {
    const settings = normalizeConfig({
        models: { code: 'vendor/old', 'feature-refactoring': 'inherit', 'arena-runners': 'vendor/old' },
        pools: { strong: '', medium: '', weak: '' },
        reviewPanel: 'vendor/old',
    });
    assert.equal(settings.models['feature-refactoring'], 'inherit');
    assert.deepEqual(settings.pools, { strong: '', medium: '', weak: '' });
    assert.equal(normalizeConfig({ models: { code: 'vendor/old' } }).models['feature-refactoring'], 'vendor/old');
});
test('one failing provider does not erase the working provider or hide its error', async () => {
    const ctx = { get: () => ({
            listProviders: () => ['working', 'offline'],
            listModels: async (provider) => {
                if (provider === 'offline')
                    throw new Error('unavailable');
                return [{ id: 'code' }];
            },
            resolveModelInfo: async (provider, model) => {
                if (provider === 'offline')
                    throw new Error('unavailable');
                assert.equal(model, 'code');
                return { reasoning: { efforts: [{ id: 'high' }], defaultEffort: 'high' } };
            },
        }) };
    assert.deepEqual(await collectCatalogue(ctx), {
        providers: [{ provider: 'working', models: ['code'] }],
        errors: [{ provider: 'offline', message: 'unavailable' }],
    });
    const rows = await routeHealth(ctx, { models: { code: 'working/code' }, pools: { strong: 'working/code@high,offline/code' } });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].served, true);
    assert.deepEqual(rows[0].efforts, ['high']);
    assert.equal(rows[1].served, false);
});
test('tracking restores live sessions and observes only committed mode skill messages', () => {
    const state = createModeState();
    const listeners = new Map();
    const message = (name) => ({ source: { kind: 'skill-invocation', name, form: 'instructions' } });
    const restored = { id: 'restored', deriveMessages: () => [message('pstack'), message('pstack-off')] };
    registerModeTracking({
        on: (name, handler) => listeners.set(name, handler),
        get: () => ({ list: () => [restored] }),
    }, { aliases: ['work-mode'] }, state);
    assert.equal(state.query('restored').mode, 'off');
    assert.equal(state.query('restored').sessionMode, 'lite');
    const session = { id: 'alias-session', deriveMessages: () => [message('work-mode')] };
    listeners.get('session/created')(session);
    assert.equal(state.query('alias-session').mode, 'on');
    listeners.get('session/event')(session, { type: 'user/message', data: message('pstack-off') });
    assert.equal(state.query('alias-session').mode, 'off');
    listeners.get('session/event')(session, { type: 'tool/result', data: message('pstack') });
    listeners.get('session/event')(session, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '/pstack' }] } });
    assert.equal(state.query('alias-session').mode, 'off');
    assert.equal(state.query('alias-session').sessionMode, 'lite');
    listeners.get('session/event')(session, { type: 'user/message', data: message('work-mode') });
    assert.equal(state.query('alias-session').sessionMode, 'standard');
    assert.equal(state.query('another-session').known, false);
    state.record(undefined, 'on');
    assert.equal(state.query('latest').known, false);
});
test('restore uses original session commands after compaction, excluding inherited and replacement messages', () => {
    const state = createModeState(), listeners = new Map();
    registerModeTracking({
        on: (name, handler) => listeners.set(name, handler),
        get: () => undefined,
    }, {}, state);
    const command = (seq, name, text = '') => ({
        seq, type: 'user/message', data: { role: 'user', source: { kind: 'skill-invocation', name, form: 'instructions' },
            content: [{ type: 'text', text }] },
    });
    const entry = command(0, 'pstack'), exit = command(1, 'pstack-off');
    const replacement = { ...command(2, 'pstack'), surfaceOp: { op: 'replace', startSeq: 0, endSeq: 1 } };
    const session = { id: 'compact', snapshotEvents: () => [entry, exit, replacement],
        deriveMessages: () => [exit.data], isOwnSeq: (seq) => seq >= 0 };
    const restore = listeners.get('session/created');
    restore(session);
    assert.equal(state.query('compact').sessionMode, 'lite');
    listeners.get('session/disposed')(session);
    assert.equal(state.query('compact').known, false);
    restore({ ...session });
    assert.equal(state.query('compact').sessionMode, 'lite');
    const fork = { ...session, id: 'fork', isOwnSeq: (seq) => seq > 0 };
    restore(fork);
    assert.equal(state.query('fork').sessionMode, 'normal');
    const event = listeners.get('session/event');
    event(fork, entry);
    event(fork, replacement);
    event(fork, exit);
    assert.equal(state.query('fork').sessionMode, 'normal');
    // A new snapshot replaces the old projection even for the same session ID.
    restore({ ...session, snapshotEvents: () => [exit] });
    assert.equal(state.query('compact').sessionMode, 'normal');
    for (const text of ['Standard /pstack', 'Enter /pstack for shared module task-1. Use independent multi-agent collaboration.']) {
        restore({ ...session, snapshotEvents: () => [command(0, 'pstack', text), exit] });
        assert.equal(state.query('compact').sessionMode, 'normal');
    }
});
