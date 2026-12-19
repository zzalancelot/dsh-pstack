// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
function isNativeModule(value) {
  return isRecord(value) && typeof value.apply === "function";
}
import { hostModule } from "./host-module.mjs";
import { DELEGATE_TOOL } from "./delegation.mjs";
import { isInternal } from "./tool-surface.mjs";
const entry = hostModule("@deepseek-ai/dsh-tool-subagent");
if (!entry) throw new Error("pstack requires the DSH native subagent plugin");
const native = await import(entry);
if (!isNativeModule(native)) throw new Error("Invalid DSH native subagent plugin");
const install = native.apply;
const { Config, inject } = native;
const name = "pstack-native-delegate";
function apply(ctx, config) {
  const tools = ctx.tools;
  const scoped = Object.create(ctx, { tools: { value: {
    register(definition) {
      if (definition.name !== DELEGATE_TOOL) throw new Error("Unexpected pstack delegation tool");
      return tools.include({
        getAll: (agent) => isInternal(agent) ? [definition] : [],
        get: (key, agent) => key === DELEGATE_TOOL && isInternal(agent) ? definition : void 0
      });
    }
  } } });
  return install.call(native, scoped, config);
}
export {
  Config,
  apply,
  inject,
  name
};
