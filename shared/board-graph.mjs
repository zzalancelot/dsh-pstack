// Generated from src/shared by npm run build.
import { isRecord } from "./contracts.mjs";
const ids = (value) => Array.isArray(value) && value.every((v) => typeof v === "string");
function transition(v) {
  if (!isRecord(v) || typeof v.at !== "number" || !Number.isFinite(v.at) || typeof v.status !== "string" || !ids(v.held) || !ids(v.blockers)) return;
  return {
    at: v.at,
    status: v.status,
    paused: v.paused === true,
    seq: v.seq,
    held: v.held,
    blockers: v.blockers,
    dependencies: ids(v.dependencies) ? v.dependencies : void 0,
    lease: typeof v.lease === "string" ? v.lease : void 0
  };
}
function boardHistory(tasks, posts = []) {
  const members = tasks.filter((t) => t.job);
  const events = posts.map((post) => ({ at: post.at, post }));
  let incomplete = posts.some((p, i) => p.seq !== i + 1);
  const intervals = /* @__PURE__ */ new Map();
  for (const t of members) {
    const timeline = Array.isArray(t.timeline) ? t.timeline : [];
    if (!timeline.length) incomplete = true;
    let last = 0;
    timeline.forEach((row, i) => {
      const state = transition(row);
      if (!state || state.at < last || state.seq !== i + 1 || !state.dependencies) incomplete = true;
      if (!state) return;
      last = state.at;
      events.push({ at: last, id: t.id, state });
    });
    const spans = [];
    for (const row of Array.isArray(t.activity) ? t.activity : []) {
      if (!isRecord(row) || typeof row.start !== "number" || typeof row.end !== "number" || !Number.isFinite(row.start) || !Number.isFinite(row.end) || row.end < row.start) incomplete = true;
      else spans.push([row.start, row.end]);
    }
    intervals.set(t.id, spans.sort((a, b) => a[0] - b[0]));
  }
  events.sort((a, b) => a.at - b.at);
  function frame(index) {
    const at = events[index]?.at ?? 0;
    const states = /* @__PURE__ */ new Map();
    const waits = /* @__PURE__ */ new Map();
    const messages = [];
    function accrue(id, end) {
      const prev = states.get(id);
      if (prev && !prev.paused && (prev.blockers.length || ["waiting", "parked", "queued"].includes(prev.status)))
        waits.set(id, (waits.get(id) ?? 0) + end - prev.at);
    }
    for (const event of events.slice(0, index + 1)) {
      if ("post" in event) messages.push(event.post);
      else {
        accrue(event.id, event.at);
        states.set(event.id, event.state);
      }
    }
    const nodes = members.flatMap((t) => {
      const state = states.get(t.id);
      if (!state) return [];
      accrue(t.id, at);
      let end = 0, toolMs = 0;
      const spans = intervals.get(t.id) ?? [];
      for (const [start, stop] of spans) {
        toolMs += Math.max(0, Math.min(at, stop) - Math.max(start, end));
        end = Math.max(end, stop);
      }
      return [{ ...state, id: t.id, job: t.job, waitMs: waits.get(t.id) ?? 0, toolMs: spans.length ? toolMs : void 0 }];
    });
    return { at, nodes, messages };
  }
  return { events, incomplete, frame };
}
export {
  boardHistory
};
