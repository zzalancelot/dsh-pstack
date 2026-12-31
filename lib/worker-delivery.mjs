// Generated from src/host by npm run build.
import { latestChecks } from "./check-identity.mjs";
function interrupted(events) {
  const end = events.findLastIndex((e) => e.type === "turn/end");
  const reason = events[end]?.data.reason?.kind;
  if (reason === "max-tokens") return true;
  if (reason !== "completed") return false;
  for (let i = end - 1; i >= 0; i--) {
    const event = events[i];
    if (event.type === "turn/end" || event.type === "user/message" || event.type === "turn/start") break;
    if (event.type !== "assistant/message" || event.surfaceOp?.op === "replace") continue;
    const parts = event.data.message?.content ?? [];
    return parts.some((p) => p.type === "tool-call") || !parts.some((p) => p.type === "text" && p.text?.trim());
  }
  return true;
}
function requestBoundary(event) {
  return event.type === "user/message" && event.surfaceOp?.op !== "replace" && event.data?.source?.kind !== "pstack-audit";
}
function summaryInterrupted(events, rpcId) {
  const start = events.findLastIndex(requestBoundary);
  const source = events[start]?.data.source;
  return source?.kind === "user" && source.rpcId === rpcId && interrupted(events.slice(start));
}
function recoveryChecks(task, fingerprint) {
  if (task.deliveryRecovery || task.report || task.resourceLease || task.resourcePools?.length || task.pendingReport || task.finalAttempt || task.approvalId || task.pauseRequested || task.writeScopes.length || !task.granted || task.baseline?.fingerprint !== fingerprint) return;
  const latest = latestChecks(task.checks);
  if (task.boundCriteria?.some((id) => !latest.has("custom:" + id)) || !latest.size || [...latest.values()].some((c) => !c.passed || c.fingerprint !== fingerprint)) return;
  return { checks: [...latest.values()].map((c) => c.id), missing: task.mandatorySuites?.filter((s) => !latest.has(s)) ?? [] };
}
export {
  interrupted,
  recoveryChecks,
  requestBoundary,
  summaryInterrupted
};
