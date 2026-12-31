// Generated from src/host by npm run build.
import { stageDefaults } from "../shared/contracts.mjs";
import { recoveryDecision } from "./worker-recovery.mjs";
const usageKeys = ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"];
function parseOutput(text) {
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return { ...value };
  } catch {
  }
  return {};
}
function beforeFirstEdit(events, namedSuite) {
  const pending = /* @__PURE__ */ new Set();
  let prepared = false;
  for (const { type, data, surfaceOp } of events) {
    if (surfaceOp?.op === "replace") continue;
    if (type === "tool/result") {
      const id = data.message?.toolCallId ?? data.message?.source?.callId;
      if (!id || !pending.delete(id)) return false;
    }
    if (type !== "tool/call") continue;
    if (!data.callId || pending.has(data.callId)) return false;
    pending.add(data.callId);
    if (["read", "glob", "grep"].includes(data.name ?? "")) {
      prepared = true;
      continue;
    }
    const args = parseOutput(data.arguments);
    if (data.name === "todo_write") continue;
    if (data.name === "pstack_route" && args.action === "direct") continue;
    if (data.name === "pstack_check" && typeof args.suite === "string" && namedSuite(args.suite) && args.script === void 0) continue;
    if (data.name !== "pstack_work") return false;
    if (["register", "details", "context", "evidence"].some((action) => args.action === action)) continue;
    if (args.action !== "capabilities" && args.action !== "skills") return false;
    if (args.capability === "filesystem.write") prepared = true;
    else if (args.capability !== "filesystem.read") return false;
  }
  return prepared && pending.size === 0;
}
function recoveryHint(name, action, unavailable) {
  if (name === "read") return "Check paths with glob before reading. A missing file is not an existing source. Respect access restrictions.";
  if (name === "pstack_route") return "Routing failed. For an answer reply directly without a tool. Otherwise correct the action and omit unrelated fields. After exploration choose a workflow.";
  if (unavailable || action === "capabilities") return "Check available groups. Request only a supported capability, or report what is missing.";
  if (name === "pstack_check") return "Check the suite and arguments against the error. Correct the cause before rerunning. Never claim a failed check passed.";
  if (name === "pstack_work" && action === "permission") return "File tools use action=capabilities with filesystem.read or filesystem.write. Permission is only for isolatedShell in ask mode.";
  if (name === "pstack_work" || name === "pstack_clarify") return "Correct the rejected fields for this action. Retain valid evidence and do not repeat completed work.";
  return "Check the error and whether the operation took effect before retrying. Correct the arguments or use an authorized alternative.";
}
function stageUsage(events) {
  const calls = /* @__PURE__ */ new Map(), failures = /* @__PURE__ */ new Map(), batches = /* @__PURE__ */ new Set();
  const reads = /* @__PURE__ */ new Map();
  const corrections = /* @__PURE__ */ new Set(), seen = /* @__PURE__ */ new Set();
  let recovery;
  let tokens = 0, models = 0, tools = 0, rounds = 0;
  const counts = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
  for (const { type, data, surfaceOp, sessionId, taskId, seq } of events) {
    if (surfaceOp?.op === "replace") continue;
    const owner = JSON.stringify([sessionId ?? data.sessionId, taskId ?? data.taskId]);
    if (seq != null) {
      const identity = owner + ":" + seq;
      if (seen.has(identity)) continue;
      seen.add(identity);
    }
    if (type === "turn/start" || type === "turn/end" || type === "assistant/message") recovery = void 0;
    if (type === "assistant/message" || type === "assistant/attempt") {
      models++;
      if (type === "assistant/message") rounds++;
      for (const key2 of usageKeys) counts[key2] += data.usage?.[key2] ?? 0;
      const usage = data.usage;
      if (usage) tokens += usage.totalTokens ?? usageKeys.reduce((n, key2) => n + (usage[key2] ?? 0), 0);
    }
    if (type === "tool/call") {
      tools++;
      if (data.name !== "read") reads.clear();
      if (data.callId) calls.set(owner + data.callId, data);
    }
    if (type !== "tool/result") continue;
    const msg = data.message;
    const id = msg?.toolCallId ?? msg?.source?.callId;
    const call = id && calls.get(owner + id);
    if (!call || !msg) continue;
    const args = parseOutput(call.arguments);
    const capability = call.name === "pstack_work" && args?.action === "capabilities";
    const key = capability ? "capability " + args.capability : call.name + (call.name === "pstack_work" ? "/" + args?.action : "");
    calls.delete(owner + id);
    const text = msg.content?.[0]?.text ?? "";
    const receipt = call.name === "pstack_check" || call.name === "pstack_work" ? parseOutput(text) : {};
    const batchKey = (reason) => call.turn == null || call.step == null ? owner + id : JSON.stringify([owner, call.turn, call.step, key, reason]);
    const check = call.name === "pstack_check";
    const hostReceipt = !msg.isError && (check || call.name === "pstack_work") && receipt.accepted === false && receipt.recoverable === true && receipt.source === "precondition" && typeof receipt.code === "string" && /^PSTACK_(?:RESOURCE_REQUIRED|DEPENDENCY|WRITE_REQUIRED|NO_MANIFEST|NO_SCRIPT|EMPTY_SUITE|ARGUMENTS)$/.test(receipt.code);
    const protocol = hostReceipt ? String(receipt.code) : msg.isError && call.name === "pstack_check" && /^(?:Error: )?Register a plan before tests$/.test(text) ? "PSTACK_RESOURCE_REQUIRED" : msg.isError && ["write", "edit", "pstack_work", "pstack_check"].includes(call.name ?? "") && /^(?:Error: )?\[PSTACK_(?:SCOPE_REQUIRED|RESOURCE_REQUIRED|CREATE_CONFLICT)\]/.exec(text)?.[0];
    if (protocol) {
      corrections.add(batchKey(protocol));
      const route = recoveryDecision({
        waiting: /DEPENDENCY|CREATE_CONFLICT|RESOURCE_REQUIRED/.test(protocol),
        unresolved: /WRITE_REQUIRED/.test(protocol),
        invalid: true
      });
      recovery = route === "wait-reread" ? "Wait for resource release or confirmed prerequisites. Reread the target after wakeup before editing." : route === "verify-effects" ? "Check the current file and the write receipt. Do not replay an unconfirmed operation." : recoveryHint(call.name, args.action, false);
      continue;
    }
    const checkFailed = check && !msg.isError && receipt.passed === false && receipt.stopped !== true && typeof receipt.id === "string" && receipt.suite === args.suite && typeof receipt.terminal === "boolean" && Number.isInteger(receipt.exitCode) && Number.isInteger(receipt.shellExitCode);
    const launchFailed = checkFailed && receipt.terminal === false && receipt.outcome === "unavailable";
    const failed = checkFailed || msg.isError || msg.content?.some((p) => p.type === "tool-result" && p.isError);
    if (!failed && call.name === "read" && typeof args.file_path === "string") {
      const count = (reads.get(args.file_path) ?? 0) + 1;
      reads.set(args.file_path, count);
      if (count >= 6 && count % 3 === 0) recovery ??= "Repeated reads of one file. Use the ranges already seen. Read only missing lines, then proceed with the authorized work, check and report. Avoid rereading unchanged content.";
    }
    const unavailable = capability && parseOutput(msg.content?.[0]?.text).status === "unavailable";
    if ((failed || unavailable) && call.step != null && call.turn != null) {
      const message = checkFailed ? JSON.stringify([receipt.shellExitCode, receipt.exitCode, receipt.output]) : text;
      const cause = call.name === "read" && /^Error: cannot read ".*": not found$/.test(message) ? "missing path" : message;
      const batch = batchKey(JSON.stringify([launchFailed ? "unavailable" : checkFailed ? "execution" : "host", cause]));
      if (batches.has(batch)) continue;
      batches.add(batch);
    }
    if (!checkFailed && (failed || unavailable)) {
      const denied = /permission denied|approval required|not authorized|forbidden|权限不足|拒绝授权/i.test(msg.content?.[0]?.text ?? "");
      const route = recoveryDecision({ approval: denied, invalid: true });
      recovery = route === "await-approval" ? "Respect the denial. Wait for explicit approval where available or report BLOCKED. Do not repeat this operation." : recoveryHint(call.name, args.action, unavailable);
    }
    if (call.name === "pstack_check") {
      const interrupted = /^(?:Error: )?\[PSTACK_CHECK_(TIMEOUT|CANCELLED|UNAVAILABLE|INCOMPLETE|INVALID_CONFIG)\]/.exec(text)?.[1];
      const category = launchFailed ? "unavailable" : checkFailed || !failed ? "execution" : interrupted?.toLowerCase() ?? (/no sandbox backend|sandbox.*unavailable/i.test(text) ? "sandbox" : /Inventory only supports|Inventory requires|policy|permission denied/i.test(text) ? "policy" : /Invalid|accepts no|do not accept scripts|unknown suite/i.test(text) ? "arguments" : "execution");
      const reason = key + "/" + category;
      if (failed) failures.set(reason, (failures.get(reason) ?? 0) + 1);
      else failures.delete(reason);
    } else if (failed || unavailable) failures.set(key, (failures.get(key) ?? 0) + 1);
    else failures.delete(key);
  }
  return { ...corrections.size ? { corrections: corrections.size } : {}, ...recovery ? { recovery } : {}, tokens, ...counts, rounds, models, tools, failures: Object.fromEntries(failures) };
}
function effectiveLimits(settings, pinned) {
  const limits = { ...stageDefaults };
  for (const key of Object.keys(stageDefaults)) {
    const current = settings?.[key];
    const saved = pinned?.[key];
    if (saved && (!current || saved < current)) limits[key] = saved;
    else if (current !== void 0) limits[key] = current;
  }
  return limits;
}
function stopReason(usage, task, limits) {
  if (task.stopReason) return task.stopReason;
  const acceptance = task.role === "acceptance";
  const limit = limits.acceptanceRounds;
  const used = (task.priorRounds ?? 0) + usage.rounds;
  if (acceptance && limit && used >= limit) return "验收轮次已用完（" + used + "/" + limit + "）";
  const budget = !acceptance && limits.executionTokens;
  if (budget && usage.tokens >= budget) return "Token 预算已用完（" + usage.tokens + "/" + budget + "）";
  for (const [key, count] of Object.entries(usage.failures)) {
    if (limits.failures && count >= limits.failures) return key + " 连续失败 " + count + " 次";
  }
  return void 0;
}
export {
  beforeFirstEdit,
  effectiveLimits,
  stageUsage,
  stopReason
};
