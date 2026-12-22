// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
import { parseHandoff } from "./analysis-handoff.mjs";
import { LIVE, unfinished } from "./workspace-state.mjs";
function parallelPlan(input) {
  if (!Array.isArray(input)) throw new Error("Expected parallel assignments");
  const options = input.map((row) => {
    if (!isRecord(row)) throw new Error("Invalid parallel assignment");
    const { readOnly = false, afterCheckpoint, holdFile, outputFile = holdFile, stopOnExit, ...spec } = row;
    if (outputFile !== void 0 && (typeof outputFile !== "string" || !outputFile.trim() || readOnly))
      throw new Error("An output file requires a writable assignment");
    if (holdFile !== void 0 && (holdFile !== outputFile || stopOnExit !== void 0))
      throw new Error("Use holdFile only for the current stage file");
    if (stopOnExit !== void 0 && (typeof stopOnExit !== "number" || !Number.isInteger(stopOnExit) || stopOnExit < 1 || stopOnExit > 255))
      throw new Error("Expected nonzero exit code");
    spec.title ??= spec.id;
    spec.criteria ??= [typeof spec.prompt === "string" && spec.prompt.length > 400 ? "Fulfil the complete assignment and verify its deliverable." : spec.prompt];
    if (typeof readOnly !== "boolean" || afterCheckpoint !== void 0 && typeof afterCheckpoint !== "string")
      throw new Error("Invalid parallel options");
    return { readOnly, afterCheckpoint, outputFile, holdFile, stopOnExit, spec };
  });
  const seen = /* @__PURE__ */ new Set();
  const holders = /* @__PURE__ */ new Map();
  return parseHandoff(options.map((o) => o.spec), "parallel").map((row, i) => {
    const { outputFile, holdFile, readOnly, afterCheckpoint, stopOnExit } = options[i];
    const gate = afterCheckpoint ?? (outputFile && holders.get(outputFile));
    if (gate !== void 0 && (!seen.has(gate) || row.dependencies.includes(gate)))
      throw new Error("Checkpoint must refer to an earlier independent task");
    seen.add(row.id);
    if (typeof holdFile === "string") holders.set(holdFile, row.id);
    return { ...row, afterCheckpoint: gate, readOnly, outputFile, hold: !!holdFile, stopOnExit };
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
  const edges = /* @__PURE__ */ new Map();
  const jobs = tasks.map((t) => {
    for (const step of t.activity ?? []) {
      if (!t.sessionId || step.end <= step.start) continue;
      for (const at of [step.start, step.end]) {
        const changes = edges.get(at) ?? [];
        changes.push([t.sessionId, at === step.start ? 1 : -1]);
        edges.set(at, changes);
      }
    }
    const events = t.timeline?.filter((v, i, all) => {
      const prior = all[i - 1];
      return !prior || v.status !== prior.status || v.paused !== prior.paused || String(v.held) !== String(prior.held) || String(v.blockers) !== String(prior.blockers);
    }).map((v) => [v.at, v.status, v.held, v.blockers]);
    return {
      id: t.id,
      job: t.parallelId,
      status: t.status,
      paused: t.paused,
      events,
      firstWork: t.activity?.[0]?.start,
      lastWork: t.activity?.at(-1)?.end,
      checks: t.checks?.map((c) => [c.suite, c.passed, c.exitCode])
    };
  });
  const active = /* @__PURE__ */ new Map();
  let last = 0, overlapMs = 0, peak = 0;
  for (const [at, changes] of [...edges].sort(([a], [b]) => a - b)) {
    if (active.size > 1) overlapMs += at - last;
    for (const [session, delta] of changes) {
      const count = (active.get(session) ?? 0) + delta;
      if (count) active.set(session, count);
      else active.delete(session);
    }
    peak = Math.max(peak, active.size);
    last = at;
  }
  return { jobs, peak, overlapMs, slots: slotEvidence(tasks) };
}
function slotEvidence(tasks) {
  const changes = /* @__PURE__ */ new Map();
  for (const t of tasks) {
    let occupied = false;
    for (const e of t.timeline ?? []) {
      if (occupied === LIVE.has(e.status)) continue;
      occupied = !occupied;
      const edge = changes.get(e.at) ?? /* @__PURE__ */ new Map();
      edge.set(t.id, occupied);
      changes.set(e.at, edge);
    }
  }
  const active = /* @__PURE__ */ new Set();
  const entries = [...changes].sort(([a], [b]) => a - b);
  const start = entries[0]?.[0];
  let peak = 0, overlapMs = 0, end = start ?? 0;
  const transitions = entries.map(([at, edge]) => {
    if (active.size > 1) overlapMs += at - end;
    for (const [id, enter] of edge) {
      if (enter) active.add(id);
      else active.delete(id);
    }
    peak = Math.max(peak, active.size);
    end = at;
    return [at, [...active]];
  });
  if (active.size) {
    const now = Math.max(Date.now(), end);
    if (active.size > 1) overlapMs += now - end;
    end = now;
  }
  return { transitions, peak, overlapMs, wallMs: start === void 0 ? 0 : end - start, ongoing: !!active.size };
}
export {
  activityRecorder,
  captureTransition,
  parallelEvidence,
  parallelPlan,
  stageKey
};
