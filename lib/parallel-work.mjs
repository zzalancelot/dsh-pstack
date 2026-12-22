// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
import { parseHandoff } from "./analysis-handoff.mjs";
import { unfinished } from "./workspace-state.mjs";
function parallelPlan(input) {
  if (!Array.isArray(input)) throw new Error("Expected parallel assignments");
  const options = input.map((row) => {
    if (!isRecord(row)) throw new Error("Invalid parallel assignment");
    const { readOnly = false, afterCheckpoint, ...spec } = row;
    if (typeof readOnly !== "boolean" || afterCheckpoint !== void 0 && typeof afterCheckpoint !== "string")
      throw new Error("Invalid parallel options");
    return { readOnly, afterCheckpoint, spec };
  });
  const seen = /* @__PURE__ */ new Set();
  return parseHandoff(options.map((o) => o.spec), "parallel").map((row, i) => {
    const gate = options[i]?.afterCheckpoint;
    if (gate !== void 0 && (!seen.has(gate) || row.dependencies.includes(gate)))
      throw new Error("Checkpoint must refer to an earlier independent task");
    seen.add(row.id);
    return { ...row, afterCheckpoint: gate, readOnly: options[i]?.readOnly };
  });
}
function captureTransition(task) {
  if (!task.parallelId) return;
  const timeline = task.timeline ??= [];
  const state = {
    status: task.status,
    session: task.sessionId,
    paused: !!task.paused,
    held: task.granted && unfinished(task) ? [...task.writeScopes] : [],
    blockers: unfinished(task) ? [...task.blockers ?? []] : [],
    checkpoint: task.checkpoint?.at,
    checks: task.checks?.map((c) => c.id) ?? [],
    lease: task.resourceLease?.leaseId
  };
  const prev = timeline.at(-1);
  if (!prev || JSON.stringify(prev) !== JSON.stringify({ at: prev.at, ...state }))
    timeline.push(JSON.parse(JSON.stringify({ at: Date.now(), ...state })));
}
function activityRecorder() {
  const calls = /* @__PURE__ */ new WeakMap();
  const starts = /* @__PURE__ */ new WeakMap();
  return (task, event) => {
    if (!task.parallelId || !unfinished(task)) return;
    if (event.type === "step/start") starts.set(task, Date.now());
    if (event.type === "turn/end") {
      starts.delete(task);
      calls.delete(task);
    }
    if (event.type === "tool/call" && event.data.name && event.data.callId) {
      const names = calls.get(task) ?? /* @__PURE__ */ new Map();
      names.set(event.data.callId, event.data.name);
      calls.set(task, names);
    }
    if (event.type !== "tool/result") return;
    const start = starts.get(task);
    const id = event.data.message?.toolCallId ?? event.data.message?.source?.callId ?? event.data.callId ?? "";
    const tool = calls.get(task)?.get(id);
    calls.get(task)?.delete(id);
    if (start === void 0 || event.data.message?.isError || !tool || !["read", "edit", "write", "glob", "grep", "pstack_check"].includes(tool)) return;
    const activity = task.activity ??= [];
    activity.push({ start, end: Date.now(), tool, callId: id });
  };
}
function stageKey(tasks) {
  const remaining = tasks.filter(unfinished);
  if (!remaining.some((t) => t.paused && t.checkpoint) || !remaining.every((t) => t.status === "parked" && (t.paused || t.blockers?.length))) return;
  return "stage/" + tasks.map((t) => [t.id, t.status, t.timeline?.length ?? 0].join("-")).join(",");
}
function parallelEvidence(tasks) {
  return tasks.map((t) => ({
    id: t.id,
    job: t.parallelId,
    status: t.status,
    checkpoint: t.checkpoint,
    events: t.timeline,
    activity: t.activity?.map(({ start, end, tool }) => [start, end, tool]),
    checks: t.checks?.map((c) => [c.id, c.suite, c.passed])
  }));
}
export {
  activityRecorder,
  captureTransition,
  parallelEvidence,
  parallelPlan,
  stageKey
};
