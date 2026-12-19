import { isRecord } from '../shared/contracts.mjs'
interface Definition { name: string }
interface NativeContext {
  tools: { include(source: {
    getAll(agent: object): Definition[]
    get(key: string, agent: object): Definition | undefined
  }): unknown }
}
interface NativeModule {
  Config?: unknown
  inject?: unknown
  apply(ctx: NativeContext, config: unknown): unknown
}
function isNativeModule(value: unknown): value is NativeModule {
  return isRecord(value) && typeof value.apply === 'function'
}

import { hostModule } from './host-module.mjs'
import { DELEGATE_TOOL } from './delegation.mjs'
import { isInternal } from './tool-surface.mjs'

const entry = hostModule('@deepseek-ai/dsh-tool-subagent')
if (!entry) throw new Error('pstack requires the DSH native subagent plugin')
const native: unknown = await import(entry)
if (!isNativeModule(native)) throw new Error('Invalid DSH native subagent plugin')
const install = native.apply
export const { Config, inject } = native
export const name = 'pstack-native-delegate'

export function apply(ctx: NativeContext, config: unknown) {
  const tools = ctx.tools
  // Adapt this instance's registration only. The host still owns the
  // definition, lifecycle, approvals and model-selection checks.
  const scoped = Object.create(ctx, { tools: { value: {
    register(definition: Definition) {
      if (definition.name !== DELEGATE_TOOL) throw new Error('Unexpected pstack delegation tool')
      return tools.include({
        getAll: agent => isInternal(agent) ? [definition] : [],
        get: (key, agent) => key === DELEGATE_TOOL && isInternal(agent) ? definition : undefined,
      })
    },
  } } })
  return install.call(native, scoped, config)
}
