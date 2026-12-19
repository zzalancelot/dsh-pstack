// Generated from src/host by npm run build.
import { errorMessage } from "../shared/contracts.mjs";
const snapshots = /* @__PURE__ */ new WeakMap();
function snapshot(session) {
  const through = session.seq ?? -1;
  const ranged = Number.isSafeInteger(through) && through >= 0;
  const prior = ranged ? snapshots.get(session) : null;
  const cached = prior && prior.through <= through ? prior : null;
  if (cached && cached.through === through) return cached;
  const floor = cached?.through ?? 0;
  let result = { todos: cached?.todos ?? [], seq: cached?.seq ?? -1, through };
  for (let end = ranged ? through : 1; end > floor; ) {
    const start = Math.max(floor, end - 64);
    const events = ranged ? session.snapshotEvents(start, end) : session.snapshotEvents?.() ?? [];
    const latest = events.findLast((event) => (event.type === "turn/start" || event.type === "todo/write") && (!session.isOwnSeq || session.isOwnSeq(event.seq)));
    if (latest) {
      result = { todos: latest.type === "todo/write" ? latest.data.todos ?? [] : [], seq: latest.seq, through };
      break;
    }
    end = start;
  }
  if (ranged) snapshots.set(session, result);
  return result;
}
function readTodos(session) {
  return snapshot(session).todos.map(({ content, status }) => ({ content, status }));
}
function settleTodos(session) {
  const before = readTodos(session);
  const paused = before.filter((item) => item.status === "in_progress").length;
  const items = before.map((item) => item.status === "in_progress" ? { ...item, status: "pending" } : item);
  if (paused) session.append("todo/write", { todos: items });
  return {
    items,
    paused,
    inProgress: 0,
    completed: items.filter((item) => item.status === "completed").length,
    pending: items.filter((item) => item.status === "pending").length,
    unfinished: items.filter((item) => item.status !== "completed").length
  };
}
function registerTodoLifecycle(ctx, isActive) {
  if (typeof ctx.on !== "function") return;
  let stopped = false;
  ctx.effect?.(() => () => {
    stopped = true;
  });
  const schedule = (session) => {
    const expected = snapshot(session);
    if (!expected.todos.some((item) => item.status === "in_progress")) return;
    queueMicrotask(() => {
      if (stopped) return;
      const current = snapshot(session);
      if (current.seq !== expected.seq) return;
      try {
        settleTodos(session);
      } catch (error) {
        ctx.logger?.warn?.(`pstack todo reconciliation failed: ${errorMessage(error)}`);
      }
    });
  };
  ctx.on("session/event", (session, event) => {
    if (session.header?.origin === "subagent") return;
    if (event.type === "turn/end" && isActive(session)) schedule(session);
    if (event.type === "user/message" && event.data.source?.kind === "skill-invocation" && event.data.source.name === "pstack-off" && event.data.source.form === "instructions") schedule(session);
  });
}
export {
  readTodos,
  registerTodoLifecycle,
  settleTodos
};
