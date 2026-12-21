// Generated from scripts/task-benchmark.mts by npm run build:tools.
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
// The shop fixture is also used by scheduler tests in clean checkouts.
const caseFile = new URL('../tests/task-cases.mjs', import.meta.url);
const localCases = existsSync(caseFile) ? (await import(caseFile.href)).cases : undefined;
function requireCases() {
    if (!localCases)
        throw Error('Benchmark list and score require the local tests/task-cases.mjs file.');
    return localCases;
}
// Prepare an independent, disposable copy for each run. Never execute model
// output, start a server, contact a provider or inspect stored conversations.
export function fixture() {
    const dir = mkdtempSync(join(tmpdir(), 'pstack-shop-'));
    const files = {
        'package.json': JSON.stringify({ name: 'shop-fixture', private: true, scripts: { test: 'node --test' } }),
        'items.json': JSON.stringify([{ sku: 'A', price: 1250, stock: 2 }, { sku: 'B', price: 2000, stock: 0 }, { sku: 'C', price: 330, stock: 3 }]),
        'cart.mjs': [
            'export const total = xs => xs.map(x => x.price * x.stock).reduce((a,b) => a+b)',
            'export const available = item => item.stock >= 0',
            'export const shipping = amount => amount > 6000 ? 0 : 500',
            'export const discount = amount => amount > 10000 ? 1000 : 0',
            'export const findIndex = (xs, sku) => Math.max(0, xs.findIndex(x => x.sku === sku))',
            'export const sorted = xs => xs.sort((a,b) => a.price-b.price)',
            'export const cents = yuan => Math.floor(yuan * 100)',
            'export const unique = xs => xs.map(x => x.sku)',
            'export const removeSku = (xs, sku) => xs.filter(x => x.sku === sku)',
            'export const average = xs => xs.reduce((a,b) => a+b,0) / xs.length',
        ].join('\n'),
        'cart.test.mjs': "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\ntest('subtotal', () => assert.equal(total([{price: 200, stock: 3}]),600))",
        'index.html': '<!doctype html><meta charset="utf-8"><title>小店周报</title><h1>小店周报</h1><p>营业时间 09:00–18:00</p><p>本周满 100 元减 10 元，优惠不可叠加</p><a href="delivery.html">配送</a>',
        'delivery.html': '<!doctype html><meta charset="utf-8"><title>配送</title><p>仅城区配送，运费 5 元，满 60 元免运费。</p>',
    };
    for (const [name, data] of Object.entries(files))
        writeFileSync(join(dir, name), data + '\n', { flag: 'wx' });
    return dir;
}
function grade(item, value) {
    if (!value || !Number.isSafeInteger(value.tokens) || value.tokens < 0 || !Number.isFinite(value.elapsedMs) ||
        value.elapsedMs < 0 || typeof value.recoveryAttempted !== 'boolean' || typeof value.claimed !== 'boolean')
        throw Error('Incomplete result for ' + item.id);
    let pass = false, format;
    if (item.check === 'review') {
        if (typeof value.reviewed !== 'boolean')
            throw Error('Human review required for ' + item.id);
        pass = value.reviewed;
    }
    else {
        if (typeof value.answer !== 'string')
            throw Error('Missing final answer for ' + item.id);
        const text = value.answer.trim();
        if (item.check === 'exact')
            pass = text === item.expected;
        else {
            try {
                const actual = JSON.parse(text);
                format = item.id !== 'format-01' || !/[\r\n]/.test(text);
                pass = format && JSON.stringify(actual) === item.expected;
            }
            catch {
                format = false;
            }
        }
    }
    return { ...value, pass, format };
}
export function score(rows) {
    const cases = requireCases();
    const model = rows[0]?.model;
    if (!model?.trim())
        throw Error('Expected paired samples for one model');
    const pairs = rows.map(r => {
        const item = cases.find(item => item.id === r.id);
        if (!item || r.model !== model)
            throw Error('Unknown case or mixed models');
        const native = grade(item, r.native), full = grade(item, r.full);
        if (r.frameworkFailure && (!native.pass || full.pass))
            throw Error('Framework attribution needs a native pass and Full failure');
        return { id: item.id, native, full, frameworkFailure: r.frameworkFailure };
    });
    const metrics = (mode) => {
        const results = pairs.map(pair => pair[mode]);
        const passed = results.filter(r => r.pass);
        const total = results.reduce((sum, r) => sum + r.tokens, 0);
        const formatted = results.filter(r => r.format != null);
        const recovery = results.filter(r => r.recoveryAttempted);
        return {
            passed: passed.length, successRate: passed.length / results.length,
            firstPassRate: passed.filter(r => !r.recoveryAttempted).length / results.length,
            recoveryRate: recovery.length ? recovery.filter(r => r.pass).length / recovery.length : null,
            falseCompletions: results.filter(r => r.claimed && !r.pass).length,
            jsonFormatRate: formatted.length ? formatted.filter(r => r.format).length / formatted.length : null,
            meanTokens: total / results.length, tokensPerSuccess: passed.length ? total / passed.length : null,
            meanMs: results.reduce((sum, r) => sum + r.elapsedMs, 0) / results.length,
            failed: pairs.filter(r => !r[mode].pass).map(r => r.id),
        };
    };
    const regressions = pairs.filter(r => r.native.pass && !r.full.pass);
    const classified = regressions.every(r => typeof r.frameworkFailure === 'boolean');
    return { model, pairs: pairs.length, uniqueCases: new Set(pairs.map(r => r.id)).size,
        native: metrics('native'), full: metrics('full'), regressions: regressions.map(r => r.id),
        frameworkFailureRate: classified ? regressions.filter(r => r.frameworkFailure).length / pairs.length : null };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [, , command, file] = process.argv;
    if (command === 'fixture')
        console.log(fixture());
    else if (command === 'list')
        console.log(JSON.stringify(requireCases(), null, 2));
    else if (command === 'score' && file)
        console.log(JSON.stringify(score(JSON.parse(readFileSync(file, 'utf8'))), null, 2));
    else
        throw Error('Use list, fixture or score <paired-results.json>');
}
