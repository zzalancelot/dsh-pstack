// Generated from scripts/settings-health.test.mts by npm run build:tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { normalizeConfig } from '../lib/settings.mjs';
import { checkSettingsHealth } from '../lib/settings-health.mjs';
import { registerConfigRoute } from '../lib/settings-route.mjs';
test('checks selected routes once and requires actual successful completion, including CLI startup', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'pstack-health-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const cli = join(cwd, 'cli');
    await writeFile(cli, '#!/bin/sh\n[ "$1" = "--version" ]\n');
    await chmod(cli, 0o755);
    const calls = [];
    const ctx = { get: () => ({ resolveCallConfig: async (value) => value,
            async *stream(options) { calls.push(options); yield { type: 'finish', reason: { kind: 'stop' } }; },
        }) };
    const settings = normalizeConfig({ models: { 'bug-fix': 'vendor/code', requirements: 'cli:fixture' },
        pools: { strong: 'vendor/code@high' }, verificationCli: 'fixture', cliPaths: { fixture: cli } });
    assert.deepEqual(await checkSettingsHealth(ctx, settings), { available: true, unavailable: [], message: '都可用' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].model, 'code');
    assert.equal(calls[0].messages.length, 1);
    assert.ok(calls[0].maxTokens <= 128);
    assert.equal(calls[0].tools, undefined);
    await writeFile(cli, '#!/bin/sh\necho private-token >&2\nexit 1\n');
    const failed = await checkSettingsHealth(ctx, settings);
    assert.deepEqual(failed.unavailable, ['cli:fixture']);
    assert.ok(!JSON.stringify(failed).includes('private-token'));
});
test('metadata-only, provider errors, partial streams and timeouts cannot report green', async () => {
    const ctx = { get: () => ({
            resolveCallConfig: async (value) => { if (value.model === 'config-error')
                throw new Error('secret credential'); return value; },
            async *stream({ model }) {
                if (model === 'hang') {
                    await new Promise(resolve => setTimeout(resolve, 80));
                    return;
                }
                if (model === 'partial') {
                    yield { type: 'text-delta', text: 'OK' };
                    return;
                }
                yield { type: 'finish', reason: { kind: model === 'broken' ? 'error' : 'max-tokens' } };
            },
        }) };
    const settings = normalizeConfig({ pools: { strong: 'vendor/good,vendor/broken,vendor/partial,vendor/hang,vendor/config-error,cli:missing-health-fixture' } });
    const result = await checkSettingsHealth(ctx, settings, { timeoutMs: 20 });
    assert.equal(result.available, false);
    assert.deepEqual(result.unavailable, ['vendor/broken', 'vendor/partial', 'vendor/hang', 'vendor/config-error', 'cli:missing-health-fixture']);
    assert.ok(!JSON.stringify(result).includes('secret'));
    assert.equal((await checkSettingsHealth({ get: () => ({ resolveModelInfo: async () => ({}) }) }, normalizeConfig({ models: { 'bug-fix': 'vendor/code' } }))).available, false);
});
test('health endpoint checks unsaved selections without saving settings and validates input', async () => {
    let handler;
    const called = [];
    const ctx = { effect() { }, get: (name) => name === 'webServer' ? { register: (spec) => { handler = spec.handler; } }
            : name === 'configEditor' ? { edit: () => assert.fail('health must not save') }
                : name === 'llm' ? { resolveCallConfig: async (value) => value, async *stream(value) { called.push(value.model); yield { type: 'finish', reason: { kind: 'stop' } }; } } : undefined };
    registerConfigRoute(ctx, normalizeConfig({ models: { 'bug-fix': 'vendor/saved' } }));
    const request = async (body, method = 'POST') => {
        let status, result = {};
        await handler({ method, url: '/api/dsh-pstack/health', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, { writeHead: (code) => { status = code; }, end: (bytes) => { result = JSON.parse(bytes); } });
        return { status, result };
    };
    assert.equal((await request({ models: { 'bug-fix': 'vendor/draft' } })).result.message, '都可用');
    assert.deepEqual(called, ['draft']);
    assert.equal((await request({ models: [] })).status, 400);
    assert.equal((await request({}, 'GET')).status, 405);
});
test('health skips disabled providers even when another provider has the same model', async () => {
    const calls = [];
    const ctx = { get: () => ({ resolveCallConfig: async (value) => value,
            async *stream(options) { calls.push(options.provider); yield { type: 'finish', reason: { kind: 'stop' } }; },
        }) };
    const settings = normalizeConfig({ disabledProviders: ['vendor'], pools: { strong: 'vendor/flash,other/flash' },
        verificationModel: 'vendor/pro', models: { 'bug-fix': 'vendor/code' } });
    assert.match((await checkSettingsHealth(ctx, settings)).message, /已跳过禁用渠道的 3 个模型/);
    assert.deepEqual(calls, ['other']);
});
