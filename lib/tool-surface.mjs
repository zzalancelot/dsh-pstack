import { AsyncLocalStorage } from 'node:async_hooks'

// DSH validates the value before the renderer runs. Drop absent optional
// object fields here, and reject lossy numbers, arrays or unsupported values.
export function jsonTool(definition) {
  const { execute } = definition
  return { ...definition, async execute(...args) {
    const value = await execute.apply(this, args)
    const text = JSON.stringify(value, function (key, item) {
      if ((item === undefined && Array.isArray(this)) || ['bigint','function','symbol'].includes(typeof item) ||
          (typeof item === 'number' && !Number.isFinite(item))) throw new Error(definition.name + ' returned invalid JSON at ' + key)
      return item
    })
    if (text === undefined) throw new Error(definition.name + ' returned no JSON value')
    return JSON.parse(text)
  } }
}

// Each step captures a fresh tool list. Execution guards still apply if
// a session changes state after capture.
export function registerPublicTool(tools, definition, when) {
  definition = jsonTool(definition)
  const visible = agent => !!agent?.session && agent.session.header?.origin !== 'subagent' && when(agent)
  if (typeof tools.include !== 'function') return tools.register(definition, { when: ({ agent }) => visible(agent) })
  return tools.include({
    getAll: agent => visible(agent) ? [definition] : [],
    get: (name, agent) => name === definition.name && visible(agent) ? definition : undefined,
  })
}

// Limit native lookup to the resolving wrapper and its own agent.
const delegation = new AsyncLocalStorage()
export const withDelegate = (agent, callback) => delegation.run(agent, callback)
export const isInternal = agent => !!agent && delegation.getStore() === agent
