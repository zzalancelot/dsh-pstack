// Generated from src/host by npm run build.
import { phaseOfUnit } from "./work-units.mjs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { unfinished } from "./workspace-state.mjs";
import { resourceStatus } from "./workspace-resources.mjs";
const clone = (value) => JSON.parse(JSON.stringify(value));
const BATCH_LIMIT = 32;
const MAX_RETRIES = 2;
function recovery(task) {
  if (task.status !== "failed" || task.retriedBy || task.dependencyFailure) return void 0;
  const remaining = Math.max(0, MAX_RETRIES - (task.retryCount ?? 0));
  return { remaining, action: remaining ? "inspect-before-retry" : "report-blocked", taskId: task.id };
}
function summary(task, detail = false) {
  const { id, status, sessionId, title, verdict, verificationId, error, retryOf, retriedBy, updatedAt, writeScopes, result, model, auditLog } = task;
  return clone({
    id,
    status,
    unitStatus: phaseOfUnit(task),
    memberId: task.memberId,
    generation: task.generation,
    queueSeq: task.queueSeq,
    goalId: task.goalId,
    revision: task.revision,
    mode: task.mode,
    phase: task.phase,
    role: task.role,
    sessionId,
    title: title?.slice(0, 120),
    verdict,
    model,
    retryOf,
    retriedBy,
    updatedAt,
    taskType: task.routing ? void 0 : task.taskType,
    routing: task.routing,
    executionStatus: task.status,
    reportVerdict: task.report?.verdict,
    ...task.continuesTaskId ? { continuesTaskId: task.continuesTaskId, priorRevision: task.priorRevision, recheckFiles: task.recheckFiles } : {},
    ...task.carried?.length ? { carried: task.carried } : {},
    ...detail && task.deliveryProof ? { deliveryProof: task.deliveryProof } : {},
    ...task.parallelId || task.checkpoint ? {
      job: task.parallelId,
      held: task.granted && unfinished(task) ? task.writeScopes : [],
      holdSlot: task.holdSlot,
      outputVersion: task.outputVersion,
      checkpoint: task.checkpoint,
      startedAt: task.startedAt,
      ...detail ? { timeline: task.timeline, activity: task.activity } : {}
    } : {},
    ...task.goalId && task.paused ? { paused: true } : {},
    ...task.goalId && task.blockers?.length ? { blockers: task.blockers } : {},
    outcome: verdict === "PARTIAL" && task.status === "completed" ? "partial" : verdict === "ISSUES" ? "issues" : task.status === "failed" ? "failed" : void 0,
    capabilities: task.capabilities,
    recovery: recovery(task),
    resource: resourceStatus(task),
    error: error?.slice(0, detail ? 700 : 180),
    ...detail ? { diagnostics: task.diagnostics, resourcePools: task.resourcePools, writeScopes, preemptiveFiles: task.preemptiveFiles, batchId: task.batchId, auditLog, verificationId, result: result?.slice(0, 1200) } : {}
  });
}
const snapshot = (tree, task) => task ? summary(task, true) : tree.data.tasks.map((item) => summary(item));
function allTasks(tree) {
  return tree ? [...tree.history.values(), ...tree.data.tasks] : [];
}
function lookup(tree, id) {
  return tree.history.get(id) ?? tree.data.tasks.find((task) => task.id === id);
}
function find(tree, id) {
  const task = lookup(tree, id);
  if (!task) throw new Error(`Unknown task: ${id}`);
  return task;
}
function recovered(tree, task) {
  let next = task;
  for (let n = 0; next?.retriedBy && n < MAX_RETRIES; n++) {
    const successor = lookup(tree, next.retriedBy);
    if (successor?.retryOf !== next.id) return false;
    next = successor;
    if (next?.status === "completed" && ["VERIFIED", "VERIFIED_WITH_DEGRADATION"].includes(next.verdict ?? "")) return true;
  }
  return false;
}
function batchAggregate(tree, batchId) {
  if (!batchId) return {
    batchId: null,
    status: "none",
    counts: { total: 0, completed: 0, failed: 0, cancelled: 0, unfinished: 0 },
    tasks: [],
    files: [],
    reviewScope: ""
  };
  const source = batchId === tree.data.activeBatchId ? tree.data.tasks : allTasks(tree);
  const tasks = source.filter((task) => task.batchId === batchId);
  const counts = {
    total: tasks.length,
    completed: tasks.filter((task) => task.status === "completed").length,
    failed: tasks.filter((task) => task.status === "failed" && !recovered(tree, task)).length,
    cancelled: tasks.filter((task) => task.status === "cancelled").length,
    unfinished: tasks.filter(unfinished).length
  };
  const files = [];
  for (const path of [...new Set(tasks.flatMap((task) => task.preemptiveFiles ?? []))]) {
    files.push({ path, tasks: tasks.filter((task) => task.preemptiveFiles?.includes(path)).map((task) => ({ id: task.id, status: task.status })) });
  }
  const modules = [...new Set(tasks.flatMap((task) => task.writeScopes ?? []))].join(", ");
  const preemptive = [...new Set(tasks.flatMap((task) => task.preemptiveFiles ?? []))].join(", ");
  const reviewScope = [
    `Intake ${batchId}: ${tasks.length} task(s) — ${counts.completed} completed, ${counts.failed} failed, ${counts.cancelled} cancelled.`,
    ...tasks.map((task) => `- ${task.id} ${task.title?.slice(0, 120)}: ${task.status}${task.verdict ? " " + task.verdict : ""}`),
    modules && `Modules: ${modules}.`,
    preemptive && `Preemptive files: ${preemptive}.`
  ].filter(Boolean).join("\n");
  return {
    batchId,
    status: counts.unfinished ? "open" : counts.failed || counts.cancelled ? "blocked" : "ready",
    counts,
    tasks: tasks.map((task) => summary(task)),
    files,
    reviewScope
  };
}
function checkCapacity(data) {
  if (data.tasks.filter((task) => task.batchId === data.activeBatchId).length >= BATCH_LIMIT) {
    throw new Error("An intake batch supports at most 32 tasks. Close the batch before creating another task.");
  }
}
function archivePath(tree, batchId) {
  if (!/^batch-\d+$/.test(batchId)) throw new Error("Invalid workspace batch id");
  return join(tree.cwd, ".pstack", "workspace-tasks", tree.session.id, batchId + ".json");
}
function remember(tree, task) {
  tree.history.set(task.id, task);
  if (task.sessionId) tree.archivedSessions.add(task.sessionId);
}
async function restoreBatches(tree, persist) {
  const { data } = tree;
  data.archivedBatches ??= [];
  if (!Array.isArray(data.archivedBatches)) throw new Error("Invalid workspace batch index");
  const seen = /* @__PURE__ */ new Set();
  for (const batchId of data.archivedBatches) {
    if (typeof batchId !== "string" || seen.has(batchId) || batchId === data.activeBatchId) throw new Error("Invalid workspace batch index");
    seen.add(batchId);
    const archive = JSON.parse(await readFile(archivePath(tree, batchId), "utf8"));
    if (archive.version !== 1 || archive.coordinatorSessionId !== tree.session.id || archive.batchId !== batchId || !Array.isArray(archive.tasks) || !archive.tasks.length || archive.tasks.length > BATCH_LIMIT) throw new Error("Invalid workspace batch archive");
    for (const task of archive.tasks) {
      if (task.batchId !== batchId || unfinished(task) || tree.history.has(task.id)) throw new Error("Invalid archived task");
      remember(tree, task);
    }
  }
  const inline = /* @__PURE__ */ new Map();
  const current = [];
  const ids = /* @__PURE__ */ new Set();
  for (const task of data.tasks) {
    if (ids.has(task.id)) throw new Error("Duplicate workspace task");
    ids.add(task.id);
    const original = tree.history.get(task.id);
    if (original) {
      if (task.batchId !== original.batchId || original.status !== "cancelled" || !["cancelling", "cancelled"].includes(task.status)) throw new Error("Duplicate workspace task");
      tree.history.delete(task.id);
    } else if (task.batchId && task.batchId !== data.activeBatchId) {
      if (seen.has(task.batchId) || unfinished(task)) throw new Error("Invalid closed workspace batch");
      const batch = inline.get(task.batchId) ?? [];
      batch.push(task);
      inline.set(task.batchId, batch);
      continue;
    }
    current.push(task);
  }
  for (const id of [...seen, ...inline.keys(), data.activeBatchId]) {
    if (id === null) continue;
    if (typeof id !== "string" || !/^batch-\d+$/.test(id)) throw new Error("Invalid workspace batch id");
    data.nextBatchId = Math.max(data.nextBatchId, Number(id.slice(6)) + 1);
  }
  if (!Number.isSafeInteger(data.nextBatchId)) throw new Error("Invalid workspace batch counter");
  if (!data.activeBatchId && current.some((task) => !task.batchId && !task.goalId)) data.activeBatchId = "batch-" + data.nextBatchId++;
  for (const task of current) if (!task.goalId) task.batchId ??= data.activeBatchId;
  if (current.filter((task) => task.batchId === data.activeBatchId).length > BATCH_LIMIT) throw new Error("Invalid workspace task store");
  for (const [batchId, tasks] of inline) {
    await writeArchive(tree, batchId, tasks, persist);
    data.archivedBatches.push(batchId);
    for (const task of tasks) remember(tree, task);
  }
  data.tasks = current;
  for (const task of allTasks(tree)) {
    const original = task.retryOf && tree.history.get(task.retryOf);
    if (original) original.retriedBy = task.id;
  }
  return inline.size > 0;
}
async function writeArchive(tree, batchId, tasks, persist) {
  if (!tasks.length || tasks.length > BATCH_LIMIT || tasks.some(unfinished)) throw new Error("Invalid closed workspace batch");
  await persist({ path: archivePath(tree, batchId), data: {
    version: 1,
    coordinatorSessionId: tree.session.id,
    batchId,
    tasks
  } });
}
async function manageBatch(tree, args, { observeAll, save, persist }) {
  const { activeBatchId, archivedBatches } = tree.data;
  if (args.action === "history") {
    const offset = args.offset ?? 0;
    const ids = archivedBatches.slice().reverse().slice(offset, offset + BATCH_LIMIT);
    return { batchIds: ids, nextOffset: offset + ids.length < archivedBatches.length ? offset + ids.length : null };
  }
  if (!["status", "close"].includes(args.action)) throw new Error("Expected status, history or close");
  const batchId = args.batchId ?? activeBatchId;
  if (batchId !== activeBatchId) {
    if (!batchId || !archivedBatches.includes(batchId)) throw new Error(`Unknown batch: ${batchId}`);
    if (args.action === "close") throw new Error("Only the active batch can be closed");
    return batchAggregate(tree, batchId);
  }
  if (batchId) await observeAll(tree);
  const aggregate = batchAggregate(tree, batchId);
  if (!batchId || args.action === "status") return aggregate;
  const tasks = tree.data.tasks.filter((task) => task.batchId === batchId);
  const pending = tasks.filter(unfinished).map((task) => task.id);
  if (pending.length) throw new Error(`Intake batch ${batchId} is still running: ${pending.join(", ")}`);
  await writeArchive(tree, batchId, tasks, persist);
  const data = {
    ...tree.data,
    activeBatchId: null,
    archivedBatches: [...archivedBatches, batchId],
    tasks: tree.data.tasks.filter((task) => task.batchId !== batchId)
  };
  await save({ ...tree, data });
  tree.data = data;
  for (const task of tasks) remember(tree, task);
  return aggregate;
}
export {
  allTasks,
  checkCapacity,
  find,
  manageBatch,
  recovered,
  recovery,
  restoreBatches,
  snapshot,
  summary
};
