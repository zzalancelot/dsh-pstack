// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
import { MAX_OUTPUT_LENGTH, ProjectActionError } from "./action-schema.mjs";
function clipOutput(value) {
  const text = typeof value === "string" ? value : "";
  if (text.length <= MAX_OUTPUT_LENGTH) return { text, truncated: false };
  const half = Math.floor(MAX_OUTPUT_LENGTH / 2);
  return {
    text: `${text.slice(0, half)}
…（输出已截断）…
${text.slice(-half)}`,
    truncated: true
  };
}
function outputText(value) {
  if (typeof value === "string") return value;
  return isRecord(value) && typeof value.text === "string" ? value.text : "";
}
async function executeShell(ctx, session, { command, workdir, timeoutMs }) {
  const shell = ctx.get("shell");
  if (typeof shell?.resolve !== "function" || typeof shell?.execute !== "function") {
    throw new ProjectActionError("当前 DSH 没有可用的 shell 执行器。", 503, "SHELL_UNAVAILABLE");
  }
  let sandboxPolicy;
  const policyService = ctx.get("sandboxPolicy");
  if (typeof policyService?.resolve === "function") sandboxPolicy = policyService.resolve({ session });
  const request = { command, workdir, timeoutMs };
  if (sandboxPolicy !== void 0) request.sandboxPolicy = sandboxPolicy;
  const spec = shell.resolve(request);
  const execution = await shell.execute(spec);
  return execution.result();
}
function publicAction(action) {
  const value = {
    id: action.id,
    label: action.label,
    scope: action.scope ?? "workspace",
    ...action.description === "" ? {} : { description: action.description },
    confirm: action.confirm,
    kind: action.kind
  };
  if (action.kind === "prompt") return { ...value, prompt: action.prompt };
  else if (action.kind === "command") {
    return { ...value, command: action.command, timeoutMs: action.timeoutMs };
  } else if (action.kind === "skill") {
    return { ...value, skill: action.skill };
  }
  return value;
}
export {
  clipOutput,
  executeShell,
  outputText,
  publicAction
};
