// Generated from src/host by npm run build.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord, isSessionId } from "../shared/contracts.mjs";
function validLease(value) {
  return isRecord(value) && typeof value.leaseId === "string" && !!value.leaseId && Array.isArray(value.resources) && value.resources.length > 0 && value.resources.every((unit) => isRecord(unit) && typeof unit.name === "string" && typeof unit.id === "string" && !!unit.id);
}
function leaseIndex() {
  const directories = /* @__PURE__ */ new Map();
  const scans = /* @__PURE__ */ new Map();
  function directory(cwd) {
    let entries = directories.get(cwd);
    if (!entries) directories.set(cwd, entries = /* @__PURE__ */ new Map());
    return entries;
  }
  async function scan(cwd) {
    const path = join(cwd, ".pstack", "workspace-tasks");
    const entries = directory(cwd);
    const unseen = /* @__PURE__ */ new Map();
    for (const file of await readdir(path, { withFileTypes: true })) {
      if (!file.name.endsWith(".json")) continue;
      const id = file.name.slice(0, -5);
      if (!isSessionId(id) || entries.has(id)) continue;
      if (!file.isFile()) throw new Error("Unexpected workspace task store");
      const data = JSON.parse(await readFile(join(path, file.name), "utf8"));
      if (!isRecord(data) || data.version !== 1 || data.coordinatorSessionId !== id || !Array.isArray(data.tasks)) {
        throw new Error("Invalid workspace task store");
      }
      const units = /* @__PURE__ */ new Set();
      for (const task of data.tasks) {
        if (!isRecord(task)) throw new Error("Invalid persisted task");
        const lease = task.resourceLease;
        if (lease == null) continue;
        if (!validLease(lease)) throw new Error("Invalid resource lease");
        for (const unit of lease.resources) units.add(unit.id);
      }
      if (units.size) unseen.set(id, units);
    }
    for (const [id, units] of unseen) if (!entries.has(id)) entries.set(id, units);
  }
  function recover(cwd) {
    const pending = scans.get(cwd);
    if (pending) return pending;
    const operation = scan(cwd).catch((error) => {
      scans.delete(cwd);
      throw error;
    });
    scans.set(cwd, operation);
    return operation;
  }
  function publish(tree, tasks) {
    const peers = directory(tree.cwd);
    const before = peers.get(tree.session.id);
    const after = new Set(tasks.flatMap((task) => task.resourceLease?.resources.map((item) => item.id) ?? []));
    peers.set(tree.session.id, after);
    return before && [...before].some((id) => !after.has(id));
  }
  function exclusive(tree, task) {
    const lease = task.resourceLease;
    if (!lease) return false;
    for (const [owner, units] of directory(tree.cwd)) {
      if (owner !== tree.session.id && lease.resources.some((item) => units.has(item.id))) return false;
    }
    return true;
  }
  return { recover, publish, exclusive, directory };
}
export {
  leaseIndex,
  validLease
};
