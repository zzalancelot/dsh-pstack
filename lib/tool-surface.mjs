// Generated from src/host by npm run build.
import { AsyncLocalStorage } from "node:async_hooks";
function jsonTool(definition) {
  const { execute } = definition;
  return { ...definition, async execute(...args) {
    const value = await execute.apply(this, args);
    const text = JSON.stringify(value, function(key, item) {
      if (item === void 0 && Array.isArray(this) || ["bigint", "function", "symbol"].includes(typeof item) || typeof item === "number" && !Number.isFinite(item)) throw new Error(definition.name + " returned invalid JSON at " + key);
      return item;
    });
    if (text === void 0) throw new Error(definition.name + " returned no JSON value");
    const result = JSON.parse(text);
    return result;
  } };
}
function registerPublicTool(tools, definition, when) {
  definition = jsonTool(definition);
  const visible = (agent) => !!agent?.session && agent.session.header?.origin !== "subagent" && when(agent);
  if (typeof tools.include !== "function") return tools.register(definition, { when: ({ agent }) => visible(agent) });
  return tools.include({
    getAll: (agent) => visible(agent) ? [definition] : [],
    get: (name, agent) => name === definition.name && visible(agent) ? definition : void 0
  });
}
const delegation = new AsyncLocalStorage();
const withDelegate = (agent, callback) => delegation.run(agent, callback);
const isInternal = (agent) => !!agent && delegation.getStore() === agent;
export {
  isInternal,
  jsonTool,
  registerPublicTool,
  withDelegate
};
