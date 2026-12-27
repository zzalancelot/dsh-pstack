// Generated from src/host by npm run build.
import { channel } from "node:diagnostics_channel";
const events = channel("pstack.capacity");
function createBudget(settings, signal, wake) {
  if (!settings.teamGovernance && !settings.teamElastic) return;
  const ceiling = {
    workers: settings.teamMaxWorkers ?? 8,
    models: settings.teamModels ?? 4,
    writers: settings.teamWriters ?? 3,
    checks: settings.teamChecks ?? 2
  };
  const limits = { ...ceiling };
  const queue = { models: [], checks: [] };
  const busy = { models: /* @__PURE__ */ new Set(), checks: /* @__PURE__ */ new Set() };
  let cooldown = 0, delay = 0, timer;
  function emit(action, resource, id) {
    if (events.hasSubscribers) events.publish({
      at: Date.now(),
      action,
      resource,
      id,
      limits: { ...limits },
      models: busy.models.size,
      checks: busy.checks.size,
      waiting: queue.models.length,
      cooldown
    });
  }
  function drain(key) {
    if (signal.aborted || key === "models" && cooldown > Date.now()) return;
    while (busy[key].size < limits[key] && queue[key].length) queue[key].shift().accept();
  }
  function release(key, id) {
    if (busy[key].delete(id)) {
      emit("release", key, id);
      drain(key);
    }
  }
  function acquire(key, id, stop) {
    signal.throwIfAborted();
    stop?.throwIfAborted();
    if (busy[key].has(id) || queue[key].some((w) => w.id === id)) throw new Error("Duplicate resource request");
    return new Promise((resolve, reject) => {
      const cleanup = () => stop?.removeEventListener("abort", wait.cancel);
      const wait = { id, accept() {
        cleanup();
        busy[key].add(id);
        emit("acquire", key, id);
        resolve();
      }, cancel() {
        cleanup();
        const i = queue[key].indexOf(wait);
        if (i >= 0) queue[key].splice(i, 1);
        emit("cancel", key, id);
        reject(new Error("Resource wait cancelled"));
      } };
      stop?.addEventListener("abort", wait.cancel, { once: true });
      queue[key].push(wait);
      emit("queue", key, id);
      drain(key);
    });
  }
  function throttle() {
    if (signal.aborted || cooldown > Date.now()) return;
    delay = Math.min(3e4, delay ? delay * 2 : 1e3);
    cooldown = Date.now() + delay;
    emit("backoff");
    clearTimeout(timer);
    timer = setTimeout(() => {
      cooldown = 0;
      emit("resume");
      drain("models");
      wake();
    }, delay);
    timer.unref();
  }
  function resize(input) {
    if (!input || typeof input !== "object") return;
    for (const key of Object.keys(limits)) {
      const n = input[key];
      if (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= ceiling[key]) limits[key] = n;
    }
    emit("resize");
    drain("models");
    drain("checks");
    wake();
  }
  const control = channel("pstack.capacity.resize");
  control.subscribe(resize);
  signal.addEventListener("abort", () => {
    control.unsubscribe(resize);
    clearTimeout(timer);
    for (const w of [...queue.models, ...queue.checks]) w.cancel();
  }, { once: true });
  return {
    limits,
    acquire,
    release,
    throttle,
    resize,
    saturated: () => cooldown > Date.now() || busy.models.size >= limits.models || queue.models.length > 0,
    end(id, success = false) {
      queue.models.find((w) => w.id === id)?.cancel();
      if (success && busy.models.has(id) && !cooldown) delay = 0;
      const full = busy.models.size >= limits.models;
      release("models", id);
      if (full && busy.models.size < limits.models) wake();
    }
  };
}
export {
  createBudget
};
