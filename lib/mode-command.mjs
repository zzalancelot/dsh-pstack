// Generated from src/host by npm run build.
import { randomUUID } from "node:crypto";
const taskExit = "The per-task pstack workflow has ended. Handle subsequent requests normally in this agent unless the user explicitly enters /pstack again. Preserve pending work, facts and user constraints. This automatic task-scope exit does not compact history.";
const workerEntry = "Standard /pstack";
const moduleEntry = "Enter /pstack for shared module ";
function automaticInstruction(message) {
  const text = message.content?.find((part) => part.type === "text")?.text;
  return text === taskExit || text === workerEntry || !!text?.startsWith(moduleEntry);
}
function waitForIdle(agent, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve().then(() => agent.whenIdle()).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
function latestMode(session, modeName = "pstack", aliases = []) {
  const source = session.deriveMessages().findLast((message) => message.source?.kind === "skill-invocation" && [modeName, `${modeName}-off`, ...aliases].includes(message.source.name))?.source;
  return source === void 0 ? void 0 : source.name === `${modeName}-off` ? source.name : modeName;
}
function modeIsActive(session, settings = {}) {
  const mode = latestMode(session, "pstack", settings.aliases);
  return mode === "pstack" || mode === void 0 && settings.collaboration === "always";
}
function appendModeInstruction(session, name, text) {
  session.append("user/message", {
    id: randomUUID(),
    role: "user",
    source: { kind: "skill-invocation", name, form: "instructions" },
    content: [{ type: "text", text }]
  }, { surfaceOp: "append" });
}
function registerModeCommand(ctx, { execute, usage, ...definition }) {
  const commands = ctx.get("commands");
  if (typeof commands?.register !== "function") return false;
  const active = /* @__PURE__ */ new Map();
  const shutdown = new AbortController();
  const dispose = commands.register({
    ...definition,
    handler(invocation) {
      if (invocation.rawInput.trim() !== "") return Promise.resolve({ kind: "error", text: usage });
      const pending = active.get(invocation.agent);
      if (pending !== void 0) return pending;
      const signal = AbortSignal.any([invocation.signal, shutdown.signal]);
      const operation = execute(invocation, signal);
      active.set(invocation.agent, operation);
      const retire = () => {
        active.delete(invocation.agent);
      };
      void operation.then(retire, retire);
      return operation;
    }
  });
  ctx.effect(() => async () => {
    dispose();
    shutdown.abort(new Error("pstack plugin unloaded"));
    await Promise.allSettled(active.values());
  });
  return true;
}
export {
  appendModeInstruction,
  automaticInstruction,
  latestMode,
  modeIsActive,
  moduleEntry,
  registerModeCommand,
  taskExit,
  waitForIdle,
  workerEntry
};
