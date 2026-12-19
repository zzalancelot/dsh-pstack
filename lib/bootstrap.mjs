// Generated from src/host by npm run build.
import { registerExitCommand } from "./exit-mode.mjs";
import { registerPillTool } from "./pill-tool.mjs";
import { normalizeConfig } from "./settings.mjs";
import { registerConfigRoute } from "./settings-route.mjs";
import { registerModeTracking } from "./mode-state.mjs";
import { registerCollaboration } from "./collaboration.mjs";
import { registerSessionRuntime } from "./session-runtime.mjs";
import { registerDelegation } from "./delegation.mjs";
import { registerWorkspaceTasks } from "./workspace-tasks.mjs";
import { Config } from "./schema.mjs";
import { createProvider } from "./provider.mjs";
const name = "skill-pstack";
const inject = ["skills"];
function apply(ctx, config) {
  const settings = normalizeConfig(config);
  const entryAuthorization = registerModeTracking(ctx, settings);
  const runtime = registerSessionRuntime(ctx, settings, entryAuthorization);
  const collaborationOptions = { ...settings, runtime };
  const collaboration = registerCollaboration(ctx, collaborationOptions);
  registerDelegation(ctx, runtime);
  const tasks = registerWorkspaceTasks(ctx, settings, runtime);
  const nativeExit = registerExitCommand(ctx, settings);
  registerPillTool(ctx);
  ctx.skills.registerProvider(() => createProvider(ctx, settings, nativeExit, collaboration, runtime));
  registerConfigRoute(ctx, settings, collaboration, runtime, tasks);
}
export {
  Config,
  apply,
  inject,
  name
};
