export interface ToolAgent {
  session: { id: string; header?: { origin?: string; cwd?: string } }
}
interface Definition<Args extends unknown[]> {
  name: string
  execute(...args: Args): unknown
  parameters?: object
  output?: object
  description?: string
  isConcurrencySafe?(): boolean
  host?: string
}
export interface Tools<Args extends unknown[], Agent extends ToolAgent = ToolAgent> {
  register(definition: Definition<Args>, options: { when(input: {agent: Agent}): boolean }): unknown
  include?(selection: {
    getAll(agent: Agent): Definition<Args>[]
    get(name: string, agent: Agent): Definition<Args> | undefined
  }): unknown
}

import { AsyncLocalStorage } from 'node:async_hooks'

// DSH validates the value before the renderer runs. Drop absent optional
// object fields here, and reject lossy numbers, arrays or unsupported values.
export function jsonTool<Args extends unknown[]>(definition: Definition<Args>) {
  const { execute } = definition
  return { ...definition, async execute(...args: Args) {
    const value = await execute.apply(this, args)
    const text = JSON.stringify(value, function (key, item: unknown) {
      if ((item === undefined && Array.isArray(this)) || ['bigint','function','symbol'].includes(typeof item) ||
          (typeof item === 'number' && !Number.isFinite(item))) throw new Error(definition.name + ' returned invalid JSON at ' + key)
      return item
    })
    if (text === undefined) throw new Error(definition.name + ' returned no JSON value')
    const result: unknown = JSON.parse(text)
    return result
  } }
}

// Each step captures a fresh tool list. Execution guards still apply if
// a session changes state after capture.
export function registerPublicTool<Args extends unknown[], Agent extends ToolAgent>(tools: Tools<Args, Agent>, definition: Definition<Args>, when: (agent: Agent) => boolean) {
  definition = jsonTool(definition)
  const visible = (agent: Agent) => !!agent?.session && agent.session.header?.origin !== 'subagent' && when(agent)
  if (typeof tools.include !== 'function') return tools.register(definition, { when: ({ agent }) => visible(agent) })
  return tools.include({
    getAll: agent => visible(agent) ? [definition] : [],
    get: (name, agent) => name === definition.name && visible(agent) ? definition : undefined,
  })
}

// Limit native lookup to the resolving wrapper and its own agent.
const delegation = new AsyncLocalStorage<object>()
export const withDelegate = <T,>(agent: object, callback: () => T) => delegation.run(agent, callback)
export const isInternal = (agent: object) => !!agent && delegation.getStore() === agent
