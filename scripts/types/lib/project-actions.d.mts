// Tests call the public JS entry point, including checks for absent fields.
import type { Action } from '../../../src/host/action-contracts.mjs'
import type * as API from '../../../src/host/project-actions.mjs'

export { appendProjectAction, buildReplacement, discoverProjectSkills, globalActionsPath,
  ProjectActionError, upsertGlobalAction, upsertProjectAction } from '../../../src/host/project-actions.mjs'

type Keys<T> = T extends unknown ? keyof T : never
type Fields<T, K extends PropertyKey = Keys<T>> = T extends unknown
  ? T & Partial<Record<Exclude<K, keyof T>, undefined>> : never
type View = Fields<Action>
type Document<T> = Omit<T, 'actions'> & { actions: View[] }
type Read<F extends (...args: never[]) => unknown> = Document<Awaited<ReturnType<F>>>

export function parseProjectActions(text: string, cwd: string): Read<typeof API.parseProjectActions>
export function readProjectActions(cwd: string): Promise<Read<typeof API.readProjectActions>>
export function readGlobalActions(): Promise<Read<typeof API.readGlobalActions>>
export function listProjectActions(ctx: object, sessionId: string): Promise<Read<typeof API.listProjectActions>>
export function runProjectAction(ctx: object, sessionId: string, id: string, options?: Parameters<typeof API.runProjectAction>[3]):
  Promise<Omit<Awaited<ReturnType<typeof API.runProjectAction>>, 'action'> & {action: View}>
