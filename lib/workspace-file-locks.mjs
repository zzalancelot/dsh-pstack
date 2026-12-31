// Generated from src/host by npm run build.
import { setTimeout as delay } from "node:timers/promises";
import { LIVE, unfinished } from "./workspace-state.mjs";
function overlaps(a = [], b = []) {
  const paths = (list) => list.map((path) => path.normalize("NFC").toLowerCase() + "/");
  return !a.length || !b.length || paths(a).some((x) => paths(b).some((y) => x.startsWith(y) || y.startsWith(x)));
}
function scopedConflict(a, b) {
  if (a.routing === "native" || b.routing === "native") return true;
  const writes = (task) => !task.goalId || !!task.writeScopes?.length;
  const scopes = (task) => task.goalId ? task.writeScopes ?? [] : task.writeScopes?.length ? task.writeScopes : [];
  return !!(writes(a) && writes(b) && overlaps(scopes(a), scopes(b)) || a.readFiles?.length && writes(b) && overlaps(a.readFiles, scopes(b)) || writes(a) && b.readFiles?.length && overlaps(scopes(a), b.readFiles));
}
function hasScopeBarrier(task) {
  return Boolean(
    task?.goalId && task.role !== "acceptance" && unfinished(task) && !task.granted && !task.paused && !task.approvalId && !task.replan && task.plan && (task.status === "parked" && task.phase === "resources" || task.park === "resources") && Number.isFinite(task.waitingSince) && (task.writeScopes?.length > 0 || !!task.readFiles?.length)
  );
}
function conflicts(a, b) {
  if (a.space && b.space && a.space.id !== b.space.id) return false;
  if (a.goalId) return !!a.granted && scopedConflict(a, b);
  if (!overlaps(a.writeScopes, b.writeScopes)) return false;
  const aFiles = new Set(a.preemptiveFiles ?? []);
  const bFiles = new Set(b.preemptiveFiles ?? []);
  const aScopes = a.writeScopes ?? [];
  const bScopes = b.writeScopes ?? [];
  if (!aScopes.length || !bScopes.length) return true;
  for (const sa of aScopes) for (const sb of bScopes) {
    if (!overlaps([sa], [sb])) continue;
    if (sa !== sb || !aFiles.has(sa) || !bFiles.has(sb)) return true;
  }
  return false;
}
let nextWaitOrder = 1;
function clearScopeWait(task) {
  delete task.waitingSince;
  delete task.waitOrder;
}
function precedes(a, b) {
  const ta = a.waitingSince ?? Infinity, tb = b.waitingSince ?? Infinity;
  if (ta !== tb) return ta < tb;
  const oa = a.waitOrder ?? Infinity, ob = b.waitOrder ?? Infinity;
  if (oa !== ob) return oa < ob;
  return String(a.sessionId ?? a.id).localeCompare(String(b.sessionId ?? b.id)) < 0;
}
function markScopeWait(task) {
  task.waitingSince = Date.now();
  task.waitOrder = nextWaitOrder++;
}
class FileLockManager {
  constructor(tasks, wake) {
    this.tasks = tasks;
    this.wake = wake;
  }
  requests = /* @__PURE__ */ new Set();
  leases = /* @__PURE__ */ new Map();
  // Only publish after the store commit. Deleting resourceLease on a live
  // task is provisional until the save succeeds, including on cancellation.
  publishLeases(sessionId, owners) {
    const prior = this.leases.get(sessionId);
    if (owners.size) this.leases.set(sessionId, owners);
    else this.leases.delete(sessionId);
    if (prior && [...prior.keys()].some((path) => !owners.has(path))) this.wake();
  }
  enqueue(kind, writeScopes, sessionId, owner) {
    const request = {
      kind,
      writeScopes,
      sessionId,
      id: owner?.id ?? "foreground",
      owner,
      waiting: true,
      waitingSince: Date.now(),
      waitOrder: nextWaitOrder++
    };
    this.requests.add(request);
    return request;
  }
  release(request) {
    if (this.requests.delete(request)) this.wake();
  }
  liteWait(sessionId) {
    for (const request of this.requests) {
      if (request.kind === "lite" && request.waiting && request.sessionId === sessionId)
        return { file: request.writeScopes[0], seconds: Math.max(0, Math.floor((Date.now() - request.waitingSince) / 1e3)) };
    }
    return void 0;
  }
  // Never stop a holder from finishing. Priority orders only ungranted
  // requests. An acceptance reservation protects a completed delivery.
  ticketBlocks(scope, applicant, held = false) {
    for (const owners of this.leases.values()) {
      for (const [path, owner] of owners) {
        if (scopedConflict(scope, { writeScopes: [path] })) return owner;
      }
    }
    for (const other of this.requests) {
      if (other === applicant || !scopedConflict(scope, other)) continue;
      if (other.waiting) {
        if (held) continue;
        const lite = applicant && "kind" in applicant && applicant.kind === "lite";
        if (other.kind !== "lite" && (lite || applicant && "role" in applicant && applicant.role === "acceptance")) continue;
        if (other.kind === "lite" === !!lite && applicant && !precedes(other, applicant)) continue;
      }
      return other.id;
    }
    return void 0;
  }
  // A legacy task may be running without owning its deferred files. Use
  // only committed leases here, including during a release that might roll back.
  activeScope(task) {
    if (!unfinished(task) || !(task.goalId ? task.granted : LIVE.has(task.status))) return;
    if (task.goalId || !task.preemptiveFiles?.length || !task.writeScopes.length) return task;
    const writeScopes = task.writeScopes.filter((path) => !task.preemptiveFiles?.includes(path));
    return writeScopes.length ? { writeScopes } : void 0;
  }
  blockers(scope, peers, applicant, held = false) {
    const prior = this.ticketBlocks(scope, applicant, held);
    const blocked = prior ? [prior] : [];
    const request = applicant && "kind" in applicant ? applicant : void 0;
    const task = applicant && !("kind" in applicant) ? applicant : request?.owner;
    const retained = request?.kind === "lease" && task ? this.activeScope(task) : void 0;
    for (const peer of peers) {
      if (peer === task || !unfinished(peer)) continue;
      if (task?.space && peer.space && task.space.id !== peer.space.id) continue;
      const active = this.activeScope(peer);
      const barrier = !held && request?.kind !== "lite" && task?.role !== "acceptance" && hasScopeBarrier(peer) && (!applicant || precedes(peer, applicant)) && !(retained && scopedConflict(retained, peer));
      if (active && scopedConflict(scope, active) || barrier && scopedConflict(scope, peer)) blocked.push(peer.id);
    }
    return blocked;
  }
  blocker(scope, request) {
    return this.blockers(scope, this.tasks(), request)[0];
  }
  async run(request, cwd, lock, signal, validate, execute) {
    try {
      while (request.waiting) {
        signal.throwIfAborted();
        await lock(cwd, async () => {
          signal.throwIfAborted();
          validate();
          const blocker = this.blocker(request, request);
          if (!blocker) request.waiting = false;
          else if (request.kind === "foreground") throw Error(busyMessage(blocker));
        });
        if (request.waiting) await delay(100, void 0, { signal });
      }
      signal.throwIfAborted();
      return await execute();
    } finally {
      this.release(request);
    }
  }
  // Full requests are checked atomically as one bundle. Only check new
  // paths for an extension, leaving already-owned paths undisturbed.
  scopeBlockers(task, peers, addition) {
    const scope = addition ? { goalId: task.goalId, writeScopes: [addition] } : task;
    return this.blockers(scope, peers, task, !!task.granted && !addition);
  }
  canStart(task, peers, barriers) {
    if (task.goalId) return !task.granted || !this.blockers(task, peers, task, true).length;
    const paths = task.writeScopes?.filter((path) => !task.preemptiveFiles?.includes(path));
    if ((!task.writeScopes?.length || paths?.length) && this.ticketBlocks({ writeScopes: paths ?? [] }, task)) return false;
    if (peers.some((peer) => conflicts(peer, task))) return false;
    return !barriers.some((waiter) => scopedConflict(waiter, task));
  }
}
function busyMessage(owner) {
  return "[PSTACK_WORKSPACE_BUSY] " + (owner === "foreground" ? "前台正在写入该文件。" : "后台任务 " + owner + " 正在使用该工作区范围，请等它释放后再写入。");
}
function fileLocks(tree) {
  return tree.fileLocks ??= new FileLockManager(() => tree.data.tasks, () => {
  });
}
export {
  FileLockManager,
  busyMessage,
  clearScopeWait,
  fileLocks,
  hasScopeBarrier,
  markScopeWait,
  overlaps,
  precedes,
  scopedConflict
};
