// Generated from src/host by npm run build.
import { normalize } from "node:path";
function checkpointQueue() {
  const holders = /* @__PURE__ */ new Map();
  const waiters = /* @__PURE__ */ new Map();
  return (id, output, hold, requested) => {
    if (!output) return requested;
    const file = normalize(output).normalize("NFC");
    const holder = holders.get(file);
    const gate = holder && requested && waiters.get(requested) === holder ? holder : requested ?? holder;
    if (hold) holders.set(file, id);
    else if (gate) waiters.set(id, gate);
    return gate;
  };
}
function waitReason(t) {
  if (t.paused) return "paused";
  if (t.approvalId) return "approval";
  if (t.boardWait) return "message";
  if (t.afterCheckpoint) return "checkpoint";
  if (t.status === "queued") return "queue";
  if (t.status !== "parked") return;
  if (t.blockers?.some((id) => t.dependencies?.includes(id))) return "dependency";
  return t.phase === "resources" ? "resource" : "unknown";
}
function waitCycle(tasks) {
  const graph = new Map(tasks.map((t) => [t.id, t.blockers ?? []]));
  const path = [];
  const visited = /* @__PURE__ */ new Set();
  function visit(id) {
    const start = path.indexOf(id);
    if (start >= 0) return [...path.slice(start), id];
    if (visited.has(id)) return;
    visited.add(id);
    path.push(id);
    for (const next of graph.get(id) ?? []) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    path.pop();
    return;
  }
  for (const task of tasks) {
    const cycle = visit(task.id);
    if (cycle) return cycle;
  }
  return;
}
export {
  checkpointQueue,
  waitCycle,
  waitReason
};
