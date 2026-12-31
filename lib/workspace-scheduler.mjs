// Generated from src/host by npm run build.
import { sleepIdle, chooseOwner, orderTasks } from "./persistent-team.mjs";
import { holdsSlot } from "./parallel-work.mjs";
import { errorMessage } from "../shared/contracts.mjs";
import { LIVE, TERMINAL, unfinished } from "./workspace-state.mjs";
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
function foregroundConflict(tree, task) {
  return !!tree.foreground?.size && [...tree.foreground].some((write) => !(task.granted && write.waiting) && scopedConflict(task, write));
}
function hasScopeBarrier(task) {
  return Boolean(
    task?.goalId && task.role !== "acceptance" && unfinished(task) && !task.granted && !task.paused && !task.approvalId && !task.replan && task.plan && (task.status === "parked" && task.phase === "resources" || task.park === "resources") && Number.isFinite(task.waitingSince) && (task.writeScopes?.length > 0 || !!task.readFiles?.length)
  );
}
function conflicts(a, b) {
  if (a.space && b.space && a.space.id !== b.space.id) return false;
  if (a.goalId && !a.granted || b.goalId && !b.granted) return false;
  if (a.goalId || b.goalId) return scopedConflict(a, b);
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
function createTaskScheduler({
  concurrency,
  lifecycle,
  save,
  locked,
  trees,
  signal,
  warn,
  advance,
  // Legacy JS replay harnesses supply only the original predicate.
  visible,
  canRun = (session) => visible?.({ session }) === true,
  withCwdLock = async (_cwd, action) => action()
}) {
  const { abortRequested, observeAll } = lifecycle;
  const dirty = /* @__PURE__ */ new Map();
  const scheduled = /* @__PURE__ */ new Set();
  const graph = /* @__PURE__ */ new Set();
  const nativeUntil = /* @__PURE__ */ new WeakMap();
  function invalidate(id, task, transport = true) {
    if (signal.aborted) return;
    if (task) {
      if (transport) nativeUntil.set(task, Date.now() + 3e4);
      else nativeUntil.delete(task);
    } else graph.add(id);
    if (!dirty.has(id)) dirty.set(id, /* @__PURE__ */ new Set());
    if (task) dirty.get(id).add(task.id);
    enqueue(id);
  }
  function enqueue(id) {
    if (signal.aborted) return;
    if (scheduled.has(id)) return;
    scheduled.add(id);
    setTimeout(() => {
      void locked(id, async () => {
        const tree = trees.get(id), batch = dirty.get(id);
        dirty.delete(id);
        const advanceGraph = graph.delete(id);
        if (signal.aborted || !batch || !tree || !canRun(tree.session)) return;
        if (batch.size) {
          await observeAll(tree, batch);
          if (tree.data.tasks.some((t) => batch.has(t.id) && !t.goalId && TERMINAL.has(t.status))) await schedule(tree);
        }
        if (advanceGraph) await refresh(tree, /* @__PURE__ */ new Set());
        protect(tree);
      }).catch((error) => {
        warn(errorMessage(error));
        wake(id, 5e3);
      }).finally(() => {
        scheduled.delete(id);
        if (dirty.has(id)) enqueue(id);
      });
    }, 0).unref?.();
  }
  function protect(tree) {
    const live = tree.data.tasks.filter((t) => LIVE.has(t.status));
    if (!live.length && !tree.waiters?.size) return;
    const legacy = tree.data.tasks.some((t) => t.status === "queued" || t.park || t.checkpoint || t.report && LIVE.has(t.status)) ? 750 : 5e3;
    const now = Date.now();
    const delay = Math.min(tree.waiters?.size ? 5e3 : Infinity, ...live.map((t) => {
      const deadline = nativeUntil.get(t);
      return deadline ? Math.max(10, deadline - now) : legacy;
    }));
    wake(tree.session.id, delay);
  }
  const peers = (tree) => {
    const list = [];
    for (const other of trees.values()) {
      if (other !== tree && other.cwd === tree.cwd) list.push(...other.data.tasks);
    }
    return list;
  };
  async function schedule(tree, data = tree.data) {
    return withCwdLock(tree.cwd, async () => {
      const reserved = [];
      const slept = sleepIdle(data);
      const team = data.team;
      const elastic = team?.elastic;
      const initialSize = team?.members.length ?? 0;
      let grew = false;
      const claims = /* @__PURE__ */ new Map();
      if (data.enabled && !abortRequested(tree) && canRun(tree.session)) {
        const live = data.tasks.filter((task) => LIVE.has(task.status) || holdsSlot(task));
        const peerList = peers(tree);
        const holders = data.tasks.filter((task) => task.paused && task.granted && unfinished(task));
        const crossTree = peerList.filter((task) => unfinished(task) && (task.goalId ? task.granted : LIVE.has(task.status)));
        const barriers = [...data.tasks, ...peerList].filter(hasScopeBarrier);
        for (const task of orderTasks(data)) {
          if (live.length >= concurrency) break;
          if (task.status !== "queued" || task.paused) continue;
          if (task.requiredMode === "standard" && task.mode !== "standard") continue;
          if ((!task.goalId || task.granted) && foregroundConflict(tree, task)) continue;
          if (holders.some((peer) => conflicts(peer, task)) || live.some((peer) => conflicts(peer, task)) || crossTree.some((peer) => conflicts(peer, task))) continue;
          if (!task.goalId && barriers.some((waiter) => scopedConflict(waiter, task))) continue;
          if (task.goalId && !data.goals?.some((g) => g.id === task.goalId && g.revision === task.revision && g.status !== "cancelled")) continue;
          if (task.goalId && task.role !== "acceptance" && tree.budget && live.filter((t) => t.goalId && t.role !== "acceptance").length >= tree.budget.limits.workers) continue;
          if (task.memberId) {
            if (elastic && live.filter((t) => t.memberId).length >= elastic.max) continue;
            const owner = chooseOwner(data, task, reserved);
            if (!owner) continue;
            if (team) {
              const member = team.members.find((m) => m.id === owner);
              if (elastic && (!member?.sessionId || member.sleeping)) {
                if (grew || tree.budget?.saturated()) continue;
                grew = true;
              }
              if (!member) team.members.push({ id: owner, generation: 0 });
            }
            if (task.pool && !task.pool.claimedAt) {
              claims.set(task, task.memberId);
              task.memberId = owner;
              task.pool.claimedAt = Date.now();
            }
          }
          reserved.push(task);
          live.push(task);
        }
      }
      if (elastic && team) {
        const idle = team.members.filter((m) => m.idleSince && !m.sleeping && !m.current);
        if (idle.length > elastic.min) wake(tree.session.id, Math.max(10, Math.min(...idle.map((m) => m.idleSince + elastic.idleMs - Date.now()))));
      }
      if (!slept && !reserved.length && data === tree.data) return;
      for (const task of reserved) task.status = "starting";
      try {
        await save({ ...tree, data });
      } catch (error) {
        for (const task of reserved) task.status = "queued";
        team?.members.splice(initialSize);
        for (const [task, preferred] of claims) {
          task.memberId = preferred;
          delete task.pool.claimedAt;
        }
        throw error;
      }
      tree.data = data;
      if (grew && data.tasks.some((t) => t.status === "queued")) wake(tree.session.id, 50);
      for (const task of reserved) {
        if (abortRequested(tree)) break;
        lifecycle.launch(tree, task, schedule);
      }
    });
  }
  function dueUnits(tree) {
    const now = Date.now();
    return new Set(tree.data.tasks.filter((t) => LIVE.has(t.status) && (nativeUntil.get(t) ?? 0) <= now).map((t) => t.id));
  }
  async function refresh(tree, selected = dueUnits(tree)) {
    const terminal = new Set(tree.data.tasks.filter((task) => TERMINAL.has(task.status)).map((task) => task.id));
    await observeAll(tree, selected);
    await advance?.(tree);
    await schedule(tree);
    if (tree.data.tasks.some((task) => TERMINAL.has(task.status) && !terminal.has(task.id))) wakePeers(tree.cwd, tree);
  }
  function wakePeers(cwd, except) {
    const excluded = except instanceof Set ? except : except ? /* @__PURE__ */ new Set([except]) : /* @__PURE__ */ new Set();
    const skipSelf = excluded.size === 1;
    for (const other of trees.values()) {
      if (skipSelf && excluded.has(other)) continue;
      if (other.cwd === cwd) invalidate(other.session.id);
    }
  }
  const wakeups = /* @__PURE__ */ new Map();
  function wake(id, delay = 750) {
    if (signal.aborted) return;
    const due = Date.now() + delay;
    const pending = wakeups.get(id);
    if (pending) {
      if (due >= pending.due) return;
      clearTimeout(pending.timer);
    }
    const timer = setTimeout(async () => {
      wakeups.delete(id);
      const tree = trees.get(id);
      if (!tree || !canRun(tree.session)) return;
      try {
        await locked(id, async () => {
          if (signal.aborted) return;
          const selected = /* @__PURE__ */ new Set();
          for (const t of tree.data.tasks) {
            if (!LIVE.has(t.status)) continue;
            const deadline = nativeUntil.get(t);
            if (deadline && deadline > Date.now()) continue;
            if (deadline) nativeUntil.set(t, Date.now() + 3e4);
            selected.add(t.id);
          }
          await refresh(tree, selected);
        });
        protect(tree);
      } catch (error) {
        warn(errorMessage(error));
        wake(id, 5e3);
      }
    }, delay);
    timer.unref?.();
    wakeups.set(id, { timer, due });
  }
  signal.addEventListener("abort", () => {
    for (const { timer } of wakeups.values()) clearTimeout(timer);
    wakeups.clear();
    dirty.clear();
    graph.clear();
  }, { once: true });
  return { schedule, refresh, wake, wakePeers, invalidate, protect, dueUnits };
}
export {
  createTaskScheduler,
  foregroundConflict,
  hasScopeBarrier,
  overlaps,
  scopedConflict
};
