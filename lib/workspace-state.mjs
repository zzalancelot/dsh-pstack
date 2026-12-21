// Generated from src/host by npm run build.
import { SESSION_ID } from "../shared/contracts.mjs";
const RUNNING = /* @__PURE__ */ new Set(["running", "waiting"]);
const LIVE = /* @__PURE__ */ new Set(["starting", ...RUNNING, "cancelling"]);
const TERMINAL = /* @__PURE__ */ new Set(["completed", "failed", "cancelled"]);
const taskStatuses = /* @__PURE__ */ new Set(["queued", "parked", ...LIVE, ...TERMINAL]);
function isTaskStatus(value) {
  return typeof value === "string" && taskStatuses.has(value);
}
const unfinished = (task) => !TERMINAL.has(task.status);
const unpausedWork = (task) => unfinished(task) && !task.paused;
const occupied = (state) => state?.running === true || (state?.queue?.length ?? 0) > 0 || (state?.pendingInput?.length ?? 0) > 0;
function followUpSource(tree, goal) {
  if (!goal?.notifyParent || goal.approvals.some((a) => a.status === "pending")) return false;
  if (goal.status === "verified") return true;
  return goal.status === "failed" && tree.data.tasks.some((t) => t.id === goal.primaryTaskId && t.goalId === goal.id && t.role === "worker" && t.status === "failed" && !!t.reportError && !t.stopReason);
}
function taskEvents(child, task) {
  const events = child?.snapshotEvents?.() ?? [];
  if (task.eventStart == null && task.eventEnd == null) return events;
  return events.filter((event, index) => {
    const seq = event.seq ?? index;
    return seq >= (task.eventStart ?? 0) && seq < (task.eventEnd ?? Infinity);
  });
}
function isAgent(agent) {
  return !!agent?.session && typeof agent.session.id === "string";
}
export {
  LIVE,
  RUNNING,
  SESSION_ID as SAFE_ID,
  TERMINAL,
  followUpSource,
  isAgent,
  isTaskStatus,
  occupied,
  taskEvents,
  unfinished,
  unpausedWork
};
