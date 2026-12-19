import type { CollaborationContext } from './collaboration.mjs'
import type { DelegationContext } from './delegation.mjs'
import type { WorkspaceContext } from './workspace-services.mjs'
import type { PillContext } from './pill-tool.mjs'
/**
 * dsh-pstack: bundled skill provider.
 *
 * Registers every skill listed in `assets/registry.json`, which
 * `scripts/build-registry.mjs` generates from the bundled SKILL.md frontmatter.
 * The mode skill is registered under the configured command name, and its body
 * carries the active settings so the model reads them instead of guessing.
 *
 * @module dsh-pstack
 */

import { registerExitCommand } from './exit-mode.mjs'
import { registerPillTool } from './pill-tool.mjs'
import { normalizeConfig } from './settings.mjs'
import { registerConfigRoute } from './settings-route.mjs'
import { registerModeTracking } from './mode-state.mjs'
import { registerCollaboration } from './collaboration.mjs'
import { registerSessionRuntime } from './session-runtime.mjs'
import { registerDelegation } from './delegation.mjs'
import { registerWorkspaceTasks } from './workspace-tasks.mjs'
export { Config } from './schema.mjs'
import { createProvider } from './provider.mjs'

import type { SettingsContext } from './settings-services.mjs'

import type { SessionContext } from './session-services.mjs'

type PluginContext = import('./runtime-services.mjs').RuntimeContext & CollaborationContext & DelegationContext & WorkspaceContext & PillContext & SessionContext & SettingsContext & {
  get(key: string): unknown
  skills: { registerProvider(factory: () => ReturnType<typeof createProvider>): void }
}

/** Cordis plugin name. */
export const name = 'skill-pstack'

/** Service required by the bundled provider. */
export const inject = ['skills']

/**
 * Register the bundled provider on `ctx.skills`.
 * @param ctx - Cordis context carrying the skill registry.
 * @param config - the settings declared by {@link Config}.
 */
export function apply(ctx: PluginContext, config: unknown) {
  const settings = normalizeConfig(config)
  const entryAuthorization = registerModeTracking(ctx, settings)
  const runtime = registerSessionRuntime(ctx, settings, entryAuthorization)
  const collaborationOptions = { ...settings, runtime }
  const collaboration = registerCollaboration(ctx, collaborationOptions)
  registerDelegation(ctx, runtime)
  const tasks = registerWorkspaceTasks(ctx, settings, runtime)
  const nativeExit = registerExitCommand(ctx, settings)
  registerPillTool(ctx)
  ctx.skills.registerProvider(() => createProvider(ctx, settings, nativeExit, collaboration, runtime))
  registerConfigRoute(ctx, settings, collaboration, runtime, tasks)
}
