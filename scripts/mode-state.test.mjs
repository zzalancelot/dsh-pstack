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
    const session = { id: 'alias-session', deriveMessages: () => [message('work-mode')] };
    listeners.get('session/created')(session);
    assert.equal(state.query('alias-session').mode, 'on');
    listeners.get('session/event')(session, { type: 'user/message', data: message('pstack-off') });
    assert.equal(state.query('alias-session').mode, 'off');
    listeners.get('session/event')(session, { type: 'tool/result', data: message('pstack') });
    listeners.get('session/event')(session, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '/pstack' }] } });
    assert.equal(state.query('alias-session').mode, 'off');
    assert.equal(state.query('another-session').known, false);
    state.record(undefined, 'on');
    assert.equal(state.query('latest').known, false);
});
