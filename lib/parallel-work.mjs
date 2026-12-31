// Generated from src/host by npm run build.
import { relative, resolve } from "node:path";
import { checkpointQueue, waitReason } from "./workspace-dependencies.mjs";
import { progress } from "./workspace-progress.mjs";
import { isRecord } from "../shared/contracts.mjs";
import { parseHandoff } from "./analysis-handoff.mjs";
import { LIVE, unfinished } from "./workspace-state.mjs";
function parallelPlan(input) {
  if (!Array.isArray(input)) throw new Error("Expected parallel assignments");
  const options = input.map((row) => {
    if (!isRecord(row)) throw new Error("Invalid parallel assignment");
    const { reuseDelivery, continuesTaskId, reassignable, upstream, priority = 0, memberId, requiredMode, readOnly = false, holdSlot = false, reuseTaskId, afterCheckpoint, holdFile, outputFile = holdFile, stopOnExit, ...spec } = row;
    if (reuseDelivery !== void 0 && typeof reuseDelivery !== "boolean") throw Error("Expected a delivery reuse flag");
    if (continuesTaskId !== void 0 && (typeof continuesTaskId !== "string" || !/^task-[1-9]\d*$/.test(continuesTaskId)))
      throw Error("Expected a previous task ID");
    if (reassignable !== void 0 && typeof reassignable !== "boolean") throw new Error("Invalid pool option");
    if (reassignable && (reuseTaskId || holdSlot || holdFile)) throw new Error("Explicit reuse and checkpoints require a bound worker");
    if (typeof priority !== "number" || !Number.isInteger(priority) || Math.abs(priority) > 10) throw new Error("Invalid priority");
    if (upstream !== void 0 && (!Array.isArray(upstream) || !upstream.every((id) => typeof id === "string"))) throw new Error("Invalid upstream");
    if (memberId !== void 0 && (typeof memberId !== "string" || !memberId.trim())) throw new Error("Invalid member");
    if (requiredMode !== void 0 && requiredMode !== "lite" && requiredMode !== "standard") throw new Error("Invalid required mode");
    if (outputFile !== void 0 && (typeof outputFile !== "string" || !outputFile.trim() || readOnly))
      throw new Error("An output file requires a writable assignment");
    if (holdFile !== void 0 && (holdFile !== outputFile || stopOnExit !== void 0))
      throw new Error("Use holdFile only for the current stage file");
    if (stopOnExit !== void 0 && (typeof stopOnExit !== "number" || !Number.isInteger(stopOnExit) || stopOnExit < 1 || stopOnExit > 255))
      throw new Error("Expected nonzero exit code");
    if (reuseTaskId !== void 0 && (typeof reuseTaskId !== "string" || !reuseTaskId.trim()))
      throw new Error("Expected a prior worker task ID");
    if (typeof holdSlot !== "boolean" || holdSlot && stopOnExit !== void 0)
      throw new Error("Slot checkpoints require an unfinished assignment");
    spec.title ??= spec.id;
    spec.criteria ??= [typeof spec.prompt === "string" && spec.prompt.length > 400 ? "Fulfil the complete assignment and verify its deliverable." : spec.prompt];
    if (typeof readOnly !== "boolean" || afterCheckpoint !== void 0 && typeof afterCheckpoint !== "string")
      throw new Error("Invalid parallel options");
    return { reuseDelivery, continuesTaskId, reassignable, upstream, priority, memberId, requiredMode: requiredMode === "standard" ? "standard" : "lite", readOnly, holdSlot, reuseTaskId, afterCheckpoint, outputFile, holdFile, stopOnExit, spec };
  });
  const seen = /* @__PURE__ */ new Set();
  const checkpoint = checkpointQueue();
  return parseHandoff(options.map((o) => o.spec), "parallel").map((row, i) => {
    const { outputFile, holdFile, readOnly, afterCheckpoint, stopOnExit } = options[i];
    if (afterCheckpoint && !seen.has(afterCheckpoint)) throw new Error("Checkpoint must refer to an earlier independent task");
    const gate = checkpoint(row.id, outputFile, !!holdFile, afterCheckpoint);
    if (gate !== void 0 && (!seen.has(gate) || row.dependencies.includes(gate)))
      throw new Error("Checkpoint must refer to an earlier independent task");
    seen.add(row.id);
    return { ...row, reuseDelivery: options[i].reuseDelivery, continuesTaskId: options[i].continuesTaskId, reassignable: options[i].reassignable, upstream: options[i].upstream, priority: options[i].priority, memberId: options[i].memberId, requiredMode: options[i].requiredMode, afterCheckpoint: gate, readOnly, outputFile, hold: !!holdFile, reuseTaskId: options[i].reuseTaskId, holdSlot: options[i].holdSlot, stopOnExit };
  });
}
function captureTransition(task) {
  if (!task.parallelId) return;
  const timeline = task.timeline ??= [];
  const state = {
    status: task.status,
    session: task.sessionId,
    paused: !!task.paused,
    slot: holdsSlot(task) || void 0,
    held: task.granted && unfinished(task) ? [...task.writeScopes] : [],
    dependencies: [...task.plannedDependencies ?? task.dependencies ?? [], ...task.afterCheckpoint ? [task.afterCheckpoint] : []],
    blockers: unfinished(task) ? [...task.blockers ?? []] : [],
    checkpoint: task.checkpoint?.at,
    checks: task.checks?.map((c) => c.id) ?? [],
    lease: task.resourceLease?.leaseId
  };
  const prev = timeline.at(-1);
  if (!prev || JSON.stringify(prev) !== JSON.stringify({ seq: prev.seq, at: prev.at, ...state }))
    timeline.push(JSON.parse(JSON.stringify({ seq: timeline.length + 1, at: Date.now(), ...state })));
}
function writeTarget(event, cwd) {
  if (!cwd || !["edit", "write"].includes(event.data.name ?? "")) return;
  try {
    const args = JSON.parse(event.data.arguments ?? "");
    if (!isRecord(args) || typeof args.file_path !== "string") return;
    const file = relative(cwd, resolve(cwd, args.file_path));
    if (file && !file.startsWith("..")) return file;
    return void 0;
  } catch {
    return;
  }
}
function writeHistory(tasks) {
  return tasks.flatMap((t) => (t.activity ?? []).flatMap((a) => a.file ? [{ file: a.file, at: a.end, task: t.id, job: t.parallelId, goal: t.goalId }] : [])).sort((a, b) => a.at - b.at);
}
function activityRecorder() {
  const calls = /* @__PURE__ */ new WeakMap();
  const starts = /* @__PURE__ */ new WeakMap();
  return (task, event, cwd) => {
    if (!task.parallelId || !unfinished(task)) return;
    if (event.type === "step/start") starts.set(task, Date.now());
    if (event.type === "turn/end") {
      starts.delete(task);
      calls.delete(task);
    }
    if (event.type === "tool/call" && event.data.name && event.data.callId) {
      const names = calls.get(task) ?? /* @__PURE__ */ new Map();
      names.set(event.data.callId, { name: event.data.name, file: writeTarget(event, cwd) });
      calls.set(task, names);
    }
    if (event.type !== "tool/result") return;
    const start = starts.get(task);
    const id = event.data.message?.toolCallId ?? event.data.message?.source?.callId ?? event.data.callId ?? "";
    const call = calls.get(task)?.get(id);
    const tool = call?.name;
    calls.get(task)?.delete(id);
    if (start === void 0 || event.data.message?.isError || !tool || !["read", "edit", "write", "glob", "grep", "pstack_check"].includes(tool)) return;
    const activity = task.activity ??= [];
    activity.push({ start, end: Date.now(), tool, callId: id, ...call?.file && task.writeScopes.includes(call.file) ? { file: call.file } : {} });
  };
}
function holdsSlot(t) {
  return !!(t.holdSlot && t.paused && t.checkpoint && unfinished(t));
}
function stageKey(tasks, capacity = Infinity) {
  const full = tasks.filter(holdsSlot).length >= capacity;
  const remaining = tasks.filter(unfinished);
  if (!remaining.some((t) => t.paused && t.checkpoint) || !remaining.every((t) => full && t.status === "queued" || t.status === "parked" && (t.paused || t.blockers?.length))) return;
  return "stage/" + tasks.map((t) => [t.id, t.status, t.timeline?.length ?? 0].join("-")).join(",");
}
function parallelEvidence(tasks) {
  const edges = /* @__PURE__ */ new Map();
  const sessions = new Map(tasks.map((t) => [t.id, t.sessionId]));
  const jobs = tasks.map((t) => {
    for (const step of t.activity ?? []) {
      if (!t.sessionId || step.end <= step.start) continue;
      for (const at of [step.start, step.end]) {
        const changes = edges.get(at) ?? [];
        changes.push([t.sessionId, at === step.start ? 1 : -1, t.id]);
        edges.set(at, changes);
      }
    }
    const events = t.timeline?.filter((v, i, all) => {
      const prior = all[i - 1];
      return !prior || v.status !== prior.status || v.paused !== prior.paused || String(v.held) !== String(prior.held) || String(v.blockers) !== String(prior.blockers);
    }).map((v) => [v.at, v.status, v.held, v.blockers, ...v.slot ? [true] : []]);
    return {
      id: t.id,
      job: t.parallelId,
      goal: t.goalId,
      revision: t.revision,
      seq: t.timeline?.at(-1)?.seq,
      wait: waitReason(t),
      previousStage: t.previousStageId,
      outputVersion: t.outputVersion,
      retryOf: t.retryOf,
      cancellation: t.cancellationSnapshot,
      status: t.status,
      paused: t.paused,
      events,
      firstWork: t.activity?.[0]?.start,
      lastWork: t.activity?.at(-1)?.end,
      checks: t.checks?.map((c) => [c.suite, c.passed, c.exitCode])
    };
  });
  const active = /* @__PURE__ */ new Map();
  const working = /* @__PURE__ */ new Map();
  const pairs = /* @__PURE__ */ new Map();
  let last = 0, overlapMs = 0, peak = 0;
  for (const [at, changes] of [...edges].sort(([a], [b]) => a - b)) {
    if (active.size > 1) {
      overlapMs += at - last;
      const ids = [...working.keys()].sort();
      for (const [index, a] of ids.entries()) for (const b of ids.slice(index + 1)) {
        if (sessions.get(a) === sessions.get(b)) continue;
        const key = a + "/" + b;
        const pair = pairs.get(key) ?? { tasks: [a, b], overlapMs: 0 };
        pair.overlapMs += at - last;
        pairs.set(key, pair);
      }
    }
    for (const [session, delta, id] of changes) {
      const calls = (working.get(id) ?? 0) + delta;
      if (calls) working.set(id, calls);
      else working.delete(id);
      const count = (active.get(session) ?? 0) + delta;
      if (count) active.set(session, count);
      else active.delete(session);
    }
    peak = Math.max(peak, active.size);
    last = at;
  }
  return { jobs, pairs: [...pairs.values()], monitor: progress(tasks), activityKnown: edges.size > 0, peak, overlapMs, slots: slotEvidence(tasks) };
}
function slotEvidence(tasks) {
  const changes = /* @__PURE__ */ new Map();
  for (const t of tasks) {
    let occupied = false;
    for (const e of t.timeline ?? []) {
      if (occupied === (LIVE.has(e.status) || !!e.slot)) continue;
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
  holdsSlot,
  parallelEvidence,
  parallelPlan,
  stageKey,
  writeHistory
};
