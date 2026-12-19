// Generated from src/host by npm run build.
import { spawn } from "node:child_process";
import { createReviewDiagnostics } from "./review-diagnostics.mjs";
function runReviewer(path, args, prompt, cwd, signal, timeoutMs = 18e4, options = {}) {
  return new Promise((resolveRun) => {
    signal.throwIfAborted();
    const diagnostics = createReviewDiagnostics(timeoutMs, options.clock);
    diagnostics.phase("spawnedAt");
    const child = (options.spawn ?? spawn)(path, args, { cwd, env: options.env ?? process.env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32" });
    let timedOut = false, cancelled = false, forceTimer, terminating = false;
    const capturedStdout = [];
    const kill = (signal2) => {
      try {
        if (process.platform === "win32") child.kill(signal2);
        else if (child.pid !== void 0) process.kill(-child.pid, signal2);
      } catch {
      }
    };
    const terminate = () => {
      if (terminating) return;
      terminating = true;
      kill("SIGTERM");
      forceTimer = setTimeout(() => {
        kill("SIGKILL");
      }, 1500);
    };
    const abort = () => {
      cancelled = true;
      terminate();
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      terminate();
    }, timeoutMs);
    signal.addEventListener("abort", abort, { once: true });
    const cleanup = () => {
      clearTimeout(timeout);
      clearTimeout(forceTimer);
      signal.removeEventListener("abort", abort);
    };
    let spawnError = null;
    child.stdout.on("data", (chunk) => {
      if (options.captureStdout) capturedStdout.push(chunk);
      diagnostics.output("stdout", chunk);
    });
    child.stderr.on("data", (chunk) => diagnostics.output("stderr", chunk));
    child.on("error", (error) => {
      spawnError = error.code && /^[A-Z0-9_]+$/.test(error.code) ? error.code : "UNKNOWN";
    });
    child.on("close", (code, exitSignal) => {
      cleanup();
      diagnostics.phase("exitAt");
      resolveRun({
        code,
        cancelled,
        timedOut,
        ...options.captureStdout ? { stdout: Buffer.concat(capturedStdout).toString("utf8") } : {},
        diagnostics: diagnostics.finish({ exitCode: code, signal: exitSignal, spawnError })
      });
    });
    child.stdin.on("error", () => {
    });
    if (options.promptOverStdin === false) child.stdin.end();
    else child.stdin.end(prompt);
  });
}
export {
  runReviewer
};
