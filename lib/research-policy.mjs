// Generated from src/host by npm run build.
import { fileWriter } from "./write-tools.mjs";
import { READONLY_PRESET } from "./delegation.mjs";
const name = "pstack-research-policy";
const inject = ["sandboxPolicy", "tools"];
const READONLY_CODE = "PSTACK_READONLY";
function readonlyDenial(exec) {
  if (exec.agent?.session.header.agentPreset !== READONLY_PRESET) return;
  const reason = exec.arguments?.sandbox_permissions !== void 0 ? "只读研究代理不能申请扩大沙箱权限。" : fileWriter(exec.name) || /^(?:subagent(?:_fork)?|pstack_delegate|pstack_subagent|pstack_implement|pstack_resource|pstack_task_\w+|pstack_pill)$/.test(exec.name) ? "只读研究代理不能写入文件或继续委派。" : "";
  if (reason) return { reason: `[${READONLY_CODE}] ${reason}`, info: { code: READONLY_CODE } };
  return void 0;
}
function apply(ctx) {
  if (!ctx.get("sandboxPolicy")) throw new Error("Read-only research requires the DSH sandbox policy service");
  ctx.on("agent/created", ({ agent }) => {
    if (agent.session.header.agentPreset === READONLY_PRESET) agent.session.append("sandbox/mode", { mode: "read-only" });
  });
  ctx.get("tools")?.guard?.(readonlyDenial);
}
export {
  READONLY_CODE,
  apply,
  inject,
  name,
  readonlyDenial
};
