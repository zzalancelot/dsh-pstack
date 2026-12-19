// Generated from scripts/model-review.test.mts by npm run build:tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeConfig } from '../lib/settings.mjs';
import { registerConfigRoute } from '../lib/settings-route.mjs';
import { configRevision } from '../lib/settings-persistence.mjs';
import { checkSettingsHealth } from '../lib/settings-health.mjs';
import { verifyProject } from '../lib/verification.mjs';
const route = 'demo/team/reviewer';
const settings = normalizeConfig({ verificationModel: route });
test('reviewer selection saves mutually exclusive routes and validates against the DSH catalogue', async () => {
    let handler;
    const entry = { options: { config: { verificationCli: 'codex', cliPaths: { codex: process.execPath }, autoAuthorizeModels: false } } };
    const services = {
        webServer: { register(spec) { handler = spec.handler; } },
        configEditor: { edit(target, update) { target.options.config = update(target.options.config); } },
        llm: { listProviders: () => ['demo'], listModels: async () => ['team/reviewer'] },
    };
    const ctx = { effect() { }, fiber: { entry }, get: (key) => services[key] };
    registerConfigRoute(ctx, normalizeConfig(entry.options.config));
    async function save(body) {
        let status;
        await handler({ url: '/api/dsh-pstack/config', method: 'POST', async *[Symbol.asyncIterator]() {
                yield Buffer.from(JSON.stringify({ revision: configRevision(entry.options.config), ...body }));
            } }, { writeHead(code) { status = code; }, end() { } });
        return status;
    }
    assert.equal(await save({ verificationModel: 'missing/model' }), 400);
    assert.equal(await save({ verificationModel: route, verificationCli: 'codex' }), 400);
    assert.equal(await save({ verificationModel: route }), 200);
    assert.equal(entry.options.config.verificationCli, '');
    assert.equal(normalizeConfig(entry.options.config).verificationModel, route);
    assert.equal(await save({ verificationCli: 'codex' }), 200);
    assert.equal(entry.options.config.verificationModel, '');
    assert.equal(entry.options.config.verificationCli, 'codex');
});
test('a native reviewer runs independently, uses bounded evidence, and requires complete JSON and stable files', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'pstack-model-review-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const signal = new AbortController().signal;
    let count = 0, finish = 'stop', mutate = false;
    const report = { verdict: 'PASS', summary: 'review complete', findings: [] };
    const llm = {
        async *stream(request) {
            count++;
            assert.equal(request.provider, 'demo');
            assert.equal(request.model, 'team/reviewer');
            assert.equal(request.tools, undefined);
            assert.equal(request.messages.length, 1);
            assert.match(request.messages[0].content[0].text, /Check boundaries/);
            if (mutate)
                await writeFile(join(cwd, 'change.js'), 'changed');
            yield { type: 'text-delta', text: JSON.stringify(report) };
            yield { type: 'finish', reason: { kind: finish } };
        },
    };
    const run = () => verifyProject(settings, cwd, 'Check boundaries', signal, { llm });
    const first = await run();
    assert.equal(first.verdict, 'PASS');
    assert.equal(first.reviewer, route);
    assert.equal(JSON.parse(await readFile(join(cwd, first.evidence), 'utf8')).reviewer, route);
    finish = 'max-tokens';
    assert.equal((await run()).verdict, 'BLOCKED');
    finish = 'stop';
    report.findings.push({ title: 'defect', evidence: 'failing assertion' });
    assert.equal((await run()).verdict, 'ISSUES');
    report.findings = [{}];
    assert.equal((await run()).verdict, 'BLOCKED');
    report.findings = [];
    mutate = true;
    assert.equal((await run()).verdict, 'BLOCKED');
    assert.equal(count, 5);
});
test('health checks include a model used only by independent review', async () => {
    const seen = [];
    const llm = { resolveCallConfig: (request) => seen.push(request),
        async *stream() { yield { type: 'finish', reason: { kind: 'stop' } }; } };
    const result = await checkSettingsHealth({ get: () => llm }, settings);
    assert.ok(result.available);
    assert.deepEqual(seen, [{ provider: 'demo', model: 'team/reviewer' }]);
});
test('a timed out or cancelled native request cannot issue PASS', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'pstack-review-cancel-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    for (const cancel of [true, false]) {
        const controller = new AbortController();
        const llm = { async *stream({ signal }) {
                if (cancel)
                    controller.abort();
                if (!signal.aborted)
                    await new Promise(resolve => {
                        const guard = setTimeout(resolve, 1000);
                        signal.addEventListener('abort', () => { clearTimeout(guard); resolve(); }, { once: true });
                    });
                yield { type: 'text-delta', text: '{"verdict":"PASS","summary":"late","findings":[]}' };
                yield { type: 'finish', reason: { kind: 'stop' } };
            } };
        const result = await verifyProject(settings, cwd, 'review', controller.signal, { llm, timeoutMs: 20 });
        assert.equal(result.verdict, 'BLOCKED');
        assert.match(result.summary, cancel ? /取消/ : /超时/);
    }
});
