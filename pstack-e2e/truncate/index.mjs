// Generated from pstack-e2e/truncate/index.mts by npm run build:tools.
export function truncateText(input, maxLength) {
    if (typeof input !== 'string') {
        throw new TypeError('input must be a string');
    }
    if (typeof maxLength !== 'number' || !Number.isInteger(maxLength) || maxLength < 0) {
        throw new RangeError('maxLength must be a non-negative integer number');
    }
    if (maxLength === 0)
        return '';
    const codePoints = Array.from(input);
    if (codePoints.length <= maxLength)
        return input;
    return codePoints.slice(0, maxLength - 1).join('') + '\u2026';
}
