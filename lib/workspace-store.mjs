// Generated from src/host by npm run build.
import { randomUUID } from "node:crypto";
import { unlinkSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { isRecord, isWorkerMode } from "../shared/contracts.mjs";
import { validLease } from "./workspace-leases.mjs";
import { isTaskStatus } from "./workspace-state.mjs";
function isWorkspace(data, id) {
  return isRecord(data) && data.version === 1 && data.coordinatorSessionId === id && typeof data.enabled === "boolean" && (data.team === void 0 || isRecord(data.team) && typeof data.team.id === "string" && typeof data.team.enabled === "boolean" && Number.isSafeInteger(data.team.nextSeq) && Array.isArray(data.team.members) && data.team.members.every((m) => isRecord(m) && typeof m.id === "string" && Number.isSafeInteger(m.generation))) && Array.isArray(data.tasks) && data.tasks.every((task) => isRecord(task) && typeof task.id === "string" && isTaskStatus(task.status) && (task.resourceLease == null || validLease(task.resourceLease)) && (task.mode === void 0 || isWorkerMode(task.mode))) && typeof data.nextId === "number" && Number.isSafeInteger(data.nextId) && data.nextId >= 1;
}
async function prepare(tree) {
  await mkdir(dirname(tree.path), { recursive: true });
  const temporary = `${tree.path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(tree.data, null, 2) + "\n", { mode: 384 });
    return temporary;
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {
    }
    throw error;
  }
}
async function persist(tree) {
  const temporary = await prepare(tree);
  try {
    await rename(temporary, tree.path);
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {
    }
    throw error;
  }
}
export {
  isWorkspace,
  persist,
  prepare
};
