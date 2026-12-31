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
function scopeRejected(data) {
  return data.message?.isError === true && data.error?.code === "PSTACK_SCOPE_REQUIRED";
}
const observations = /* @__PURE__ */ new Set(["read", "glob", "grep", "pstack_check", "pstack_route", "pstack_worker"]);
const mutates = (name) => fileWriter(name) || shellWriter(name) || name === "delete" || name === "rename";
function unresolvedEffects(events) {
  const pending = /* @__PURE__ */ new Map();
  const completed = /* @__PURE__ */ new Set();
  for (const { type, data, surfaceOp } of events) {
    if (surfaceOp?.op === "replace") continue;
    if (type === "tool/call") {
      if (observations.has(data.name ?? "")) continue;
      if (!data.callId) return true;
      if (!completed.has(data.callId)) pending.set(data.callId, data.name ?? "");
    }
    if (type !== "tool/result") continue;
    const message = data.message;
    const id = message?.toolCallId ?? message?.source?.callId;
    if (!id || !pending.has(id)) continue;
    const name = pending.get(id);
    if (mutates(name) && !(writers.has(name) && scopeRejected(data)) && (message?.isError !== false || message.content?.some((p) => p.isError))) return true;
    pending.delete(id);
    completed.add(id);
  }
  return pending.size !== 0;
}
export {
  recoveryDecision,
  scopeRejected,
  unresolvedEffects
};
