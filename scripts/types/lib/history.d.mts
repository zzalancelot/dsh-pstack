export { historyPlan, registerHistory } from '../../../lib/history.mjs'
import type * as API from '../../../src/host/history.mjs'
export function recallHistory(session: object, query: Parameters<typeof API.recallHistory>[1]): ReturnType<typeof API.recallHistory>
