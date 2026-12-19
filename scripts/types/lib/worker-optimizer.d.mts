import type * as API from '../../../lib/worker-optimizer.mjs'
import type { Fixture } from '../../fixtures.mjs'
export { purgeRequested } from '../../../lib/worker-optimizer.mjs'
type Optimizer = ReturnType<typeof API.createWorkerOptimizer>
export function createWorkerOptimizer(ctx: object, signal: AbortSignal, home?: string, coordinator?: (session: Fixture) => boolean): Omit<Optimizer, 'prepare'> & {
  prepare(agent: object, selected?: {omit: string[]}, allowPurge?: boolean, current?: () => {task: Fixture; readOnly?: boolean}, job?: {taskId: string; mode: string}): void
}
