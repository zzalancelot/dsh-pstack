// Generated from src/host by npm run build.
import { defaultRoot, atomicRun, runDirectory, storedRecording, clearStoredRuns, prune } from "./ledger-storage.mjs";
import { applyUsageEvent, createUsageAccumulator } from "./session-usage.mjs";
import { effort, id, observe, snapshot, sumTokens } from "./ledger-events.mjs";
import { readCliUsage } from "../shared/models.mjs";
import { isRecord } from "../shared/contracts.mjs";
import { atomicRun as atomicRun2, readRunLedger, runDirectory as runDirectory2 } from "./ledger-storage.mjs";
import { sumTokens as sumTokens2 } from "./ledger-events.mjs";
function createRunLedger({
  root: base = process.env.PSTACK_RUNS_ROOT,
  keep = Number(process.env.PSTACK_RUNS_KEEP)
} = {}) {
  const active = !process.env.NODE_TEST_CONTEXT || !!base;
  const root = base || defaultRoot();
  const runs = /* @__PURE__ */ new Map(), live = /* @__PURE__ */ new Map(), dirty = /* @__PURE__ */ new Set();
  const limit = Number.isSafeInteger(keep) && keep > 0 ? keep : 30;
  let flushing = null;
  async function drain() {
    while (dirty.size) {
      const [run] = dirty;
      if (!run) break;
      dirty.delete(run);
      if ("clear" in run) {
        try {
          run.resolve(await clearStoredRuns(root));
        } catch (error) {
          run.reject(error);
        }
        continue;
      }
      try {
        await atomicRun(run.dir, snapshot(run));
        await prune(run.dir, limit, run.taskId);
      } catch {
        run.issues.add("storage-error");
      }
    }
  }
  function save(run) {
    if (!run || "cleared" in run && run.cleared) return;
    dirty.add(run);
    flushing ??= new Promise((resolve) => setImmediate(resolve)).then(drain).finally(() => {
      flushing = null;
      if (dirty.size) save(dirty.values().next().value);
    });
  }
  function attach(run, sessionId, parent, role, session, resume) {
    const row = resume ?? {
      id: id(sessionId),
      parentSession: parent ? id(parent) : null,
      role,
      preset: id(session?.header?.agentPreset),
      taskId: run.taskId,
      status: "running",
      calls: [],
      tools: [],
      skills: [],
      retries: [],
      ends: [],
      verification: [],
      closeout: []
    };
    const state = {
      run,
      row,
      issues: run.issues,
      fold: createUsageAccumulator(),
      pending: /* @__PURE__ */ new Map(),
      seq: -1,
      effort: "unknown"
    };
    if (resume) resume.status = "running";
    else run.sessions.push(row);
    live.set(sessionId, state);
    save(run);
    return state;
  }
  function restoreWorkers(rootSession, cwd, tasks) {
    const dir = runDirectory(cwd, root);
    for (const task of tasks) {
      const key = task.coordinatorTaskId;
      if (!key || ["completed", "cancelled", "failed"].includes(task.status)) continue;
      const run = runs.get(key) ?? storedRecording(dir, key, rootSession);
      if (!run || run.dir !== dir || run.rootSession !== rootSession || run.cleared) continue;
      runs.set(key, run);
      if (!task.sessionId || live.has(task.sessionId)) continue;
      const row = run.sessions.find((r) => r.role === "worker" && r.taskId === task.id && r.id === task.sessionId);
      if (!row) continue;
      const status = row.status;
      const state = attach(run, task.sessionId, rootSession, "worker", void 0, row);
      row.status = status;
      state.seq = row.lastSeq ?? -1;
    }
    workers(tasks.filter((task) => {
      const run = task.coordinatorTaskId && runs.get(task.coordinatorTaskId);
      return run && run.dir === dir && run.rootSession === rootSession && !run.cleared;
    }));
  }
  function start(session, cwd, taskId, sources, summaryOf) {
    const current = live.get(session.id);
    if (current?.row.role === "worker") {
      current.row.runtimeTaskId = id(taskId);
      save(current.run);
      return;
    }
    if (current?.row.status === "running") {
      current.row.status = "superseded";
      current.run.issues.add("superseded");
      save(current.run);
    }
    const dir = runDirectory(cwd, root);
    const prior = summaryOf ? runs.get(summaryOf) ?? storedRecording(dir, summaryOf, session.id) : void 0;
    const resume = prior?.rootSession === id(session.id) && prior.dir === dir ? prior.sessions.find((row) => row.role === "root" && row.status !== "running") : void 0;
    const run = prior && resume ? prior : {
      taskId,
      rootSession: id(session.id),
      started: Date.now(),
      dir,
      sessions: [],
      workers: [],
      catalog: /* @__PURE__ */ new Set(),
      issues: /* @__PURE__ */ new Set()
    };
    if (summaryOf && !resume) run.issues.add("missing-dispatch");
    runs.set(run.taskId, run);
    const state = attach(run, session.id, null, "root", session, resume);
    for (const source of sources)
      if (source?.kind === "skill-invocation") {
        state.row.skills.push({ kind: "invoke", name: id(source.name) });
      }
    const events = session.snapshotEvents?.();
    if (!events) run.issues.add("missing-log");
    else {
      state.seq = Number.isSafeInteger(events.at(-1)?.seq) ? events.at(-1)?.seq ?? -1 : -1;
      const hint = events.findLast((e) => ["request/header", "request/context", "model/selection"].includes(e.type));
      if (hint) {
        applyUsageEvent(state.fold, hint);
        state.effort = effort(hint.data?.header?.config ?? hint.data);
      }
    }
    const history = [...runs.values()].filter((item) => item.dir === run.dir);
    for (const old of history.slice(0, -limit)) {
      if (old.sessions.some((row) => row.status === "running") && !old.issues.has("disposed")) continue;
      if (old.workers.some((worker) => !["completed", "cancelled", "failed"].includes(worker.status ?? ""))) continue;
      runs.delete(old.taskId);
      for (const [key, value] of live) if (value.run === old) live.delete(key);
    }
  }
  function child(info, sessions) {
    const parent = live.get(info.parentSessionId);
    if (!parent || parent.row.role === "root" && parent.row.status !== "running" && !parent.run.catalog.has(id(info.id)))
      return;
    const session = sessions.get(info.id);
    const prior = live.get(info.id);
    if (prior?.row.runId && prior.row.runId === info.runId) return;
    const state = prior?.run === parent.run && !prior.row.runId ? prior : attach(parent.run, info.id, info.parentSessionId, "subagent", session);
    state.seq = prior?.seq ?? -1;
    state.row.runId = id(info.runId);
    save(parent.run);
    state.row.preset = id(session?.header?.agentPreset);
    state.row.batchId = parent.row.batchId;
    state.row.taskId = parent.row.taskId;
    const events = session?.snapshotEvents?.();
    if (!events) state.issues.add("missing-log");
    for (const event2 of events ?? []) {
      if (session?.isOwnSeq?.(event2.seq) === false || event2.seq < (session?.inheritedEventCount ?? 0)) {
        state.fold.inherited = Infinity;
        applyUsageEvent(state.fold, event2);
        state.fold.inherited = 0;
      } else observe(state, event2);
    }
  }
  function end(info) {
    const state = live.get(info.id);
    if (state && state.row.runId === info.runId && info.stopReason) {
      state.row.status = id(info.stopReason);
      save(state.run);
    }
  }
  function workers(tasks) {
    for (const task of tasks) {
      if (!task.coordinatorTaskId) continue;
      const run = runs.get(task.coordinatorTaskId);
      if (!run) continue;
      let worker = run.workers.find((item) => item.taskId === task.id);
      if (!worker) {
        worker = { taskId: id(task.id), batchId: id(task.batchId), retryOf: task.retryOf && id(task.retryOf) };
        run.workers.push(worker);
      }
      const checks = task.checks ?? [];
      const metrics = {
        checks: checks.length,
        passed: checks.filter((c) => c.passed).length,
        checkMs: checks.reduce((ms, c) => ms + (c.durationMs ?? 0), 0),
        retries: Number(!!task.retryOf),
        blocked: Number(task.verdict === "BLOCKED")
      };
      if (worker.status === task.status && worker.sessionId === task.sessionId && JSON.stringify(worker.metrics) === JSON.stringify(metrics))
        continue;
      worker.metrics = metrics;
      worker.status = id(task.status);
      if (task.sessionId && !worker.sessionId) {
        worker.sessionId = id(task.sessionId);
        const state = attach(run, task.sessionId, run.rootSession, "worker");
        Object.assign(state.row, { taskId: worker.taskId, batchId: worker.batchId });
      }
      save(run);
    }
  }
  function event(session, event2) {
    let state = live.get(session.id);
    if (!state && session.header?.origin === "subagent") {
      const parent = session.header.parentSession ? live.get(session.header.parentSession) : void 0;
      if (parent?.run.catalog.has(id(session.id))) {
        state = attach(parent.run, session.id, parent.row.id, "subagent", session);
        state.row.batchId = parent.row.batchId;
        state.row.taskId = parent.row.taskId;
      }
    }
    if (!state || session?.isOwnSeq?.(event2.seq) === false || event2.seq < (session?.inheritedEventCount ?? 0)) return;
    if (state.row.role === "root" && state.row.status !== "running") return;
    state.row.preset = id(session.header?.agentPreset);
    observe(state, event2);
    if ([
      "assistant/message",
      "assistant/attempt",
      "turn/end",
      "tool/call",
      "tool/result",
      "llm/retry-started",
      "skill/load",
      "skill/loaded",
      "user/message",
      "subagent/catalog"
    ].includes(event2.type))
      save(state.run);
  }
  function outcome(session, kind, value) {
    const state = live.get(session.id);
    if (!state) return;
    if (kind === "verification" && isRecord(value)) {
      const usage = readCliUsage(value.cliModel);
      if (usage) (state.row.cliReviews ??= []).push({ ...usage, reused: value.reused === true });
    }
    state.row[kind].push(id(isRecord(value) ? value.verdict : void 0));
    save(state.run);
  }
  function dispose(session) {
    const state = live.get(session.id);
    if (state?.row.status === "running") {
      state.issues.add("disposed");
      save(state.run);
    }
    live.delete(session.id);
  }
  const safe = (fn) => (...args) => {
    if (active) {
      try {
        fn(...args);
      } catch {
        const first = args[0];
        const state = isRecord(first) && typeof first.id === "string" ? live.get(first.id) : void 0;
        if (state) {
          state.issues.add("invalid-event");
          save(state.run);
        }
      }
    }
  };
  return {
    start: safe(start),
    needsEntry: (session) => active && live.get(session.id)?.row.status !== "running",
    child: safe(child),
    end: safe(end),
    event: safe(event),
    workers: safe(workers),
    restoreWorkers: safe(restoreWorkers),
    outcome: safe(outcome),
    dispose: safe(dispose),
    usage(taskId) {
      const run = runs.get(taskId);
      if (!run) return;
      const buckets = {};
      for (const row of run.sessions) {
        const key = row.role === "root" ? "intake" : row.taskId;
        const tokens = sumTokens(row.calls);
        if (tokens) buckets[key] = (buckets[key] ?? 0) + tokens.total;
      }
      return {
        buckets,
        total: sumTokens(run.sessions.flatMap((row) => row.calls))?.total,
        incomplete: run.sessions.some((row) => !row.calls.length || row.calls.some((c) => !c.tokens)) || !!run.issues.size
      };
    },
    clear() {
      if (!active) throw Error("Ledger unavailable");
      for (const run of runs.values()) run.cleared = true;
      for (const row of live.values()) row.run.cleared = true;
      return new Promise(
        (resolve, reject) => save({ clear: true, resolve, reject })
      );
    },
    async flush() {
      while (flushing) await flushing;
    },
    async shutdown() {
      for (const key of live.keys()) dispose({ id: key });
      let timer;
      try {
        await Promise.race([
          this.flush(),
          new Promise((resolve) => {
            timer = setTimeout(resolve, 500);
          })
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
  };
}
export {
  atomicRun2 as atomicRun,
  createRunLedger,
  readRunLedger,
  runDirectory2 as runDirectory,
  sumTokens2 as sumTokens
};
