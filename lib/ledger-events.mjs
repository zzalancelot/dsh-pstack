// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
import { applyUsageEvent, usageOfEvent, totalsOfBuckets } from "./session-usage.mjs";
const id = (value) => typeof value === "string" && /^[\w@.:/-]{1,160}$/.test(value) ? value : "unknown";
const number = (value) => typeof value === "number" && Number.isSafeInteger(value) ? value : null;
const effort = (source) => id(source?.reasoningEffort ?? source?.reasoning_effort ?? source?.reasoning?.effort ?? source?.effort);
function sumTokens(calls) {
  const samples = calls.flatMap((call) => call.tokens ? [call.tokens] : []);
  if (!samples.length) return null;
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  for (const sample of samples)
    for (const key of ["input", "output", "cacheRead", "cacheWrite", "total"]) total[key] += sample[key];
  return total;
}
function observe(state, event) {
  const { row, fold, pending } = state;
  const { type, data = {}, seq } = event;
  if (number(seq) !== null) {
    if (seq <= state.seq) return;
    if (state.seq >= 0 && seq > state.seq + 1) state.issues.add("sequence-gap");
    state.seq = seq;
    if (row.role === "worker") row.lastSeq = seq;
  } else state.issues.add("missing-sequence");
  const source = data.message?.source ?? data.source;
  const turn = number(data.turn), step = number(data.step);
  const before = fold.last;
  applyUsageEvent(fold, event);
  if (type === "request/header" || type === "request/context" || type === "model/selection") {
    state.effort = effort(data.header?.config ?? data);
  } else if (type === "assistant/message" || type === "assistant/attempt") {
    const sample = usageOfEvent(event);
    const tokens = sample && {
      input: sample.uncachedInputTokens,
      output: sample.outputTokens,
      cacheRead: sample.cacheReadTokens,
      cacheWrite: sample.cacheWriteTokens,
      total: totalsOfBuckets(sample).totalTokens
    };
    const actual = source?.provider && source?.model;
    const route = actual ? source : fold.route;
    const call = {
      turn,
      step,
      identity: actual ? "reported" : "hint",
      provider: id(route?.provider),
      model: id(route?.model),
      effort: effort(source) === "unknown" ? state.effort : effort(source),
      tokens,
      kind: type === "assistant/message" ? "message" : "attempt"
    };
    const replace = tokens && before && before.turn === data.turn && before.step === data.step;
    const previous = row.calls.at(-1);
    if (replace && state.billed) Object.assign(state.billed, call);
    else if (previous && previous.turn === turn && previous.step === step && !state.retry) {
      if (!previous.tokens) Object.assign(previous, call);
      else if (tokens) row.calls.push(call);
    } else row.calls.push(call);
    if (tokens && !replace) state.billed = row.calls.at(-1);
    state.retry = false;
  } else if (type === "llm/retry-started") {
    row.retries.push({ turn, step });
    state.retry = true;
  } else if (type === "tool/call") {
    const tool = { name: id(data.name), turn, step, outcome: "unknown" };
    row.tools.push(tool);
    if (data.callId) pending.set(data.callId, tool);
    if (["skill", "load_skill", "skill_load"].includes(data.name ?? "")) {
      let args = data.arguments;
      if (typeof args === "string") {
        try {
          args = JSON.parse(args);
        } catch {
          args = null;
        }
      }
      row.skills.push({
        kind: "load",
        name: id(isRecord(args) ? args.name ?? args.skillId ?? args.skill : void 0)
      });
    }
  } else if (type === "tool/result") {
    if (typeof event.surfaceOp === "object" && event.surfaceOp?.op === "replace") return;
    const key = source?.callId ?? data.callId;
    const tool = key === void 0 ? void 0 : pending.get(key);
    if (!tool) state.issues.add("unmatched-result");
    else
      tool.outcome = data.isError || data.message?.isError || data.message?.content?.some((part) => part.type === "tool-result" && part.isError) ? "failed" : "ok";
    if (key !== void 0) pending.delete(key);
  } else if (type === "subagent/catalog" && data.childId) {
    state.run.catalog.add(id(data.childId));
  } else if (type === "user/message" && source?.kind === "skill-invocation") {
    row.skills.push({ kind: "invoke", name: id(source.name) });
  } else if (type === "skill/load" || type === "skill/loaded") {
    row.skills.push({ kind: "load", name: id(data.name ?? data.skillId) });
  } else if (type === "turn/start") row.status = "running";
  else if (type === "turn/end") {
    row.status = id(data.reason?.kind);
    row.ends.push(row.status);
  }
}
function snapshot(run) {
  const issues = new Set(run.issues);
  for (const child of run.catalog) {
    if (!run.sessions.some((row) => row.id === child)) issues.add("missing-child");
  }
  for (const row of run.sessions) {
    if (!row.calls.length || row.calls.some((call) => !call.tokens)) issues.add("missing-usage");
    if (row.calls.some((call) => call.identity === "hint" || call.model === "unknown" || call.provider === "unknown"))
      issues.add("unconfirmed-route");
    if (row.tools.some((tool) => tool.outcome === "unknown")) issues.add("missing-result");
    if (["running", "unknown"].includes(row.status)) issues.add("unfinished-session");
  }
  if (run.workers.some(
    (task) => ["queued", "starting", "running", "waiting", "parked", "cancelling"].includes(task.status ?? "")
  ))
    issues.add("unfinished-worker");
  const tokens = sumTokens(run.sessions.flatMap((row) => row.calls));
  return {
    version: 1,
    taskId: run.taskId,
    rootSession: run.rootSession,
    started: run.started,
    updated: Date.now(),
    catalog: [...run.catalog],
    complete: !issues.size,
    issues: [...issues],
    tokens,
    workers: run.workers,
    sessions: run.sessions
  };
}
export {
  effort,
  id,
  observe,
  snapshot,
  sumTokens
};
