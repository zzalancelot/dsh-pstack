// Generated from pstack-e2e/truncate/index.test.mts by npm run build:tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { truncateText } from './index.mjs';
test('returns input shorter than the limit unchanged', () => {
    assert.equal(truncateText('hello', 8), 'hello');
});
test('returns input at the exact boundary unchanged', () => {
    assert.equal(truncateText('hello', 5), 'hello');
});
test('reserves one code point for a single-character ellipsis', () => {
    assert.equal(truncateText('hello world', 6), 'hello\u2026');
});
test('truncates input only one code point beyond the boundary', () => {
    assert.equal(truncateText('hello', 4), 'hel\u2026');
});
test('zero limit returns an empty string for nonempty input', () => {
    assert.equal(truncateText('hello', 0), '');
});
test('one limit returns an ellipsis when truncation is needed', () => {
    assert.equal(truncateText('hello', 1), '\u2026');
});
test('one limit preserves a single code point', () => {
    assert.equal(truncateText('x', 1), 'x');
    assert.equal(truncateText('\u{1F600}', 1), '\u{1F600}');
});
test('empty input is preserved for all representative limits', () => {
    for (const limit of [0, 1, 10, Number.MAX_SAFE_INTEGER]) {
        assert.equal(truncateText('', limit), '');
    }
});
test('astral characters count as one code point at the exact boundary', () => {
    assert.equal(truncateText('\u{1F600}\u{1F680}', 2), '\u{1F600}\u{1F680}');
});
test('truncation preserves complete surrogate pairs', () => {
    assert.equal(truncateText('\u{1F600}\u{1F680}\u{1F984}', 2), '\u{1F600}\u2026');
});
test('mixed ASCII and astral characters retain the correct prefix', () => {
    assert.equal(truncateText('a\u{1F600}b\u{1F680}c', 4), 'a\u{1F600}b\u2026');
});
test('combining marks are individual code points', () => {
    assert.equal(truncateText('e\u0301x', 3), 'e\u0301x');
    assert.equal(truncateText('e\u0301x', 2), 'e\u2026');
});
test('rejects non-string input with a descriptive error', () => {
    for (const input of [undefined, null, 123, NaN, true, {}, [], new String('hello'), Symbol('text')]) {
        assert.throws(() => truncateText(input, 5), {
            name: 'TypeError',
            message: 'input must be a string',
        });
    }
});
test('rejects invalid lengths with a descriptive error', () => {
    for (const limit of [undefined, null, '3', true, {}, [], -1, -0.5, 1.5, NaN, Infinity, -Infinity, 3n, Symbol('limit')]) {
        assert.throws(() => truncateText('hello', limit), {
            name: 'RangeError',
            message: 'maxLength must be a non-negative integer number',
        });
    }
});
test('validates arguments even when an early return would be possible', () => {
    assert.throws(() => truncateText(123, 0), /input must be a string/);
    assert.throws(() => truncateText('', -1), /maxLength must be a non-negative integer number/);
});
test('result never exceeds its code-point limit across Unicode samples', () => {
    const samples = ['', 'abcdef', '\u{1F600}\u{1F680}\u{1F984}', 'a\u{1F600}b\u{1F680}c', 'e\u0301xyz', '\u4F60\u597D\u4E16\u754C', '\u{1F469}\u200D\u{1F4BB}'];
    for (const input of samples) {
        const points = Array.from(input);
        for (let limit = 0; limit <= points.length + 2; limit += 1) {
            const result = truncateText(input, limit);
            assert.ok(Array.from(result).length <= limit);
            if (points.length <= limit) {
                assert.equal(result, input);
            }
            else if (limit > 0) {
                assert.equal(Array.from(result).length, limit);
                assert.ok(result.endsWith('\u2026'));
            }
        }
    }
});
