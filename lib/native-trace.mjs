// Generated from src/host by npm run build.
import { createHash, randomUUID } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { createRequire } from "node:module";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { bucketsFromUsage, usageOfEvent } from "./usage-fold.mjs";
import { isRecord } from "../shared/contracts.mjs";
const digest = (text) => createHash("sha256").update(text).digest("hex");
const hostTypes = /* @__PURE__ */ new Set([
  "user/message",
  "turn/start",
  "turn/end",
  "step/start",
  "step/end",
  "request/context",
  "request/header",
  "model/selection",
  "assistant/message",
  "assistant/attempt",
  "compaction/summary",
  "llm/retry-started",
  "tool/call",
  "tool/result",
  "skill/load",
  "skill/loaded",
  "subagent/catalog"
]);
function sections(value) {
  const describe = ({ name, text }) => ({ name, chars: text?.length, digest: text === void 0 ? void 0 : digest(text) });
  return { sections: value.sections.map(describe), contexts: value.contexts?.map(describe) };
}
function workspace(data) {
  return {
    goals: data.goals?.map((g) => ({
      id: g.id,
      revision: g.revision,
      status: g.status,
      taskType: g.taskType,
      requestId: g.requestId,
      coordinatorTaskId: g.coordinatorTaskId,
      callId: g.callId,
      parallel: g.parallel,
      analysis: g.analysis?.mode,
      followUpOf: g.followUpOf,
      reusedDeliveries: g.reusedDeliveries,
      level: g.acceptanceLevel,
      verdict: g.productVerdict,
      repairs: g.repairs,
      history: g.history.map(({ at, event, detail }) => ({
        at,
        event,
        route: event === "worker-route" && typeof detail === "string" ? detail : void 0
      })),
      approvals: g.approvals.map(({ id, kind, status, at, resolvedAt, taskIds }) => ({ id, kind, status, at, resolvedAt, taskIds }))
    })),
    tasks: data.tasks.map((t) => ({
      id: t.id,
      goalId: t.goalId,
      sessionId: t.sessionId,
      coordinatorTaskId: t.coordinatorTaskId,
      eventStart: t.eventStart,
      eventEnd: t.eventEnd,
      revision: t.revision,
      memberId: t.memberId,
      generation: t.generation,
      batchId: t.batchId,
      parallelId: t.parallelId,
      role: t.role,
      mode: t.mode,
      status: t.status,
      phase: t.phase,
      dependencies: t.dependencies,
      blockers: t.blockers,
      paused: t.paused,
      waitCause: t.waitCause,
      waits: t.waits,
      granted: t.granted,
      writeScopes: t.writeScopes,
      lease: t.resourceLease?.leaseId,
      timeline: t.timeline,
      activity: t.activity,
      resources: t.resourceHistory?.map(({ requestId, leaseId, requestedAt, since, state, waitMs, heldMs, releasedAt }) => ({ requestId, leaseId, requestedAt, since, state, waitMs, heldMs, releasedAt })),
      continuesTaskId: t.continuesTaskId,
      carried: t.carried,
      stopOnExit: t.stopOnExit,
      reuseTaskId: t.reuseTaskId,
      repairOf: t.repairOf,
      retryOf: t.retryOf,
      verificationId: t.verificationId,
      verdict: t.verdict,
      outputVersion: t.outputVersion,
      evidenceIndex: t.evidenceIndex,
      checks: t.checks?.map(({ id, suite, criterionId, passed, at, exitCode, shellExitCode, terminal, commandHash, durationMs, timeoutMs, outcome, outputHash, fingerprint }) => ({ id, suite, criterionId, passed, at, exitCode, shellExitCode, terminal, commandHash, durationMs, timeoutMs, outcome, outputHash, fingerprint }))
    }))
  };
}
function auditPayload(e) {
  switch (e.kind) {
    case "task":
      return { fingerprint: e.fingerprint };
    case "issue":
      return { id: e.value.id, kind: e.value.kind, code: e.value.code, tool: e.value.tool };
    case "usage":
      return { route: e.route };
    case "child":
      return { childId: e.id, runId: e.runId };
    case "fallback":
      return { reasonDigest: digest(e.reason) };
    case "prepared":
      return { binding: e.value.binding, route: e.value.route, status: e.value.status };
    case "preflight":
      return { status: e.value.status, roles: Object.entries(e.value.roles).map(([role, c]) => ({ role, route: c.route, status: c.status })) };
    case "verification":
      return { id: e.value.id, reviewer: e.value.reviewer, verdict: e.value.verdict, reused: e.value.reused };
    case "closeout": {
      const v = e.value;
      return { verdict: v.verdict, reviewer: v.reviewer, ...v.kind && {
        kind: v.kind,
        integrity: v.integrity,
        delivery: v.delivery,
        verificationId: v.verificationId,
        current: v.verificationCurrent,
        issues: v.issues.map((i) => i.kind)
      } };
    }
  }
}
function createNativeTrace(directory, settings) {
  if (!isAbsolute(directory)) return;
  const traceId = randomUUID();
  const file = join(directory, traceId + ".json");
  const pstackVersion = createRequire(import.meta.url)("../package.json").version;
  const manifest = {
    schemaVersion: 1,
    traceId,
    pstackVersion,
    nodeVersion: process.version,
    startedAt: Date.now(),
    configDigest: digest(JSON.stringify(settings)),
    boundary: "plugin-instance",
    contextBoundary: "pstack-filter",
    hostEvidence: "reference"
  };
  const rows = [];
  const issues = /* @__PURE__ */ new Set();
  const cursors = /* @__PURE__ */ new Map();
  const turns = /* @__PURE__ */ new Set();
  const steps = /* @__PURE__ */ new Map();
  const pending = /* @__PURE__ */ new Map();
  const subscriptions = [];
  let closed = false, dropped = 0, bytes = 0, saturated = false;
  let timer;
  let writing = Promise.resolve();
  function capture(build) {
    if (closed) return;
    if (saturated) {
      dropped++;
      return;
    }
    try {
      const fact = build();
      if (!fact) return;
      const id = rows.length + 1;
      const row = JSON.stringify({ id, at: Date.now(), elapsedMs: performance.now() - origin, ...fact });
      bytes += Buffer.byteLength(row);
      if (bytes > 32 * 1024 * 1024) {
        saturated = true;
        issues.add("capture-buffer-full");
        dropped++;
      } else rows.push(row);
    } catch {
      issues.add("projection-error");
      dropped++;
    }
    if (!timer) {
      timer = setTimeout(() => {
        timer = void 0;
        void flush();
      }, 1500);
      timer.unref();
    }
  }
  const origin = performance.now();
  function flush() {
    writing = writing.then(async () => {
      const temp = file + ".tmp-" + randomUUID();
      try {
        const events = "[" + rows.join(",") + "]";
        const status = { closed, dropped, issues: [...issues], count: rows.length };
        const integrity = { ...status, digest: digest(JSON.stringify(manifest) + events + JSON.stringify(status)) };
        const json = '{"manifest":' + JSON.stringify(manifest) + ',"events":' + events + ',"integrity":' + JSON.stringify(integrity) + "}\n";
        await mkdir(directory, { recursive: true, mode: 448 });
        await writeFile(temp, json, { flag: "wx", mode: 384 });
        await rename(temp, file);
      } catch {
        issues.add("storage-error");
        await unlink(temp).catch(() => {
        });
      }
    });
    return writing;
  }
  function subscribe(name, project) {
    const ch = channel("pstack." + name);
    const listener = (value) => capture(() => project(value));
    ch.subscribe(listener);
    subscriptions.push(() => ch.unsubscribe(listener));
  }
  function pair(key, start) {
    if (start) {
      if (pending.has(key)) issues.add("duplicate-operation");
      pending.set(key, rows.length + 1);
      return;
    }
    const id = pending.get(key);
    pending.delete(key);
    if (!id) issues.add("unmatched-result");
    return id;
  }
  for (const name of ["dispatch", "receipt", "dispatch-failed"]) subscribe(name, (d) => {
    const cause = pair(JSON.stringify(["dispatch", d.session, d.goal, d.callId]), name === "dispatch");
    return {
      type: "pstack." + name,
      scope: { sessionId: d.session, goalId: d.goal, rpcId: d.rpcId, callId: d.callId },
      payload: name === "dispatch-failed" ? { at: d.at, accepted: false } : { at: d.at, tasks: d.tasks },
      ...cause && { causedBy: cause }
    };
  });
  subscribe("persist", ({ data, at }) => ({
    type: "pstack.persist",
    scope: { sessionId: data.coordinatorSessionId },
    payload: { at },
    snapshot: workspace(data)
  }));
  subscribe("capacity", ({ at, action, resource, id, limits, models, checks, waiting, cooldown }) => ({
    type: "pstack.capacity",
    scope: { resource, id },
    payload: { at, action, limits, models, checks, waiting, cooldown }
  }));
  return {
    file,
    flush,
    host(session, event) {
      capture(() => {
        const { type, seq, data, surfaceOp } = event;
        if (session.isOwnSeq?.(seq) === false) return;
        const prior = cursors.get(session.id);
        if (!Number.isSafeInteger(seq)) issues.add("missing-sequence");
        else {
          if (prior !== void 0 && seq !== prior + 1) issues.add("sequence-gap");
          cursors.set(session.id, seq);
        }
        if (!hostTypes.has(type)) return;
        if (type === "turn/start") turns.add(session.id);
        if (type === "turn/end") turns.delete(session.id);
        if (type === "step/start") steps.set(session.id, { turn: data.turn, step: data.step });
        if (type === "step/end" || type === "turn/end") steps.delete(session.id);
        const source = data.message?.source ?? data.source;
        const callId = source?.callId ?? data.callId;
        const replace = typeof surfaceOp === "object" && surfaceOp?.op === "replace";
        if ((type === "tool/call" || type === "tool/result") && !callId && !replace) issues.add("missing-call-id");
        const cause = !replace && callId && (type === "tool/call" || type === "tool/result") ? pair(JSON.stringify(["tool", session.id, callId]), type === "tool/call") : void 0;
        const usage = type === "compaction/summary" ? bucketsFromUsage(data.usage) : usageOfEvent(event);
        const reported = isRecord(data.usage) ? data.usage.totalTokens : void 0;
        const totalTokens = typeof reported === "number" ? reported : void 0;
        if (!usage && totalTokens === void 0 && ["assistant/message", "assistant/attempt", "compaction/summary"].includes(type))
          issues.add("missing-usage");
        const route = data.header?.config ?? data;
        const content = data.message?.content ?? data.content;
        const text = content?.filter((part) => part.type === "text" && "text" in part).map((part) => "text" in part ? part.text : "").join("");
        return {
          type: "host." + type,
          scope: {
            sessionId: session.id,
            parentSessionId: session.header?.parentSession,
            turn: data.turn,
            step: data.step,
            callId,
            rpcId: data.source?.rpcId
          },
          evidence: {
            hostEventSeq: seq,
            textDigest: text ? digest(text) : void 0,
            argumentsDigest: type === "tool/call" && typeof data.arguments === "string" ? digest(data.arguments) : void 0
          },
          ...cause && { causedBy: cause },
          payload: {
            name: data.name ?? data.source?.name,
            kind: data.source?.kind,
            childId: data.childId,
            model: source?.model ?? route.model,
            provider: source?.provider ?? route.provider,
            reason: data.reason?.kind,
            replace,
            usage: usage ?? void 0,
            totalTokens,
            failed: type === "tool/result" ? !!(data.isError || data.message?.isError || data.message?.content?.some((p) => p.type === "tool-result" && p.isError)) : void 0
          }
        };
      });
    },
    child(phase, info) {
      capture(() => {
        const cause = pair(JSON.stringify(["child", info.id, info.runId]), phase === "start");
        return {
          type: "host.subagent/" + phase,
          scope: { sessionId: info.id, parentSessionId: info.parentSessionId, runId: info.runId },
          payload: { reason: info.stopReason },
          ...cause && { causedBy: cause }
        };
      });
    },
    toolFailure(sessionId, callId, name, code) {
      capture(() => ({ type: "runtime.tool.failed", scope: { sessionId, callId }, payload: { name, code } }));
    },
    audit(session, event) {
      capture(() => ({
        type: "runtime." + event.kind,
        scope: { sessionId: session.id, runtimeTaskId: event.taskId },
        payload: auditPayload(event)
      }));
    },
    fileChange(taskId, proof) {
      capture(() => ({ type: "artifact.file.changed", scope: {
        runtimeTaskId: taskId,
        sessionId: proof.actor,
        callId: proof.callId,
        runId: proof.runId
      }, evidence: { path: proof.path, before: proof.beforeHash, after: proof.afterHash } }));
    },
    context(sessionId, before, after, tools, decisions) {
      capture(() => ({ type: "context.filtered", scope: { sessionId, ...steps.get(sessionId), afterHostSeq: cursors.get(sessionId) }, snapshot: {
        before: sections(before),
        after: sections(after),
        decisions: decisions?.map(({ name, action, reason }) => ({ name, action, reason })),
        tools: tools?.map((t) => t.name)
      } }));
    },
    async close() {
      if (!closed) {
        closed = true;
        clearTimeout(timer);
        for (const unsubscribe of subscriptions) unsubscribe();
        if (turns.size) issues.add("unfinished-turn");
        if (steps.size) issues.add("unfinished-step");
        if (pending.size) issues.add("unfinished-operation");
        await flush();
      } else await writing;
      return [...issues];
    }
  };
}
export {
  createNativeTrace
};
