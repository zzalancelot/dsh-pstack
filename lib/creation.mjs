// Generated from src/host by npm run build.
import { scopeRejected } from "./worker-recovery.mjs";
import { writers } from "./write-tools.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { taskEvents } from "./workspace-state.mjs";
import { projectFingerprint } from "./project-checks.mjs";
import { safePath, scopes } from "./workspace-scopes.mjs";
function freshTarget(task, cwd, args, name) {
  const file = args.file_path ?? args.path;
  if (name !== "write" || typeof file !== "string" || !file || task.role !== "worker" || task.parentReadOnly || task.report || task.paused || task.park || task.checkpoint || task.replan || task.approvalId || task.resourceLease || task.routing === "pending" || task.finalAttempt || task.stopReason || task.contractTask || task.businessReview || task.outputFile && task.outputFile !== file || task.inputs?.some((i) => i.file === file) || [args.path, args.file_path].some((v) => v !== void 0 && v !== file) || file !== file.normalize("NFC") || /[\\:\x00-\x1f]/.test(file)) return;
  if (task.writeScopes.some((s) => !task.createOnly?.includes(s)) || task.readFiles?.some((path) => path.toLowerCase() === file.toLowerCase())) return;
  const parts = file.split("/");
  let dir = cwd;
  for (const part of parts) {
    if (!part || part.startsWith(".") || part !== part.trim()) return;
    const path = join(dir, part);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && (!stat.isDirectory() || !readdirSync(dir).includes(part))) return;
    dir = path;
  }
  return lstatSync(dir, { throwIfNoEntry: false }) ? void 0 : file;
}
const creating = new AsyncLocalStorage();
function installCreationGuard(ctx) {
  ctx.on("fs/write-intent", async (_target, actor, next) => {
    const expected = await next();
    const state = creating.getStore();
    if (!state) return expected;
    const call = state.exec;
    if (call.agent !== actor.agent || call.callId !== actor.callId || expected && expected.kind !== "createIfAbsent")
      throw Error("[PSTACK_CREATE_CONFLICT] Read the winner and register before modifying.");
    state.guarded = true;
    return { kind: "createIfAbsent" };
  }, { prepend: true });
}
function createNative(exec, next) {
  const state = { exec, guarded: false };
  return creating.run(state, async () => {
    const result = await next();
    if (!state.guarded) throw Error("[PSTACK_CREATE_CONFLICT] Native guarded creation unavailable");
    return result;
  });
}
async function createdVersion(cwd, task, file) {
  if (!safePath(cwd, file)) return;
  const files = [];
  await projectFingerprint(cwd, task.auditLog, [file], files);
  return new Map(files).get(file);
}
async function creationIssue(cwd, task, session) {
  const pending = /* @__PURE__ */ new Map(), refused = /* @__PURE__ */ new Set();
  const unknown = "Unconfirmed write. Verify the target and host receipt before reporting.";
  for (const { type, data, surfaceOp } of taskEvents(session, task)) {
    if (surfaceOp?.op === "replace") continue;
    if (type === "tool/call" && writers.has(data.name ?? "") && data.callId) {
      try {
        const args = JSON.parse(data.arguments ?? "");
        const path2 = args.file_path ?? args.path;
        if (typeof path2 === "string") {
          if (args.path !== void 0 && args.file_path !== void 0 && args.path !== args.file_path) return unknown;
          pending.set(data.callId, path2);
        }
      } catch {
      }
    }
    if (type !== "tool/result") continue;
    const msg = data.message, id = msg?.toolCallId ?? msg?.source?.callId ?? data.callId;
    if (!id || !pending.has(id)) continue;
    const path = pending.get(id);
    pending.delete(id);
    const denied = scopeRejected(data);
    if (!denied && (msg?.isError !== false || msg.content?.some((p) => p.isError))) return unknown;
    if (!denied && !refused.size) continue;
    let target;
    try {
      target = scopes([path])[0];
    } catch {
      return unknown;
    }
    if (denied) {
      refused.add(target);
      continue;
    }
    if (task.granted && task.writeScopes.some((s) => target === s || target.startsWith(s + "/")) && safePath(cwd, target))
      refused.delete(target);
  }
  if (pending.size || refused.size) return unknown;
  for (const file of task.createOnly ?? []) {
    const version = task.createdFiles?.find((item) => item.file === file)?.version;
    if (!version || version !== await createdVersion(cwd, task, file))
      return "Creation unconfirmed or changed. Read the target and register before updating.";
  }
  return void 0;
}
export {
  createNative,
  createdVersion,
  creationIssue,
  freshTarget,
  installCreationGuard
};
