// Generated from pstack-e2e/normalize/index.test.mts by npm run build:tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText } from './index.mjs';
test('trims leading and trailing spaces', () => {
    assert.equal(normalizeText('   hello world   '), 'hello world');
});
test('preserves an already normalized string', () => {
    const input = 'hello world';
    assert.strictEqual(normalizeText(input), input);
});
test('collapses repeated internal spaces', () => {
    assert.equal(normalizeText('one    two  three'), 'one two three');
});
test('collapses internal tabs', () => {
    assert.equal(normalizeText('one\t\ttwo\tthree'), 'one two three');
});
test('collapses line endings and mixed whitespace', () => {
    assert.equal(normalizeText('\n one\r\n\t two\n three \r\n'), 'one two three');
});
test('normalizes Unicode whitespace to ASCII spaces', () => {
    assert.equal(normalizeText('\u3000one\u00a0\u2003two\u2028three\u2029\ufeff'), 'one two three');
});
test('returns an empty string for whitespace-only input', () => {
    assert.equal(normalizeText(' \t\n\r\v\f\u00a0\u2003\u3000'), '');
});
test('preserves Chinese characters', () => {
    assert.equal(normalizeText('\u3000\u4f60\u597d  \u4e16\u754c\u3000'), '\u4f60\u597d \u4e16\u754c');
});
test('preserves mixed Chinese and English text', () => {
    assert.equal(normalizeText(' \u4f60\u597d\tHello  \u4e16\u754c World '), '\u4f60\u597d Hello \u4e16\u754c World');
});
test('preserves emoji, combining marks, and other Unicode characters', () => {
    assert.equal(normalizeText(' \u{1f469}\u200d\u{1f4bb}\t cafe\u0301  \u03bb '), '\u{1f469}\u200d\u{1f4bb} cafe\u0301 \u03bb');
});
test('preserves non-whitespace zero-width characters', () => {
    assert.equal(normalizeText('a\u200bb\u200dc'), 'a\u200bb\u200dc');
});
test('returns an empty string for empty input', () => {
    assert.strictEqual(normalizeText(''), '');
});
test('throws TypeError for non-string primitive inputs', () => {
    for (const input of [undefined, null, true, false, 0, 42, NaN, 1n, Symbol('text')]) {
        assert.throws(() => normalizeText(input), TypeError);
    }
});
test('rejects objects, arrays, functions, and boxed strings without coercion', () => {
    const inputObject = {
        toString() {
            assert.fail('normalizeText must validate the type before coercion');
        },
    };
    for (const input of [inputObject, [], () => 'text', new String('text')]) {
        assert.throws(() => normalizeText(input), TypeError);
    }
});
test('leaves the original input value unchanged', () => {
    const input = '  hello\t\tworld  ';
    const original = input;
    assert.equal(normalizeText(input), 'hello world');
    assert.strictEqual(input, original);
    assert.equal(input, '  hello\t\tworld  ');
});
test('is idempotent and returns a primitive string', () => {
    const result = normalizeText(' \u4f60\u597d\n\tworld  ');
    assert.equal(typeof result, 'string');
    assert.strictEqual(normalizeText(result), result);
});
