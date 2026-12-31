// Generated from src/host by npm run build.
import { fileWriter, shellWriter, writers } from "./write-tools.mjs";
function recoveryDecision(state) {
  if (state.stopped || state.exhausted) return "stop";
  if (state.unresolved) return "verify-effects";
  if (state.approval) return "await-approval";
  if (state.waiting) return "wait-reread";
  if (state.defect) return "return-owner";
  if (state.invalid) return "correct-arguments";
  if (state.native) return "native";
  if (state.truncated && state.authorized && !state.continued) return "continue-once";
  return "stop";
}
function writeRefusal(data, call, index, task) {
  const { message, error } = data;
  const { callId, name, arguments: raw } = call.data;
  if (message?.isError !== true || !callId || !name || !writers.has(name) || [message.toolCallId, message.source?.callId, data.callId].some((id) => id !== void 0 && id !== callId)) return;
  if (error?.name === "ToolNotFoundError" && error.code === "UNKNOWN_TOOL") return "lookup";
  if (error?.code === "PSTACK_SCOPE_REQUIRED") return "scope";
  if (error?.code || !task?.scopeRefusals?.length) return;
  try {
    const args = JSON.parse(raw ?? "");
    const path = args.file_path ?? args.path;
    if (typeof path === "string" && task.scopeRefusals.some((r) => r.task === task.id && r.session === task.sessionId && r.seq === (call.seq ?? index) && r.callId === callId && r.name === name && r.path === path)) return "scope";
  } catch {
  }
  return void 0;
}
const observations = /* @__PURE__ */ new Set(["read", "glob", "grep", "pstack_check", "pstack_route", "pstack_worker"]);
const mutates = (name) => fileWriter(name) || shellWriter(name) || name === "delete" || name === "rename";
function unresolvedEffects(events, task) {
  const pending = /* @__PURE__ */ new Map();
  const completed = /* @__PURE__ */ new Set();
  for (const [index, { type, data, surfaceOp }] of events.entries()) {
    if (surfaceOp?.op === "replace") continue;
    if (type === "tool/call") {
      if (observations.has(data.name ?? "")) continue;
      if (!data.callId) return true;
      if (!completed.has(data.callId)) pending.set(data.callId, index);
    }
    if (type !== "tool/result") continue;
    const message = data.message;
    const id = message?.toolCallId ?? message?.source?.callId;
    if (!id || !pending.has(id)) continue;
    const pos = pending.get(id), call = events[pos], name = call.data.name ?? "";
    if (mutates(name) && !writeRefusal(data, call, pos, task) && (message?.isError !== false || message.content?.some((p) => p.isError))) return true;
    pending.delete(id);
    completed.add(id);
  }
  return pending.size !== 0;
}
export {
  recoveryDecision,
  unresolvedEffects,
  writeRefusal
};
