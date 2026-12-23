// Generated from src/host by npm run build.
import { isNativeRoute, nativeKey, routeDisabled } from "../shared/models.mjs";
import { occupied, taskEvents } from "./workspace-state.mjs";
import { stageUsage } from "./stage-limits.mjs";
function memberRoutes({ ctx, settings }) {
  try {
    const routes = ctx.get("subagentModelSelection")?.allowedRoutes?.();
    if (Array.isArray(routes) && routes.every(isNativeRoute))
      return routes.filter((r) => !routeDisabled(settings, nativeKey(r)));
  } catch {
  }
  return [];
}
async function switchMember(options, task, key) {
  const { ctx, settings, assignment, controller, stateOf } = options;
  const id = task.sessionId;
  const allowed = () => memberRoutes(options).find((r) => nativeKey(r) === key);
  const route = allowed();
  if (!route || !id) throw new Error("Model not authorized or session unavailable");
  const { agent } = await controller().resolveAgent(id);
  const model = agent?.model;
  if (!agent || !model?.select || !model.current) throw new Error("宿主不支持原会话切换，可选择新会话交接");
  const info = await ctx.get("llm")?.resolveModelInfo(route.provider, route.model);
  if (!info || "supportsTools" in info && info.supportsTools === false || info.inputModalities && !info.inputModalities.includes("text")) throw new Error("Incompatible worker model");
  const state = await stateOf(id);
  if (!state || occupied(state) || !task.paused || task.sessionId !== id || agent.session.id !== id || assignment(agent.session)?.taskId !== task.id || !allowed()) throw new Error("Session busy or authorization changed");
  const cap = settings.stageLimits?.modelCalls;
  if (cap && stageUsage(taskEvents(agent.session, task)).models >= cap) throw new Error("Model budget exhausted");
  const previous = model.current();
  if (!previous) throw new Error("无法确认当前模型，可选择新会话交接");
  try {
    model.select({ provider: route.provider, model: route.model });
    const actual = model.current();
    if (!actual || nativeKey(actual) !== key) throw new Error("宿主未应用模型切换");
    task.model = nativeKey(actual);
  } catch (error) {
    model.select(previous);
    throw error;
  }
}
export {
  memberRoutes,
  switchMember
};
