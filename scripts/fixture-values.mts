import assert from 'node:assert/strict'

/** Fail at the lookup, before a missing fixture can mask the assertion being tested. */
export function required<T>(value: T): NonNullable<T> {
  assert.ok(value !== null && value !== undefined, 'Expected a fixture value')
  return value
}

type Pool = ReturnType<typeof import('../lib/capability-pool.mjs').createCapabilityPool>
export function inventory(result: Awaited<ReturnType<Pool['scan']>>) {
  assert.ok(!Array.isArray(result), 'Expected an inventory, received candidate hashes')
  return result
}
