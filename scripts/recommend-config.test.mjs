// Generated from scripts/recommend-config.test.mts by npm run build:tools.
import { required } from './fixture-values.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { recommendConfiguration } from '../lib/recommend-config.mjs';
import { registerConfigRoute } from '../lib/settings-route.mjs';
import { normalizeConfig } from '../lib/settings.mjs';
const flash = { provider: 'deepseek-account', model: 'deepseek-flash' };
const rows = [
    { route: 'vendor/code', provider: 'vendor', model: 'code', name: 'Code', contextWindow: 200000, efforts: ['high'] },
    { route: 'deepseek-official/deepseek-flash', provider: 'deepseek-official', model: 'deepseek-flash' },
    { route: 'broken/model', provider: 'broken', model: 'model', error: 'missing credential' },
    { route: 'deepseek-account/deepseek-flash', ...flash },
];
const reply = { strong: [1], medium: [3, 2], weak: [] };
const pools = { strong: 'vendor/code', medium: 'deepseek-account/deepseek-flash,deepseek-official/deepseek-flash', weak: '' };
function fixture(answer, finish = 'stop', retries = []) {
    const calls = [];
    const responses = [answer, ...retries];
    const ctx = { get: (name) => name === 'llm' ? {
            async *stream(options) {
                calls.push(options);
                const response = responses.length > 1 ? responses.shift() : responses[0];
                yield { type: 'text-delta', text: '```json\n' };
                yield { type: 'text-delta', text: JSON.stringify(response) + '\n```' };
                if (finish)
                    yield { type: 'finish', reason: { kind: finish } };
            },
        } : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'vendor', model: 'code' }) } : undefined };
    return { ctx, calls };
}
test('one account Flash call classifies every available route once and preserves rank within a pool', async () => {
    const { ctx, calls } = fixture(reply);
    const signal = new AbortController().signal;
    const result = await recommendConfiguration(ctx, { rows: [...rows, rows[0]], signal });
    assert.deepEqual(result, { source: flash, recommendation: { pools } });
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(call.provider, flash.provider);
    assert.equal(call.model, flash.model);
    assert.equal(call.signal, signal);
    assert.equal(call.tools, undefined);
    assert.equal(call.reasoningEffort, 'off');
    assert.equal(call.maxTokens, 8192);
    assert.equal(call.messages.length, 1);
    const prompt = call.messages[0].content[0].text;
    assert.match(prompt, /我希望你可以把我当前配置下的所有可用模型，按照强中弱三个等级分分类/);
    assert.match(prompt, /200000/);
    assert.doesNotMatch(prompt, /broken|missing credential/);
    assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)).map((item) => item.route), ['vendor/code', 'deepseek-official/deepseek-flash', 'deepseek-account/deepseek-flash']);
});
test('missing or error-flagged discovery rows do not block the account Flash classifier', async () => {
    for (const catalogue of [rows.slice(0, 3), [...rows.slice(0, 3), { ...rows[3], error: 'metadata unavailable' }]]) {
        const { ctx, calls } = fixture(reply);
        const result = await recommendConfiguration(ctx, { rows: catalogue });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].reasoningEffort, 'off');
        assert.equal(calls[0].maxTokens, 8192);
        assert.deepEqual(result.recommendation.pools, pools);
    }
});
test('classifier invocation failures surface the underlying error without retry', async () => {
    let calls = 0;
    const denied = Object.assign(new Error('Sign in to DeepSeek to use the account provider.'), { code: 'ACCOUNT_SIGN_IN_REQUIRED' });
    const ctx = { get: (name) => name === 'llm' ? {
            async *stream() {
                calls += 1;
                throw denied;
            },
        } : undefined };
    await assert.rejects(recommendConfiguration(ctx, { rows }), (error) => {
        assert.match(error.message, /Flash 调用失败/);
        assert.match(error.message, /ACCOUNT_SIGN_IN_REQUIRED/);
        assert.match(error.message, /Sign in to DeepSeek/);
        assert.equal(error.cause, denied);
        return true;
    });
    assert.equal(calls, 1);
});
test('missing models are classified by a focused repair call and merged into the result', async () => {
    const first = { strong: [1], medium: [3], weak: [] };
    const { ctx, calls } = fixture(first, 'stop', [{ strong: [], medium: [2], weak: [] }]);
    const result = await recommendConfiguration(ctx, { rows });
    assert.deepEqual(result.recommendation.pools, pools);
    assert.equal(calls.length, 2);
    const repair = calls[1].messages[0].content[0].text;
    assert.match(repair, /漏掉了这些编号：2/);
    assert.deepEqual(JSON.parse(repair.split('\n').at(-1)).map((item) => [item.id, item.route]), [[2, 'deepseek-official/deepseek-flash']]);
    assert.doesNotMatch(repair, /vendor\/code|deepseek-account/);
});
test('duplicate and invalid IDs are ignored when every model still has a valid placement', async () => {
    const { ctx, calls } = fixture({ strong: [1, 1, 99], medium: [3, 2], weak: ['cli:codex'] });
    const result = await recommendConfiguration(ctx, { rows });
    assert.deepEqual(result.recommendation.pools, pools);
    assert.equal(calls.length, 1);
});
test('models still missing after repair rounds fall back to the weak pool', async () => {
    const { ctx, calls } = fixture({ strong: [1], medium: [3], weak: [] });
    const result = await recommendConfiguration(ctx, { rows });
    assert.deepEqual(result.recommendation.pools, {
        strong: 'vendor/code',
        medium: 'deepseek-account/deepseek-flash',
        weak: 'deepseek-official/deepseek-flash',
    });
    assert.equal(calls.length, 3);
    assert.match(calls[1].messages[0].content[0].text, /漏掉了这些编号：2/);
    assert.match(calls[2].messages[0].content[0].text, /漏掉了这些编号：2/);
});
test('malformed classifications and incomplete streams reject without retry', async () => {
    for (const answer of [null, { strong: [1], medium: [2, 3] }, { ...reply, weak: 'bad' }]) {
        const { ctx, calls } = fixture(answer);
        await assert.rejects(recommendConfiguration(ctx, { rows }), /Flash/);
        assert.equal(calls.length, 1);
    }
    for (const finish of ['error', 'max-tokens', '']) {
        const { ctx, calls } = fixture(reply, finish);
        await assert.rejects(recommendConfiguration(ctx, { rows }), /Flash/);
        assert.equal(calls.length, 1);
    }
});
test('incomplete classifications report the actual finish reason', async () => {
    const capped = fixture(reply, 'max-tokens');
    await assert.rejects(recommendConfiguration(capped.ctx, { rows }), /Flash 未完成分类：输出达到上限（max-tokens，8192 tokens），请重试。/);
    const missing = fixture(reply, '');
    await assert.rejects(recommendConfiguration(missing.ctx, { rows }), /Flash 未完成分类：未收到结束状态，请重试。/);
});
test('catalogues over 300 routes are classified without truncation', async () => {
    const extra = Array.from({ length: 310 }, (_, i) => ({ provider: 'vendor', model: 'm' + i, route: 'vendor/m' + i }));
    const { ctx, calls } = fixture({ ...reply, weak: extra.map((_, i) => i + 4) });
    const result = await recommendConfiguration(ctx, { rows: [...rows, ...extra] });
    assert.match(calls[0].messages[0].content[0].text, /vendor\/m309/);
    assert.deepEqual(result.recommendation.pools, { ...pools, weak: extra.map(row => row.route).join(',') });
});
test('recommend endpoint uses fresh discovery without sending local CLI paths or writing settings', async () => {
    let handler;
    const config = { models: { 'bug-fix': 'vendor/code' }, cliPaths: { codex: '/private/bin/codex' }, pools: { weak: 'vendor/code' } };
    const { ctx: model, calls } = fixture(reply);
    const ctx = {
        effect() { },
        fiber: { entry: { options: { config } } },
        get: (name) => name === 'webServer' ? { register: (spec) => { handler = spec.handler; } }
            : name === 'llm' ? {
                ...model.get('llm'),
                listProviders: () => rows.map(row => ({ id: row.provider })),
                listModels: async (provider) => rows.filter(row => row.provider === provider).map(row => row.model),
                resolveModelInfo: async (provider) => {
                    if (provider === 'broken')
                        throw new Error('missing credential');
                    return {};
                },
            } : undefined,
    };
    registerConfigRoute(ctx, normalizeConfig(config));
    let status, data = {};
    const post = (headers) => required(handler)({ method: 'POST', url: '/api/dsh-pstack/recommend', headers }, { writeHead: (code) => { status = code; }, end: (bytes) => { data = JSON.parse(bytes); } });
    await post({ 'sec-fetch-site': 'cross-site', 'x-pstack-action': 'recommend' });
    assert.equal(status, 403);
    await post({ 'x-pstack-action': 'recommend' });
    assert.equal(status, 200, data.reason);
    assert.deepEqual(data, { ok: true, source: flash, recommendation: { pools } });
    assert.deepEqual(config.pools, { weak: 'vendor/code' });
    assert.equal(calls.length, 1);
    assert.doesNotMatch(calls[0].messages[0].content[0].text, /codex|missing credential|bug-fix/);
});
test('channel exclusions apply to the classifier and its input independently of model name', async () => {
    const { ctx, calls } = fixture({ strong: [1], medium: [], weak: [2] });
    await assert.rejects(recommendConfiguration(ctx, { rows, disabledProviders: ['deepseek-account'] }), /渠道已禁用/);
    assert.equal(calls.length, 0);
    const answer = await recommendConfiguration(ctx, { rows, disabledProviders: ['deepseek-official'] });
    assert.deepEqual(answer.recommendation.pools, { strong: 'vendor/code', medium: '', weak: rows[3].route });
    assert.doesNotMatch(calls[0].messages[0].content[0].text, /deepseek-official/);
});
