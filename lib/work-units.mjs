// Generated from src/host by npm run build.
const terminal = (status) => status === "completed" || status === "failed" || status === "cancelled";
function executionPhase(state) {
  if (!state || typeof state.running !== "boolean" || state.queue !== null && !Array.isArray(state.queue) || state.pendingInput !== null && !Array.isArray(state.pendingInput)) throw Error("Session state snapshot is invalid or unavailable");
  if (state.pendingInput?.length) return "waiting";
  return state.running || state.queue?.length ? "running" : "idle";
}
function phaseOfUnit(task) {
  switch (task.status) {
    case "completed":
    case "failed":
    case "cancelled":
      return task.status;
    case "queued":
      return task.paused ? "paused" : "ready";
    case "starting":
      return "created";
    case "parked":
      return task.paused ? "paused" : "waiting";
    case "waiting":
      return "waiting";
    case "cancelling":
      return "waiting";
    case "running":
      return task.park || task.resourceHistory?.at(-1)?.state === "queued" ? "waiting" : task.pendingReport || task.phase === "reported" || task.role === "acceptance" ? "verifying" : "running";
  }
}
function createWorkUnits(signal) {
  const tasks = /* @__PURE__ */ new Map(), sessions = /* @__PURE__ */ new Map();
  const remembered = /* @__PURE__ */ new WeakMap();
  const history = /* @__PURE__ */ new Map();
  const listeners = /* @__PURE__ */ new Set();
  const observers = /* @__PURE__ */ new Set();
  const key = (parent, id) => JSON.stringify([parent, id]);
  function publish(value, restore = false) {
    if (signal.aborted) return;
    const prior = value.parentId ? tasks.get(key(value.parentId, value.taskId)) : sessions.get(value.sessionId);
    if (prior && prior.taskId === value.taskId && prior.sessionId === value.sessionId && prior.status === value.status && prior.execution === value.execution && prior.verdict === value.verdict && prior.resource === value.resource && prior.granted === value.granted) return;
    const next = Object.freeze({ ...value, version: (prior?.version ?? 0) + 1 });
    if (prior?.sessionId && prior.sessionId !== next.sessionId && sessions.get(prior.sessionId) === prior) sessions.delete(prior.sessionId);
    if (next.parentId) tasks.set(key(next.parentId, next.taskId), next);
    if (next.sessionId) sessions.set(next.sessionId, next);
    const identity = key(next.parentId ?? "", next.taskId);
    history.delete(identity);
    if (terminal(next.status)) history.set(identity, next);
    if (history.size > 256) {
      const oldest = history.keys().next().value;
      const row = history.get(oldest);
      history.delete(oldest);
      if (tasks.get(oldest) === row) tasks.delete(oldest);
      if (row.sessionId && sessions.get(row.sessionId) === row) sessions.delete(row.sessionId);
    }
    if (!restore) for (const fn of listeners) {
      try {
        fn(next, prior);
      } catch {
      }
    }
  }
  function commit(parentId, rows, restore = false) {
    for (const t of rows) {
      const prior = remembered.get(t), status = phaseOfUnit(t);
      const resource = t.resourceHistory?.at(-1)?.state;
      if (prior && prior.resource === resource && prior.granted === !!t.granted && prior.status === status && prior.execution === t.status && prior.sessionId === t.sessionId && prior.verdict === t.verdict) continue;
      publish({
        parentId,
        taskId: t.id,
        status,
        execution: t.status,
        granted: !!t.granted,
        ...resource ? { resource } : {},
        ...t.sessionId ? { sessionId: t.sessionId } : {},
        ...t.verdict ? { verdict: t.verdict } : {}
      }, restore);
      const snapshot = tasks.get(key(parentId, t.id));
      if (snapshot) remembered.set(t, snapshot);
    }
  }
  function native(session, hint, agent) {
    if (signal.aborted || !session?.id || session.header?.origin === "subagent") return;
    for (const fn of observers) {
      try {
        fn(session, hint, agent);
      } catch {
      }
    }
  }
  function listen(on) {
    on("agent/status", ({ agent, status }) => native(agent.session, status === "idle" ? "idle" : "running", agent));
    on("agent/error", ({ agent }) => native(agent.session, "error"));
    on("agent/disposed", ({ agent }) => native(agent.session, "disposed"));
  }
  signal.addEventListener("abort", () => {
    listeners.clear();
    observers.clear();
    tasks.clear();
    sessions.clear();
    history.clear();
  }, { once: true });
  return {
    commit,
    publish,
    native,
    listen,
    get: (id) => sessions.get(id),
    task: (parentId, id) => tasks.get(key(parentId, id)),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    observe(fn) {
      observers.add(fn);
      return () => observers.delete(fn);
    },
    forget(id) {
      sessions.delete(id);
    }
  };
}
export {
  createWorkUnits,
  executionPhase,
  phaseOfUnit,
  terminal
};
