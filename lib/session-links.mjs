// Generated from src/host by npm run build.
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isRecord, isSessionId } from "../shared/contracts.mjs";
async function attachWorkerSession(registry, parentId, childId, cwd) {
  const workspace = registry?.list().find((item) => item.sessionIds.includes(parentId));
  if (!workspace || workspace.path !== cwd && workspace.path !== await realpath(cwd)) return;
  await workspace.attachSession(childId);
}
async function sessionLinks(records) {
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
      try {
        const handle = await open(join(dir, file.name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.size > 1024 * 1024) continue;
          const data = JSON.parse(await handle.readFile("utf8"));
          if (!isRecord(data) || data.sessionId !== id || data.cwd !== cwd || typeof data.taskId !== "string") continue;
          const parent = data.coordinatorSessionId;
          if (isSessionId(parent) && parent !== id && ids.has(parent)) parents.set(id, parent);
        } finally {
          await handle.close();
        }
      } catch {
      }
    }
  }
  return [...parents].filter(([, parent]) => !parents.has(parent)).map(([sessionId, parentSessionId]) => ({ sessionId, parentSessionId }));
}
export {
  attachWorkerSession,
  sessionLinks
};
