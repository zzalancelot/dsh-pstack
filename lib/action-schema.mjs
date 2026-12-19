// Generated from src/host by npm run build.
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { isRecord, isSessionId } from "../shared/contracts.mjs";
const PROJECT_ACTION_FILES = ["pstack.actions.json", ".pstack/actions.json"];
const GLOBAL_ACTION_FILE_NAME = "actions.json";
function globalActionsPath() {
  const override = process.env.PSTACK_GLOBAL_ACTIONS;
  if (typeof override === "string" && override.trim() !== "") return resolve(override);
  const dshHome = typeof process.env.DSH_HOME === "string" && process.env.DSH_HOME.trim() !== "" ? resolve(process.env.DSH_HOME) : join(homedir(), ".dsh");
  return join(dshHome, "pstack", GLOBAL_ACTION_FILE_NAME);
}
const MAX_ACTIONS = 8;
const MAX_ID_LENGTH = 64;
const MAX_LABEL_LENGTH = 24;
const MAX_COMMAND_LENGTH = 4e3;
const MAX_PROMPT_LENGTH = 8e3;
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_OUTPUT_LENGTH = 12e3;
const DEFAULT_TIMEOUT_MS = 12e4;
const MIN_TIMEOUT_MS = 1e3;
const MAX_TIMEOUT_MS = 6e5;
const DEFAULT_WAIT_MS = 6e5;
const MIN_WAIT_MS = 1e4;
const MAX_WAIT_MS = 12e5;
const MAX_REMOTE_NAME_BYTES = 220;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
class ProjectActionError extends Error {
  status;
  code;
  constructor(message, status = 500, code = "PROJECT_ACTION_ERROR") {
    super(message);
    this.name = "ProjectActionError";
    this.status = status;
    this.code = code;
  }
}
function inside(root, target) {
  const rel = relative(root, target);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
function randomId8() {
  return randomBytes(4).toString("hex");
}
function validateRemotePackageFields(raw, id, issues) {
  const fail = (message) => {
    issues.push(message);
    return null;
  };
  const bundleCommand = typeof raw.bundleCommand === "string" ? raw.bundleCommand.trim() : "";
  if (bundleCommand === "" || bundleCommand.includes("\0") || bundleCommand.length > MAX_COMMAND_LENGTH) {
    return fail(`动作 ${id} 的 bundleCommand 需要是非空字符串，且最多 ${MAX_COMMAND_LENGTH} 个字符。`);
  }
  const bundleName = typeof raw.bundleName === "string" ? raw.bundleName : "";
  if (bundleName === "" || bundleName.includes("\0") || bundleName.length > 256 || !bundleName.includes("{sha8}")) {
    return fail(`动作 ${id} 的 bundleName 需要是包含 {sha8} 占位符的非空模板字符串。`);
  }
  const buildMessage = typeof raw.buildMessage === "string" ? raw.buildMessage.trim() : "";
  if (buildMessage === "" || buildMessage.includes("\0") || buildMessage.length > MAX_PROMPT_LENGTH) {
    return fail(`动作 ${id} 的 buildMessage 需要是非空字符串，且最多 ${MAX_PROMPT_LENGTH} 个字符。`);
  }
  const deployCommand = typeof raw.deployCommand === "string" ? raw.deployCommand.trim() : "";
  if (deployCommand === "" || deployCommand.includes("\0") || deployCommand.length > MAX_COMMAND_LENGTH || !deployCommand.includes("{localPath}")) {
    return fail(`动作 ${id} 的 deployCommand 需要是包含 {localPath} 占位符的非空字符串。`);
  }
  const remote = raw.remote;
  if (!isRecord(remote)) {
    return fail(`动作 ${id} 的 remote 需要是包含 backend、hostId、workspaceId、sessionId 的对象。`);
  }
  const remoteFields = { backend: "", hostId: "", workspaceId: "", sessionId: "" };
  for (const key of ["backend", "hostId", "workspaceId", "sessionId"]) {
    const value = typeof remote[key] === "string" ? remote[key].trim() : "";
    if (value === "" || value.includes("\0") || value.length > 128) {
      return fail(`动作 ${id} 的 remote.${key} 需要是非空字符串，且不能包含 NUL。`);
    }
    remoteFields[key] = value;
  }
  if (!isSessionId(remoteFields.sessionId)) {
    return fail(`动作 ${id} 的 remote.sessionId 格式无效。`);
  }
  const waitMs = raw.waitMs === void 0 ? DEFAULT_WAIT_MS : raw.waitMs;
  if (typeof waitMs !== "number" || !Number.isInteger(waitMs) || waitMs < MIN_WAIT_MS || waitMs > MAX_WAIT_MS) {
    return fail(`动作 ${id} 的 waitMs 需要是 ${MIN_WAIT_MS}–${MAX_WAIT_MS} 的整数。`);
  }
  return { bundleCommand, bundleName, buildMessage, deployCommand, remote: remoteFields, waitMs };
}
function normalizeActionEntry(raw, id, { global, root, issues }) {
  const label = typeof raw.label === "string" ? raw.label.trim() : "";
  if (label === "" || label.length > MAX_LABEL_LENGTH) {
    issues.push(`动作 ${id} 的 label 需要是 1–${MAX_LABEL_LENGTH} 个字符。`);
    return null;
  }
  const description = raw.description === void 0 ? "" : raw.description;
  if (typeof description !== "string" || description.length > MAX_DESCRIPTION_LENGTH) {
    issues.push(`动作 ${id} 的 description 需要是字符串，且最多 ${MAX_DESCRIPTION_LENGTH} 个字符。`);
    return null;
  }
  const confirm = raw.confirm === void 0 ? true : raw.confirm;
  if (typeof confirm !== "boolean") {
    issues.push(`动作 ${id} 的 confirm 需要是 true 或 false。`);
    return null;
  }
  const skill = typeof raw.skill === "string" ? raw.skill.trim() : "";
  const timeoutMs = raw.timeoutMs === void 0 ? DEFAULT_TIMEOUT_MS : raw.timeoutMs;
  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
    issues.push(`动作 ${id} 的 timeoutMs 需要是 ${MIN_TIMEOUT_MS}–${MAX_TIMEOUT_MS} 的整数。`);
    return null;
  }
  if (raw.kind === "remote-package") {
    const fields = validateRemotePackageFields(raw, id, issues);
    if (fields === null) return null;
    return { id, label, description: description.trim(), kind: "remote-package", confirm, timeoutMs, ...fields, ...skill === "" ? {} : { skill } };
  }
  const command = typeof raw.command === "string" ? raw.command.trim() : "";
  const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
  if (command === "" === (prompt === "")) {
    issues.push(`动作 ${id} 需要且只能设置 command 或 prompt 之一。`);
    return null;
  }
  if (command !== "" && (command.length > MAX_COMMAND_LENGTH || command.includes("\0"))) {
    issues.push(`动作 ${id} 的 command 最多 ${MAX_COMMAND_LENGTH} 个字符，且不能包含 NUL。`);
    return null;
  }
  if (prompt !== "" && (prompt.length > MAX_PROMPT_LENGTH || prompt.includes("\0"))) {
    issues.push(`动作 ${id} 的 prompt 最多 ${MAX_PROMPT_LENGTH} 个字符，且不能包含 NUL。`);
    return null;
  }
  let workdir;
  if (command !== "" && !global) {
    const rawCwd = raw.cwd === void 0 ? "." : raw.cwd;
    if (typeof rawCwd !== "string" || rawCwd.includes("\0")) {
      issues.push(`动作 ${id} 的 cwd 需要是相对工作区的路径。`);
      return null;
    }
    workdir = resolve(root, rawCwd);
    if (!inside(root, workdir)) {
      issues.push(`动作 ${id} 的 cwd 超出了当前工作区。`);
      return null;
    }
  }
  if (command !== "") {
    return { id, label, description: description.trim(), kind: "command", command, confirm, timeoutMs, ...workdir === void 0 ? {} : { workdir }, ...skill === "" ? {} : { skill } };
  }
  return { id, label, description: description.trim(), kind: "prompt", prompt, confirm, timeoutMs, ...skill === "" ? {} : { skill } };
}
function parseProjectActions(text, cwd, options = {}) {
  const global = options.global === true;
  const root = resolve(global ? "/" : cwd);
  let parsed;
  try {
    parsed = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  } catch {
    return { actions: [], issues: ["pstack.actions.json 不是有效 JSON。"] };
  }
  const list = Array.isArray(parsed) ? parsed : isRecord(parsed) && Array.isArray(parsed.actions) ? parsed.actions : null;
  if (list === null) return { actions: [], issues: ['格式应为 { "actions": [...] } 或动作数组。'] };
  const actions = [];
  const issues = [];
  const seen = /* @__PURE__ */ new Set();
  for (const [index, raw] of list.entries()) {
    if (actions.length >= MAX_ACTIONS) {
      issues.push(`最多显示 ${MAX_ACTIONS} 个项目动作，其余条目已忽略。`);
      break;
    }
    if (!isRecord(raw)) {
      issues.push(`第 ${index + 1} 项不是对象。`);
      continue;
    }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!ID_PATTERN.test(id) || id.length > MAX_ID_LENGTH) {
      issues.push(`第 ${index + 1} 项的 id 只能包含字母、数字、下划线和连字符。`);
      continue;
    }
    if (seen.has(id)) {
      issues.push(`动作 id 重复：${id}。`);
      continue;
    }
    const action = normalizeActionEntry(raw, id, { global, root, issues });
    if (action === null) continue;
    seen.add(id);
    actions.push(action);
  }
  return { actions, issues };
}
export {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_WAIT_MS,
  GLOBAL_ACTION_FILE_NAME,
  ID_PATTERN,
  MAX_ACTIONS,
  MAX_COMMAND_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_ID_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_OUTPUT_LENGTH,
  MAX_PROMPT_LENGTH,
  MAX_REMOTE_NAME_BYTES,
  MAX_TIMEOUT_MS,
  MAX_WAIT_MS,
  MIN_TIMEOUT_MS,
  MIN_WAIT_MS,
  PROJECT_ACTION_FILES,
  ProjectActionError,
  globalActionsPath,
  inside,
  normalizeActionEntry,
  parseProjectActions,
  randomId8
};
