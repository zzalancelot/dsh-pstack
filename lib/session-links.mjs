// Generated from src/host by npm run build.
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isRecord, isSessionId } from "../shared/contracts.mjs";
import { isTaskStatus, TERMINAL } from "./workspace-state.mjs";
async function attachWorkerSession(registry, parentId, childId, cwd) {
  const workspace = registry?.list().find((item) => item.sessionIds.includes(parentId));
  if (!registry || !workspace) return;
  const directory = workspace.defaultEnvironmentId === void 0 ? workspace.path : registry.environments?.mainDirectory(workspace.defaultEnvironmentId);
  if (!directory) return;
  if (directory !== cwd && directory !== await realpath(cwd)) return;
  await workspace.attachSession(childId);
}
async function readRecord(file, limit) {
  try {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > limit) return;
      const data = JSON.parse(await handle.readFile("utf8"));
      if (isRecord(data)) return data;
    } finally {
      await handle.close();
    }
  } catch {
  }
  return void 0;
}
async function assignments(records) {
  const directories = /* @__PURE__ */ new Map();
  for (const record of records) {
    if (!isRecord(record) || !isRecord(record.header)) continue;
    const { id, cwd, origin } = record.header;
    if (!isSessionId(id) || typeof cwd !== "string" || !isAbsolute(cwd) || origin === "subagent" || origin === "side") continue;
    let ids = directories.get(cwd);
    if (!ids) directories.set(cwd, ids = /* @__PURE__ */ new Set());
    ids.add(id);
  }
  const parents = /* @__PURE__ */ new Map();
  for (const [cwd, ids] of directories) {
    if (ids.size < 2) continue;
    const root = join(cwd, ".pstack"), dir = join(root, "task-sessions");
    let names;
    try {
      if (!(await lstat(root)).isDirectory() || !(await lstat(dir)).isDirectory()) continue;
      names = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const file of names) {
      if (!file.isFile() || !file.name.endsWith(".json")) continue;
      const id = file.name.slice(0, -5);
      if (!ids.has(id)) continue;
      const data = await readRecord(join(dir, file.name), 1024 * 1024);
      if (!data || data.sessionId !== id || data.cwd !== cwd || typeof data.taskId !== "string") continue;
      const parentSessionId = data.coordinatorSessionId;
      if (isSessionId(parentSessionId) && parentSessionId !== id && ids.has(parentSessionId)) {
        parents.set(id, { parentSessionId, taskId: data.taskId, cwd });
      }
    }
  }
  return [...parents].filter(([, job]) => !parents.has(job.parentSessionId));
}
async function sessionLinks(records) {
  return (await assignments(records)).map(([sessionId, { parentSessionId }]) => ({ sessionId, parentSessionId }));
}
async function finishedTasks(cwd, parent) {
  const dir = join(cwd, ".pstack", "workspace-tasks");
  const tasks = /* @__PURE__ */ new Map();
  if (!(await lstat(dir).catch(() => null))?.isDirectory()) return tasks;
  const limit = 32 * 1024 * 1024;
  const index = await readRecord(join(dir, parent + ".json"), limit);
  if (index?.version !== 1 || index.coordinatorSessionId !== parent || !Array.isArray(index.tasks)) return tasks;
  const busy = /* @__PURE__ */ new Set();
  for (const task of index.tasks) {
    if (isRecord(task) && isSessionId(task.sessionId) && (!isTaskStatus(task.status) || !TERMINAL.has(task.status))) {
      busy.add(task.sessionId);
    }
  }
  function collect(rows, batch) {
    for (const task of rows) {
      if (!isRecord(task) || typeof task.id !== "string" || !isSessionId(task.sessionId) || busy.has(task.sessionId) || batch && task.batchId !== batch || !isTaskStatus(task.status) || !TERMINAL.has(task.status)) continue;
      tasks.set(task.id, task.sessionId);
    }
  }
  collect(index.tasks);
  if (!Array.isArray(index.archivedBatches) || !index.archivedBatches.length || !(await lstat(join(dir, parent)).catch(() => null))?.isDirectory()) return tasks;
  for (const batch of index.archivedBatches) {
    if (typeof batch !== "string" || !/^batch-\d+$/.test(batch)) continue;
    const data = await readRecord(join(dir, parent, batch + ".json"), limit);
    if (data?.version === 1 && data.coordinatorSessionId === parent && data.batchId === batch && Array.isArray(data.tasks)) collect(data.tasks, batch);
  }
  return tasks;
}
async function archiveCandidates(records, archived) {
  const candidates = [];
  const checked = /* @__PURE__ */ new Map();
  for (const [sessionId, { parentSessionId, taskId, cwd }] of await assignments(records)) {
    if (!archived.has(parentSessionId) || archived.has(sessionId)) continue;
    let tasks = checked.get(parentSessionId);
    if (!tasks) checked.set(parentSessionId, tasks = await finishedTasks(cwd, parentSessionId));
    if (tasks.get(taskId) === sessionId) candidates.push({ sessionId, parentSessionId });
  }
  return candidates;
}
export {
  archiveCandidates,
  attachWorkerSession,
  sessionLinks
};
