// Generated from src/host by npm run build.
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "../shared/contracts.mjs";
class CheckInterrupted extends Error {
  constructor(outcome, message, timeoutMs) {
    super("[PSTACK_CHECK_" + outcome.toUpperCase().replace("-", "_") + "] " + message);
    this.outcome = outcome;
    this.timeoutMs = timeoutMs;
  }
}
function invalid() {
  throw new CheckInterrupted("invalid-config", "Expected pstack.checks.json with positive integer defaultMs and/or suites in milliseconds.");
}
function milliseconds(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 2147483647) invalid();
  return value;
}
async function config(cwd) {
  const file = await open(join(cwd, "pstack.checks.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((error) => {
    if (error.code !== "ENOENT") invalid();
  });
  if (!file) return {};
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16384) invalid();
    const data = Buffer.alloc(16385);
    const { bytesRead } = await file.read(data);
    if (bytesRead !== stat.size) invalid();
    return JSON.parse(data.toString("utf8", 0, bytesRead));
  } catch {
    invalid();
  } finally {
    await file.close();
  }
}
async function checkTimeout(cwd, suite, names, request, shell) {
  const value = await config(cwd);
  if (!isRecord(value) || Object.keys(value).some((k) => k !== "defaultMs" && k !== "suites")) invalid();
  let timeoutMs = value.defaultMs === void 0 ? 12e4 : milliseconds(value.defaultMs);
  if (value.suites !== void 0) {
    if (!isRecord(value.suites)) invalid();
    for (const [key, ms] of Object.entries(value.suites)) {
      if (!names.includes(key)) invalid();
      const limit = milliseconds(ms);
      if (key === suite) timeoutMs = limit;
    }
  }
  for (const match of request.matchAll(/\bpstack_check\s+timeoutMs\s*=\s*([^\s,，;；。]+)/gi))
    timeoutMs = Math.min(timeoutMs, milliseconds(/^\d+$/.test(match[1]) ? Number(match[1]) : NaN));
  for (const match of request.matchAll(/(?:\bpstack_check|测试|检查)\s*(?:超时|限时|最多|timeout)\s*[:=：]?\s*(\d+(?:\.\d+)?)\s*(ms\b|毫秒|秒|s(?:econds?)?\b|分钟|min(?:utes?)?\b)/gi)) {
    const unit = match[2].toLowerCase();
    const scale = ["毫秒", "ms"].includes(unit) ? 1 : unit.startsWith("m") || unit === "分钟" ? 6e4 : 1e3;
    timeoutMs = Math.min(timeoutMs, milliseconds(Number(match[1]) * scale));
  }
  if (shell?.resolve) {
    let spec;
    try {
      spec = shell.resolve({ command: ":", timeoutMs });
    } catch {
      throw new CheckInterrupted("unavailable", "Cannot resolve host shell limits.");
    }
    if (!isRecord(spec) || typeof spec.timeoutMs !== "number" || !Number.isSafeInteger(spec.timeoutMs) || spec.timeoutMs < 1)
      throw new CheckInterrupted("unavailable", "Host timeout policy unavailable.");
    timeoutMs = Math.min(timeoutMs, spec.timeoutMs);
  }
  return timeoutMs;
}
export {
  CheckInterrupted,
  checkTimeout
};
