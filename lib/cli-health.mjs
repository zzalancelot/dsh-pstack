// Generated from src/host by npm run build.
import { tmpdir } from "node:os";
import { resolveCli } from "./detect-models.mjs";
import { runReviewer } from "./verification.mjs";
import { realpathSync, statSync } from "node:fs";
import { supportsIndependentReview } from "./reviewer-adapter.mjs";
function executableIdentity(path) {
  try {
    const real = realpathSync(path), info = statSync(real);
    return JSON.stringify([real, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, info.mode]);
  } catch {
    return "missing";
  }
}
function createCliCheckCache() {
  const entries = /* @__PURE__ */ new Map();
  const key = (id, path) => JSON.stringify([id, path]);
  return {
    identity: executableIdentity,
    remember(cli, before) {
      const identity = executableIdentity(cli.path);
      if (identity !== before) return;
      const id = key(cli.id, cli.path);
      entries.delete(id);
      entries.set(id, { identity, cli: { ...cli, checked: true } });
      if (entries.size > 64) {
        const first = entries.keys().next();
        if (!first.done) entries.delete(first.value);
      }
    },
    get(id, path) {
      const entry = entries.get(key(id, path));
      if (!entry) return null;
      if (entry.identity !== executableIdentity(path)) {
        return { ...entry.cli, available: false, checked: false };
      }
      return { ...entry.cli };
    }
  };
}
async function checkCli(settings, id, { signal = new AbortController().signal, timeoutMs = 5e3 } = {}) {
  const cli = resolveCli(settings, id);
  let available = false;
  if (cli.available) {
    try {
      const run = await runReviewer(cli.path, ["--version"], "", tmpdir(), signal, timeoutMs);
      available = run !== null && typeof run === "object" && "code" in run && run.code === 0 && "cancelled" in run && run.cancelled === false && "timedOut" in run && run.timedOut === false;
    } catch {
    }
  }
  return { id, path: cli.path, available, reviewSupported: supportsIndependentReview(id) };
}
export {
  checkCli,
  createCliCheckCache,
  supportsIndependentReview
};
