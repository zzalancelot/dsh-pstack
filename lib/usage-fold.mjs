// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
const BUCKETS = ["uncachedInputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"];
const UNKNOWN_ROUTE = { provider: "unknown", model: "", key: "unknown" };
function normalizeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
function bucketsFromUsage(usage) {
  if (!isRecord(usage)) return null;
  const input = normalizeNumber(usage.inputTokens);
  const output = normalizeNumber(usage.outputTokens);
  if (input === null || output === null) return null;
  const cacheRead = usage.cacheReadTokens === void 0 ? 0 : normalizeNumber(usage.cacheReadTokens);
  const cacheWrite = usage.cacheWriteTokens === void 0 ? 0 : normalizeNumber(usage.cacheWriteTokens);
  if (cacheRead === null || cacheWrite === null) return null;
  return {
    uncachedInputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite
  };
}
function zeroBuckets() {
  return { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}
function addBuckets(target, source, sign = 1) {
  for (const key of BUCKETS) target[key] += sign * source[key];
}
function bucketsEqual(left, right) {
  return BUCKETS.every((key) => left[key] === right[key]);
}
function lastUsageChunk(stream) {
  if (!Array.isArray(stream)) return null;
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index];
    if (!isRecord(record) || !isRecord(record.chunk) || record.type !== "chunk" || record.chunk?.type !== "usage")
      continue;
    const sample = bucketsFromUsage(record.chunk.usage);
    if (sample !== null) return sample;
  }
  return null;
}
function usageOfEvent(event) {
  if (!event || typeof event !== "object") return null;
  if (event.type !== "assistant/message" && event.type !== "assistant/attempt") return null;
  if (event.type === "assistant/message") {
    const direct = bucketsFromUsage(event.data?.usage);
    if (direct !== null) return direct;
  }
  return lastUsageChunk(event.data?.stream);
}
function routeOf(provider, model) {
  if (typeof provider !== "string" || provider === "") return null;
  if (typeof model !== "string" || model === "") return null;
  return { provider, model, key: `${provider}/${model}` };
}
function createUsageAccumulator({ inherited = 0 } = {}) {
  return {
    inherited: Number.isInteger(inherited) && inherited > 0 ? inherited : 0,
    last: null,
    route: null,
    byRoute: /* @__PURE__ */ new Map(),
    byTurn: /* @__PURE__ */ new Map(),
    turnSeq: /* @__PURE__ */ new Map(),
    catalogTurn: /* @__PURE__ */ new Map(),
    currentTurn: null,
    label: "",
    catalog: /* @__PURE__ */ new Map()
  };
}
function addToRoute(accumulator, route, sample, sign = 1) {
  let target = accumulator.byRoute.get(route.key);
  if (target === void 0) {
    target = zeroBuckets();
    accumulator.byRoute.set(route.key, target);
  }
  addBuckets(target, sample, sign);
}
function addToTurnRoute(accumulator, turn, routeKey, sample, sign = 1) {
  if (typeof turn !== "number" || !Number.isFinite(turn)) return;
  let byRoute = accumulator.byTurn.get(turn);
  if (byRoute === void 0) {
    byRoute = /* @__PURE__ */ new Map();
    accumulator.byTurn.set(turn, byRoute);
  }
  let target = byRoute.get(routeKey);
  if (target === void 0) {
    target = zeroBuckets();
    byRoute.set(routeKey, target);
  }
  addBuckets(target, sample, sign);
}
function updateRouteHints(accumulator, event) {
  let route = null;
  if (event.type === "request/header") {
    route = routeOf(event.data?.header?.config?.provider, event.data?.header?.config?.model);
  } else if (event.type === "request/context" || event.type === "model/selection") {
    route = routeOf(event.data?.provider, event.data?.model);
  } else if (event.type === "assistant/message") {
    route = routeOf(event.data?.message?.source?.provider, event.data?.message?.source?.model);
  }
  if (route !== null) accumulator.route = route;
}
function updateTurnHints(accumulator, event) {
  if (event.type === "turn/start") {
    const turn = event.data?.turn;
    if (typeof turn === "number" && Number.isFinite(turn)) accumulator.currentTurn = turn;
    return;
  }
  if (event.type === "turn/end") {
    accumulator.currentTurn = null;
    return;
  }
  if (event.type === "assistant/message" || event.type === "assistant/attempt" || event.type === "llm/retry-started") {
    const turn = event.data?.turn;
    if (typeof turn === "number" && Number.isFinite(turn)) accumulator.currentTurn = turn;
  }
}
function applyUsageEvent(accumulator, event) {
  if (!event || typeof event !== "object") return accumulator;
  updateRouteHints(accumulator, event);
  updateTurnHints(accumulator, event);
  const seq = Number.isFinite(Number(event.seq)) ? Number(event.seq) : 0;
  if (seq < accumulator.inherited) return accumulator;
  const turnNumber = event.data?.turn;
  if (typeof turnNumber === "number" && Number.isFinite(turnNumber) && !accumulator.turnSeq.has(turnNumber))
    accumulator.turnSeq.set(turnNumber, seq);
  if (event.type === "subagent/descriptor") {
    if (typeof event.data?.label === "string") accumulator.label = event.data.label;
    return accumulator;
  }
  if (event.type === "subagent/catalog") {
    const childId = event.data?.childId;
    const label = event.data?.label;
    if (typeof childId === "string" && childId !== "") {
      if (typeof label === "string") accumulator.catalog.set(childId, label);
      if (accumulator.currentTurn !== null && !accumulator.catalogTurn.has(childId)) {
        accumulator.catalogTurn.set(childId, accumulator.currentTurn);
      }
    }
    return accumulator;
  }
  if (event.type === "llm/retry-started") {
    if (accumulator.last !== null && accumulator.last.turn === event.data?.turn && accumulator.last.step === event.data?.step) {
      accumulator.last = null;
    }
    return accumulator;
  }
  const sample = usageOfEvent(event);
  if (sample === null) return accumulator;
  const route = accumulator.route ?? UNKNOWN_ROUTE;
  const turn = event.data?.turn;
  const step = event.data?.step;
  const previous = accumulator.last;
  if (previous !== null && previous.turn === turn && previous.step === step) {
    if (previous.routeKey === route.key && bucketsEqual(previous.buckets, sample)) return accumulator;
    addToRoute(accumulator, { key: previous.routeKey }, previous.buckets, -1);
    addToRoute(accumulator, route, sample);
    addToTurnRoute(accumulator, previous.turn, previous.routeKey, previous.buckets, -1);
    addToTurnRoute(accumulator, turn, route.key, sample, 1);
    accumulator.last = { turn, step, buckets: sample, routeKey: route.key };
    return accumulator;
  }
  addToRoute(accumulator, route, sample);
  addToTurnRoute(accumulator, turn, route.key, sample, 1);
  accumulator.last = { turn, step, buckets: sample, routeKey: route.key };
  return accumulator;
}
function foldSessionUsage(events, inheritedEventCount = 0) {
  const accumulator = createUsageAccumulator({ inherited: inheritedEventCount });
  for (const event of events ?? []) applyUsageEvent(accumulator, event);
  return accumulator;
}
function cleanBuckets(buckets) {
  return {
    uncachedInputTokens: Math.max(0, buckets.uncachedInputTokens),
    outputTokens: Math.max(0, buckets.outputTokens),
    cacheReadTokens: Math.max(0, buckets.cacheReadTokens),
    cacheWriteTokens: Math.max(0, buckets.cacheWriteTokens)
  };
}
function cacheHitPercent(cacheReadTokens, billedInputTokens) {
  if (billedInputTokens <= 0) return null;
  if (cacheReadTokens >= billedInputTokens) return 100;
  const percent = cacheReadTokens / billedInputTokens * 100;
  return Math.min(99.9, Math.round(percent * 10) / 10);
}
function totalsOfBuckets(rawBuckets) {
  const buckets = cleanBuckets(rawBuckets);
  const billedInputTokens = buckets.uncachedInputTokens + buckets.cacheReadTokens + buckets.cacheWriteTokens;
  return {
    ...buckets,
    billedInputTokens,
    totalTokens: billedInputTokens + buckets.outputTokens,
    cacheHitPercent: cacheHitPercent(buckets.cacheReadTokens, billedInputTokens)
  };
}
export {
  UNKNOWN_ROUTE,
  addBuckets,
  applyUsageEvent,
  bucketsFromUsage,
  createUsageAccumulator,
  foldSessionUsage,
  totalsOfBuckets,
  usageOfEvent,
  zeroBuckets
};
