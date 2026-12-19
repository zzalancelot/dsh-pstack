// Generated from src/host by npm run build.
import { errorMessage } from "../shared/contracts.mjs";
import {
  applyUsageEvent,
  createUsageAccumulator,
  totalsOfBuckets,
  addBuckets,
  zeroBuckets,
  UNKNOWN_ROUTE
} from "./usage-fold.mjs";
import {
  bucketsFromUsage,
  usageOfEvent,
  createUsageAccumulator as createUsageAccumulator2,
  applyUsageEvent as applyUsageEvent2,
  foldSessionUsage,
  totalsOfBuckets as totalsOfBuckets2
} from "./usage-fold.mjs";
function routeInfo(key) {
  if (key === UNKNOWN_ROUTE.key) return { provider: "unknown", model: "", route: key };
  const slash = key.indexOf("/");
  return { provider: key.slice(0, slash), model: key.slice(slash + 1), route: key };
}
function routeList(byRoute) {
  const rows = [];
  for (const [key, buckets] of byRoute) {
    const totals = totalsOfBuckets(buckets);
    if (totals.totalTokens <= 0) continue;
    rows.push({ ...routeInfo(key), ...totals });
  }
  rows.sort((left, right) => right.totalTokens - left.totalTokens || left.route.localeCompare(right.route));
  return rows;
}
function sumRoutes(byRoute) {
  const total = zeroBuckets();
  for (const buckets of byRoute.values()) addBuckets(total, buckets, 1);
  return total;
}
function summarizeAccumulator(accumulator) {
  const totals = totalsOfBuckets(sumRoutes(accumulator.byRoute));
  return { ...totals, routes: routeList(accumulator.byRoute) };
}
const conversationLocks = /* @__PURE__ */ new Map();
function resolveSessionTurn(session, rootId, rawById, rootAccumulator) {
  let current = session;
  const seen = /* @__PURE__ */ new Set();
  while (current) {
    const id = current.header.id;
    if (id === rootId || seen.has(id)) return null;
    seen.add(id);
    const parentId = current.header.parentSession;
    if (parentId === rootId) return rootAccumulator?.catalogTurn?.get(id) ?? null;
    if (typeof parentId !== "string" || parentId === "") return null;
    current = rawById.get(parentId)?.session ?? null;
  }
  return null;
}
function collectNodes(trace, rootId) {
  const nodes = [];
  const issues = [];
  const target = trace?.target ?? null;
  if (target?.header) nodes.push(target);
  if (trace?.complete === false) {
    issues.push({
      kind: "incomplete-lineage",
      message: trace.unresolvedParentId ? `unresolved parent session ${trace.unresolvedParentId}` : "session lineage is incomplete"
    });
  }
  const visit = (list) => {
    for (const node of list ?? []) {
      const session = node?.session;
      if (!session?.header) continue;
      if (session.header.origin !== "subagent") continue;
      nodes.push(session);
      visit(node.descendants);
    }
  };
  visit(trace?.descendants);
  if (nodes.length === 0) issues.push({ kind: "session-not-found", message: `session ${rootId} was not found` });
  return { nodes, issues };
}
function disposeObservation(observation) {
  if (!observation) return;
  if (typeof observation[Symbol.dispose] === "function") observation[Symbol.dispose]?.();
  else if (typeof observation.dispose === "function") observation.dispose();
}
function readTitleFromSnapshot(snapshot) {
  if (typeof snapshot?.title === "string") return snapshot.title;
  if (typeof snapshot?.title?.title === "string") return snapshot.title.title;
  if (typeof snapshot?.value?.title?.title === "string") return snapshot.value.title.title;
  return "";
}
async function readTree({ sessionQuery, sessionId, signal, cache }) {
  const trace = await sessionQuery.traceSession(sessionId, signal);
  const rootId = trace?.target?.header?.id ?? sessionId;
  const { nodes, issues } = collectNodes(trace, rootId);
  if (nodes.length === 0) {
    throw Object.assign(new Error(`session ${sessionId} was not found`), { code: "SESSION_QUERY_SESSION_NOT_FOUND" });
  }
  let title = "";
  if (typeof sessionQuery.readTitleSnapshot === "function") {
    try {
      title = readTitleFromSnapshot(await sessionQuery.readTitleSnapshot(rootId, signal));
    } catch {
      title = "";
    }
  }
  const catalogs = /* @__PURE__ */ new Map();
  const rawSessions = [];
  for (const session of nodes) {
    const id = session.header.id;
    const isRoot = id === rootId;
    let observation;
    try {
      observation = await sessionQuery.observeSession(id, { projectionMode: "none", signal });
      const data = observation?.data;
      if (!data || typeof data.readEvents !== "function") throw new Error("session data is unavailable");
      const inherited = typeof observation.inheritedEventCount === "number" && Number.isInteger(observation.inheritedEventCount) ? observation.inheritedEventCount : typeof data.inheritedEventCount === "number" && Number.isInteger(data.inheritedEventCount) ? data.inheritedEventCount : 0;
      const seq = Number.isInteger(data.seq) ? data.seq : 0;
      let entry = cache.get(id);
      if (!entry || entry.inherited !== inherited || entry.nextSeq > seq) {
        entry = { inherited, nextSeq: 0, accumulator: createUsageAccumulator({ inherited }) };
        cache.set(id, entry);
      }
      if (seq > entry.nextSeq) {
        const start = entry.nextSeq;
        const events = await data.readEvents(start, seq);
        let progressed = start;
        for (const event of events ?? []) {
          applyUsageEvent(entry.accumulator, event);
          const eventSeq = Number(event?.seq);
          if (Number.isFinite(eventSeq) && eventSeq + 1 > progressed) progressed = eventSeq + 1;
          else if (!Number.isFinite(eventSeq)) progressed += 1;
        }
        if (progressed < seq) progressed = seq;
        entry.nextSeq = Math.max(start, Math.min(seq, progressed));
      }
      for (const [childId, label] of entry.accumulator.catalog) catalogs.set(childId, label);
      rawSessions.push({ session, accumulator: entry.accumulator, isRoot });
    } catch (error) {
      if (isRoot) throw error;
      issues.push({
        kind: "session-read-failed",
        sessionId: id,
        message: errorMessage(error)
      });
    } finally {
      disposeObservation(observation);
    }
  }
  const globalRoutes = /* @__PURE__ */ new Map();
  const sessions = [];
  const rawById = new Map(rawSessions.map((entry) => [entry.session.header.id, entry]));
  const rootAccumulator = rawSessions.find((entry) => entry.isRoot)?.accumulator ?? null;
  const turnState = /* @__PURE__ */ new Map();
  const ensureTurn = (turn) => {
    let entry = turnState.get(turn);
    if (entry === void 0) {
      entry = { byRoute: /* @__PURE__ */ new Map(), sessionIds: [] };
      turnState.set(turn, entry);
    }
    return entry;
  };
  if (rootAccumulator) {
    for (const [turn, byRoute] of rootAccumulator.byTurn) {
      const entry = ensureTurn(turn);
      for (const [key, buckets] of byRoute) {
        let combined = entry.byRoute.get(key);
        if (combined === void 0) {
          combined = zeroBuckets();
          entry.byRoute.set(key, combined);
        }
        addBuckets(combined, buckets, 1);
      }
    }
  }
  const totalBuckets = zeroBuckets();
  for (const { session, accumulator, isRoot } of rawSessions) {
    const summary = summarizeAccumulator(accumulator);
    for (const [key, buckets] of accumulator.byRoute) {
      let combined = globalRoutes.get(key);
      if (combined === void 0) {
        combined = zeroBuckets();
        globalRoutes.set(key, combined);
      }
      addBuckets(combined, buckets, 1);
    }
    addBuckets(totalBuckets, sumRoutes(accumulator.byRoute), 1);
    const header = session.header;
    const label = accumulator.label || catalogs.get(header.id) || (isRoot ? title || "当前对话" : header.id.slice(0, 8));
    const turn = isRoot ? null : resolveSessionTurn(session, rootId, rawById, rootAccumulator);
    if (!isRoot && turn !== null) {
      const turnEntry = ensureTurn(turn);
      for (const [key, buckets] of accumulator.byRoute) {
        let combined = turnEntry.byRoute.get(key);
        if (combined === void 0) {
          combined = zeroBuckets();
          turnEntry.byRoute.set(key, combined);
        }
        addBuckets(combined, buckets, 1);
      }
      if (summary.totalTokens > 0) turnEntry.sessionIds.push(header.id);
    }
    sessions.push({
      id: header.id,
      parentSession: header.parentSession ?? null,
      origin: header.origin ?? null,
      delegationDepth: header.delegationDepth ?? 0,
      createdAt: header.createdAt ?? null,
      isRoot,
      turn,
      label,
      ...summary
    });
  }
  const turns = [];
  for (const [turn, entry] of turnState) {
    const totals2 = totalsOfBuckets(sumRoutes(entry.byRoute));
    if (totals2.totalTokens <= 0) continue;
    turns.push({ turn, ...totals2, routes: routeList(entry.byRoute), sessionIds: entry.sessionIds });
  }
  turns.sort((left, right) => Number(left.turn) - Number(right.turn));
  const totals = totalsOfBuckets(totalBuckets);
  return {
    ok: true,
    sessionId: rootId,
    generatedAt: Date.now(),
    totals,
    routes: routeList(globalRoutes),
    sessions,
    turns,
    sessionCount: sessions.length,
    subagentCount: sessions.filter((entry) => !entry.isRoot).length,
    complete: trace?.complete !== false && issues.length === 0,
    issues
  };
}
async function collectConversationUsage({
  sessionQuery,
  sessionId,
  signal,
  cache = /* @__PURE__ */ new Map()
} = {}) {
  if (sessionQuery === void 0 || sessionQuery === null || typeof sessionQuery.traceSession !== "function" || typeof sessionQuery.observeSession !== "function") {
    throw new Error("session query service unavailable");
  }
  if (typeof sessionId !== "string" || sessionId === "") throw new Error("session id required");
  const previous = conversationLocks.get(sessionId) ?? Promise.resolve();
  const run = previous.catch(() => {
  }).then(() => readTree({ sessionQuery, sessionId, signal, cache }));
  conversationLocks.set(sessionId, run);
  try {
    return await run;
  } finally {
    if (conversationLocks.get(sessionId) === run) conversationLocks.delete(sessionId);
  }
}
export {
  applyUsageEvent2 as applyUsageEvent,
  bucketsFromUsage,
  collectConversationUsage,
  createUsageAccumulator2 as createUsageAccumulator,
  foldSessionUsage,
  totalsOfBuckets2 as totalsOfBuckets,
  usageOfEvent
};
