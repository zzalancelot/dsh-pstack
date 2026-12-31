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
const goalDelivered = (status) => status === "answered" || status === "verified";
const unpausedWork = (task) => unfinished(task) && !task.paused;
const occupied = (state) => state?.running === true || (state?.queue?.length ?? 0) > 0 || (state?.pendingInput?.length ?? 0) > 0;
function nextEventSeq(session) {
  const events = session.snapshotEvents();
  return (events.at(-1)?.seq ?? events.length - 1) + 1;
}
function inTaskRange(task, seq) {
  return seq >= (task.eventStart ?? 0) && seq < (task.eventEnd ?? Infinity);
}
function taskEvents(child, task) {
  const events = child?.snapshotEvents?.() ?? [];
  if (task.eventStart == null && task.eventEnd == null) return events;
  return events.filter((event, index) => inTaskRange(task, event.seq ?? index));
}
function isAgent(agent) {
  return !!agent?.session && typeof agent.session.id === "string";
}
export {
  LIVE,
  RUNNING,
  SESSION_ID as SAFE_ID,
  TERMINAL,
  goalDelivered,
  inTaskRange,
  isAgent,
  isTaskStatus,
  nextEventSeq,
  occupied,
  taskEvents,
  unfinished,
  unpausedWork
};
