// Generated from pstack-e2e/statistics/index.test.mts by npm run build:tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeText } from './index.mjs';
test('counts basic text and returns exactly the specified keys', () => {
    assert.deepEqual(analyzeText('Hello 123!'), {
        characters: 10,
        lines: 1,
        asciiLetters: 5,
        digits: 3,
        whitespace: 1,
    });
});
test('returns zero counts for an empty string', () => {
    assert.deepEqual(analyzeText(''), {
        characters: 0,
        lines: 0,
        asciiLetters: 0,
        digits: 0,
        whitespace: 0,
    });
});
test('counts emoji and other astral symbols as single code points', () => {
    assert.deepEqual(analyzeText('A\u{1F600}\u{1D11E}'), {
        characters: 3,
        lines: 1,
        asciiLetters: 1,
        digits: 0,
        whitespace: 0,
    });
});
test('counts combining marks separately from their base code point', () => {
    assert.equal(analyzeText('e\u0301').characters, 2);
});
test('counts a non-empty string without line endings as one line', () => {
    assert.equal(analyzeText('a').lines, 1);
});
test('counts LF line endings', () => {
    assert.deepEqual(analyzeText('a\nb\nc'), {
        characters: 5,
        lines: 3,
        asciiLetters: 3,
        digits: 0,
        whitespace: 2,
    });
});
test('counts each CRLF as one line ending and two whitespace characters', () => {
    assert.deepEqual(analyzeText('a\r\nb'), {
        characters: 4,
        lines: 2,
        asciiLetters: 2,
        digits: 0,
        whitespace: 2,
    });
});
test('counts mixed LF and CRLF line endings', () => {
    assert.equal(analyzeText('a\r\nb\nc\r\nd').lines, 4);
});
test('includes an empty final line after a trailing LF', () => {
    assert.equal(analyzeText('a\n').lines, 2);
    assert.equal(analyzeText('\n').lines, 2);
});
test('includes an empty final line after a trailing CRLF', () => {
    assert.equal(analyzeText('a\r\n').lines, 2);
    assert.equal(analyzeText('\r\n\r\n').lines, 3);
});
test('counts ASCII letters and excludes non-ASCII letters', () => {
    assert.equal(analyzeText('AZaz\u00E9\u4E2D\u03A9').asciiLetters, 4);
});
test('counts ASCII digits and excludes other numeral characters', () => {
    assert.equal(analyzeText('0123456789\u0663\uFF11').digits, 10);
});
test('uses JavaScript whitespace including tabs, newlines, NBSP and BOM', () => {
    const input = ' \t\n\r\u00A0\uFEFF\v\f\u2028\u2029\u2003';
    assert.equal(analyzeText(input).whitespace, 11);
    assert.equal(analyzeText(input).characters, 11);
});
test('excludes zero-width space from JavaScript whitespace', () => {
    assert.equal(analyzeText('\u200B').whitespace, 0);
});
test('treats a lone CR as whitespace without introducing an LF line', () => {
    assert.deepEqual(analyzeText('a\rb'), {
        characters: 3,
        lines: 1,
        asciiLetters: 2,
        digits: 0,
        whitespace: 1,
    });
});
const invalidInputs = [
    ['undefined', undefined],
    ['null', null],
    ['number', 42],
    ['object', {}],
    ['array', []],
    ['boolean', false],
    ['symbol', Symbol('text')],
    ['bigint', 1n],
    ['function', () => 'text'],
    ['boxed string', new String('text')],
];
for (const [type, input] of invalidInputs) {
    test(`throws TypeError for ${type} input`, () => {
        assert.throws(() => analyzeText(input), TypeError);
    });
}
