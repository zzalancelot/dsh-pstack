// Generated from src/host by npm run build.
import { errorMessage } from "../shared/contracts.mjs";
import { createEntryAuthorization } from "./entry-authorization.mjs";
import { appendModeInstruction, automaticInstruction, modeIsActive, taskExit } from "./mode-command.mjs";
function sessionKey(id) {
  return typeof id === "string" && id.trim() !== "" ? `session-${id.trim().replace(/^session-/, "")}` : void 0;
}
function createModeState() {
  const entries = /* @__PURE__ */ new Map();
  return {
    reset(id) {
      entries.delete(sessionKey(id) ?? "");
    },
    isLite(id) {
      return entries.get(sessionKey(id) ?? "")?.lite === true;
    },
    record(id, mode, explicit = true) {
      const key = sessionKey(id);
      if (key === void 0) return;
      const entered = mode === "on" && explicit || !!entries.get(key)?.entered;
      entries.set(key, { mode, at: Date.now(), entered, lite: mode === "off" && entered && explicit });
    },
    query(id, { taskMode = false, always = false, taskWorker = false } = {}) {
      const entry = entries.get(sessionKey(id) ?? "");
      const active = entry?.mode === "on" || !entry && always;
      const sessionMode = active ? taskMode ? "full" : "standard" : entry?.lite && !taskWorker ? "lite" : "normal";
      return {
        ok: true,
        mode: entry?.mode ?? "",
        sessionMode,
        at: entry?.at ?? 0,
        known: entry !== void 0,
        fallback: false,
        asked: id,
        onRecord: [...entries.keys()].slice(-3)
      };
    }
  };
}
const modeState = createModeState();
function registerModeTracking(ctx, settings = {}, state = modeState) {
  const authorization = createEntryAuthorization(ctx, settings);
  if (typeof ctx.on !== "function") return authorization;
  const names = /* @__PURE__ */ new Set(["pstack", ...settings.aliases ?? []]);
  const retained = /* @__PURE__ */ new WeakMap();
  const closed = /* @__PURE__ */ new WeakSet(), disposed = /* @__PURE__ */ new WeakSet();
  const childOwners = /* @__PURE__ */ new Map();
  let stopped = false;
  ctx.effect?.(() => () => {
    stopped = true;
  });
  const retain = (session, id, kind = "workflow") => {
    const holds = retained.get(session) ?? /* @__PURE__ */ new Map();
    holds.set(id, kind);
    retained.set(session, holds);
  };
  const release = (session, id) => retained.get(session)?.delete(id);
  const isActive = (session) => !stopped && !disposed.has(session) && !closed.has(session) && modeIsActive(session, settings);
  const pending = /* @__PURE__ */ new WeakMap();
  const canList = (session) => !stopped && !disposed.has(session) && (pending.get(session) ?? isActive(session));
  ctx.on("agent/inbox/claimed", ({ agent, message }) => {
    const source = message?.source;
    if (source?.kind !== "skill-invocation" || source.form !== "instructions") return;
    if (source.name === "pstack-off" || names.has(source.name)) pending.set(agent.session, names.has(source.name));
  });
  const complete = (session, interrupted = false) => {
    const holds = [...retained.get(session)?.values() ?? []];
    if (settings.collaboration !== "per-task" || session.header?.origin === "subagent" || !isActive(session) || holds.some((kind) => !interrupted || kind !== "child")) return;
    closed.add(session);
    state.record(session.id, "off", false);
    try {
      appendModeInstruction(session, "pstack-off", taskExit);
    } catch (error) {
      ctx.logger?.warn?.(`pstack task exit could not be saved: ${errorMessage(error)}`);
    }
  };
  const observe = (session, message, live = false) => {
    const source = message?.source;
    if (source?.kind !== "skill-invocation" || source.form !== "instructions") return;
    if (live && (source.name === "pstack-off" || names.has(source.name))) pending.delete(session);
    const manual = session.header?.origin !== "subagent" && !session.header?.parentSession && !automaticInstruction(message);
    if (source.name === "pstack-off") state.record(session.id, "off", manual);
    else if (names.has(source.name)) {
      closed.delete(session);
      state.record(session.id, "on", manual);
      if (live) return authorization.enter(session);
    }
    return void 0;
  };
  const owned = (session, event) => event.surfaceOp?.op !== "replace" && (!session.isOwnSeq || session.isOwnSeq(event.seq));
  const restore = (session) => {
    state.reset(session.id);
    const history = session.snapshotEvents?.() ?? [];
    const events = history.filter((event) => owned(session, event));
    if (history.length) {
      for (const event of events) if (event.type === "user/message") observe(session, event.data);
    } else {
      for (const message of session.deriveMessages()) observe(session, message);
    }
    if (settings.collaboration !== "per-task" || session.header?.origin === "subagent" || !isActive(session)) return;
    const entry = events.findLastIndex((event) => event.type === "user/message" && event.data.source?.kind === "skill-invocation" && names.has(event.data.source.name));
    const end = events.findLastIndex((event) => event.type === "turn/end");
    if (entry >= 0 && end > entry && end > events.findLastIndex((event) => event.type === "turn/start")) complete(session);
  };
  ctx.on("session/event", (session, event) => {
    if (event.type === "user/message" && owned(session, event)) return observe(session, event.data, true);
    if (event.type === "turn/end" && session.header?.origin !== "subagent") {
      pending.delete(session);
      const entry = session.deriveMessages().findLast((message) => message.source?.kind === "skill-invocation" && names.has(message.source.name));
      queueMicrotask(() => {
        const latest = session.deriveMessages().findLast((message) => message.source?.kind === "skill-invocation" && names.has(message.source.name));
        if (latest === entry || entry?.id && latest?.id === entry.id) complete(session, event.data.reason?.kind !== "completed");
      });
    }
    return void 0;
  });
  ctx.on("session/created", restore);
  ctx.on("subagent/start", (info) => {
    let owner = ctx.get("sessions")?.get?.(info.parentSessionId);
    const visited = /* @__PURE__ */ new Set();
    while (owner?.header?.parentSession && !visited.has(owner.id)) {
      visited.add(owner.id);
      owner = ctx.get("sessions")?.get?.(owner.header.parentSession);
    }
    if (!owner || !isActive(owner)) return;
    const prior = childOwners.get(info.id);
    if (prior) release(prior.owner, prior.runId);
    childOwners.set(info.id, { owner, runId: info.runId });
    retain(owner, info.runId, "child");
  });
  ctx.on("subagent/end", (info) => {
    const child = childOwners.get(info.id);
    if (!child || child.runId !== info.runId) return;
    release(child.owner, child.runId);
    childOwners.delete(info.id);
  });
  ctx.on("session/disposed", (session) => {
    disposed.add(session);
    state.reset(session.id);
    retained.delete(session);
    for (const [id, child] of childOwners) if (id === session.id || child.owner === session) {
      release(child.owner, child.runId);
      childOwners.delete(id);
    }
  });
  for (const session of ctx.get("sessions")?.list?.() ?? []) restore(session);
  return { ...authorization, isActive, canList, retain, release, isLite: (session) => !stopped && !disposed.has(session) && state.isLite(session.id) };
}
export {
  createModeState,
  modeState,
  registerModeTracking
};
