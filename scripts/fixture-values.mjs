// Generated from scripts/fixture-values.mts by npm run build:tools.
import assert from 'node:assert/strict';
/** Fail at the lookup, before a missing fixture can mask the assertion being tested. */
export function required(value) {
    assert.ok(value !== null && value !== undefined, 'Expected a fixture value');
    return value;
}
export function inventory(result) {
    assert.ok(!Array.isArray(result), 'Expected an inventory, received candidate hashes');
    return result;
}
