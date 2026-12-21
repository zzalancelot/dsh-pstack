// Generated from tests/task-benchmark.test.mts by npm run build:tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { cases } from './task-cases.mjs';
import { fixture, score } from '../scripts/task-benchmark.mjs';
test('Task benchmark keeps 100 balanced cases plus one staged preemption scenario', () => {
    assert.equal(new Set(cases.map(c => c.id)).size, 101);
    assert.equal(new Set(cases.map(c => c.prompt)).size, 101);
    const counts = new Map();
    for (const c of cases) {
        const group = c.id.split('-')[0];
        counts.set(group, (counts.get(group) ?? 0) + 1);
        assert.ok(c.expected.trim());
        if (c.check === 'json')
            assert.equal(JSON.stringify(JSON.parse(c.expected)), c.expected);
    }
    assert.equal(counts.get('coordination'), 1);
    counts.delete('coordination');
    assert.deepEqual([...counts.values()], Array(10).fill(10));
    const coordination = cases.find(item => item.id === 'coordination-01');
    assert.equal(coordination?.check, 'review');
    assert.equal(coordination?.followUps?.length, 4);
    assert.ok(coordination?.followUps?.every(step => step.when && step.prompt));
});
test('Disposable shop fixture starts with passing smoke test and fixed data', t => {
    const cwd = fixture();
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const rows = JSON.parse(readFileSync(join(cwd, 'items.json'), 'utf8'));
    assert.equal(rows.reduce((n, r) => n + r.stock * r.price, 0), 3490);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const log = execFileSync(process.execPath, ['--test', '--test-reporter=tap', 'cart.test.mjs'], { cwd, env, encoding: 'utf8' });
    assert.match(log, /# pass 1/);
});
test('Benchmark uses final delivery, validates pair completeness and charges failures', () => {
    const native = { answer: '703', tokens: 100, elapsedMs: 1, recoveryAttempted: false, claimed: true };
    const sample = { id: 'math-01', model: 'fixture', native, full: { ...native, answer: 'wrong' } };
    const data = score([sample, { ...sample, full: { ...native, recoveryAttempted: true } }]);
    assert.equal(data.full.successRate, 0.5);
    assert.equal(data.full.firstPassRate, 0);
    assert.equal(data.full.tokensPerSuccess, 200);
    assert.equal(data.full.falseCompletions, 1);
    assert.equal(data.frameworkFailureRate, null);
    assert.equal(score([{ ...sample, frameworkFailure: true }]).frameworkFailureRate, 1);
    assert.equal(score([{ ...sample, id: 'format-01' }]).full.jsonFormatRate, 0);
    assert.throws(() => score([{ ...sample, id: 'web-01' }]), /Human review/);
    assert.throws(() => score([{ ...sample, full: { ...native, tokens: NaN } }]), /Incomplete/);
});
test('Offline delivery boundary permits self-contained cases and requires evidence on external cases', async () => {
    const { naturalDelivery } = await import('../lib/workspace-answer.mjs');
    for (const c of cases) {
        if (c.id.startsWith('clarify-'))
            continue; // Assess the question itself with the rubric.
        const answer = c.check === 'review' ? '示例答复' : c.expected;
        const session = { snapshotEvents: () => [
                { type: 'turn/start', data: {} },
                { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: answer }] } } },
                { type: 'turn/end', data: { reason: { kind: 'completed' } } },
            ] };
        const goal = { original: c.prompt, title: c.prompt, objective: c.prompt, criteria: [], constraints: [] };
        const result = naturalDelivery(session, goal, { intakeStart: 0, title: c.prompt, prompt: c.prompt, writeScopes: [] });
        assert.equal('answer' in result, /^(general|writing|math|format)-/.test(c.id), c.id);
    }
});
