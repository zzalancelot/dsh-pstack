// Generated from src/host by npm run build.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { isRecord, errorMessage } from "../shared/contracts.mjs";
import {
  ID_PATTERN,
  MAX_ACTIONS,
  MAX_COMMAND_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_ID_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_PROMPT_LENGTH,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  PROJECT_ACTION_FILES,
  ProjectActionError,
  globalActionsPath,
  inside,
  normalizeActionEntry,
  randomId8
} from "./action-schema.mjs";
const rawId = (entry) => isRecord(entry) ? entry.id : void 0;
function normalizeAppendEntry(entry) {
  if (!isRecord(entry)) {
    throw new ProjectActionError("项目动作条目不是对象。", 400, "ENTRY_INVALID");
  }
  const id = typeof entry.id === "string" ? entry.id.trim() : "";
  if (!ID_PATTERN.test(id) || id.length > MAX_ID_LENGTH) {
    throw new ProjectActionError(`动作 id 只能包含字母、数字、下划线和连字符，且最多 ${MAX_ID_LENGTH} 个字符。`, 400, "ENTRY_INVALID");
  }
  const label = typeof entry.label === "string" ? entry.label.trim() : "";
  if (label === "" || label.length > MAX_LABEL_LENGTH) {
    throw new ProjectActionError(`动作 label 需要是 1–${MAX_LABEL_LENGTH} 个字符。`, 400, "ENTRY_INVALID");
  }
  const confirm = entry.confirm;
  if (typeof confirm !== "boolean") {
    throw new ProjectActionError("动作 confirm 需要是 true 或 false。", 400, "ENTRY_INVALID");
  }
  if (entry.kind === "command") {
    const command = typeof entry.command === "string" ? entry.command.trim() : "";
    if (command === "" || command.includes("\0") || command.length > MAX_COMMAND_LENGTH) {
      throw new ProjectActionError(`动作 command 需要是非空字符串，最多 ${MAX_COMMAND_LENGTH} 个字符，且不能包含 NUL。`, 400, "ENTRY_INVALID");
    }
    return { id, label, kind: "command", command, confirm };
  }
  if (entry.kind === "prompt") {
    const prompt = typeof entry.prompt === "string" ? entry.prompt.trim() : "";
    if (prompt === "" || prompt.includes("\0") || prompt.length > MAX_PROMPT_LENGTH) {
      throw new ProjectActionError(`动作 prompt 需要是非空字符串，最多 ${MAX_PROMPT_LENGTH} 个字符，且不能包含 NUL。`, 400, "ENTRY_INVALID");
    }
    return { id, label, kind: "prompt", prompt, confirm };
  }
  throw new ProjectActionError("动作 kind 需要是 command 或 prompt。", 400, "ENTRY_INVALID");
}
function parseRawDocument(text, file) {
  let document;
  try {
    document = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  } catch {
    throw new ProjectActionError(`${file} 不是有效 JSON。`, 400, "INVALID_JSON");
  }
  const actions = Array.isArray(document) ? document : isRecord(document) && Array.isArray(document.actions) ? document.actions : null;
  if (actions === null) {
    throw new ProjectActionError('格式应为 { "actions": [...] } 或动作数组。', 400, "INVALID_SHAPE");
  }
  return { document, actions };
}
async function atomicWrite(path, content) {
  const temporary = join(dirname(path), `.${basename(path)}.${randomId8()}.tmp`);
  try {
    await writeFile(temporary, content, "utf8");
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {
    });
    throw error;
  }
}
const mutationQueues = /* @__PURE__ */ new Map();
function serializeMutation(cwd, operation) {
  const previous = mutationQueues.get(cwd) ?? Promise.resolve();
  const run = previous.catch(() => {
  }).then(operation);
  mutationQueues.set(cwd, run);
  run.finally(() => {
    if (mutationQueues.get(cwd) === run) mutationQueues.delete(cwd);
  }).catch(() => {
  });
  return run;
}
async function readActionDocument(cwd) {
  let file = null;
  let path = null;
  let text = null;
  for (const candidate of PROJECT_ACTION_FILES) {
    const candidatePath = join(cwd, candidate);
    try {
      text = await readFile(candidatePath, "utf8");
      file = candidate;
      path = candidatePath;
      break;
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      throw new ProjectActionError(`${candidate}: ${errorMessage(error)}`, 503, "ACTION_READ_FAILED");
    }
  }
  if (file === null || path === null) {
    file = PROJECT_ACTION_FILES[0];
    path = join(cwd, file);
  }
  let document;
  let actions;
  if (text === null) {
    document = { actions: [] };
    actions = document.actions;
  } else {
    const parsed = parseRawDocument(text, file);
    document = parsed.document;
    actions = parsed.actions;
  }
  return { file, path, document, actions };
}
async function appendNormalized(cwd, normalized) {
  const { file, path, document, actions } = await readActionDocument(cwd);
  if (actions.length >= MAX_ACTIONS) {
    throw new ProjectActionError(`项目动作已达上限 ${MAX_ACTIONS} 个，无法继续添加。`, 409, "MAX_ACTIONS_REACHED");
  }
  for (const existing of actions) {
    if (isRecord(existing) && existing.id === normalized.id) {
      throw new ProjectActionError(`动作 id 重复：${normalized.id}。`, 409, "DUPLICATE_ID");
    }
  }
  actions.push(normalized);
  await atomicWrite(path, `${JSON.stringify(document, null, 2)}
`);
  return { file, path, id: normalized.id, label: normalized.label };
}
function validActionId(value) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return ID_PATTERN.test(trimmed) && trimmed.length <= MAX_ID_LENGTH ? trimmed : "";
}
function uniqueActionId(actions, index, existingId, normalizedId) {
  const used = /* @__PURE__ */ new Set();
  for (let i = 0; i < actions.length; i++) {
    if (i === index) continue;
    const id = validActionId(rawId(actions[i]));
    if (id !== "") used.add(id);
  }
  const preferred = validActionId(existingId);
  if (preferred !== "" && !used.has(preferred)) return preferred;
  const fallback = validActionId(normalizedId);
  if (fallback !== "" && !used.has(fallback)) return fallback;
  let fresh = `pill-${randomId8()}`;
  while (used.has(fresh)) fresh = `pill-${randomId8()}`;
  return fresh;
}
function isParserValidAction(raw, { global, root }) {
  if (!isRecord(raw)) return false;
  const id = validActionId(raw.id);
  if (id === "") return false;
  return normalizeActionEntry(raw, id, { global, root, issues: [] }) !== null;
}
function repairDuplicateIds(actions, { global, root }) {
  const counts = /* @__PURE__ */ new Map();
  for (const action of actions) {
    const id = validActionId(rawId(action));
    if (id !== "") counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const used = new Set(counts.keys());
  const owners = /* @__PURE__ */ new Map();
  for (let index = 0; index < actions.length; index++) {
    const id = validActionId(rawId(actions[index]));
    if (id === "" || (counts.get(id) ?? 0) < 2 || owners.has(id)) continue;
    if (isParserValidAction(actions[index], { global, root })) owners.set(id, index);
  }
  for (let index = 0; index < actions.length; index++) {
    const id = validActionId(rawId(actions[index]));
    if (id === "" || (counts.get(id) ?? 0) < 2) continue;
    if (!owners.has(id)) owners.set(id, index);
  }
  for (let index = 0; index < actions.length; index++) {
    const id = validActionId(rawId(actions[index]));
    if (id === "" || (counts.get(id) ?? 0) < 2) continue;
    if (owners.get(id) === index) continue;
    let fresh = `pill-${randomId8()}`;
    while (used.has(fresh)) fresh = `pill-${randomId8()}`;
    used.add(fresh);
    const entry = actions[index];
    if (isRecord(entry)) entry.id = fresh;
  }
}
function parserVisibleIndices(actions, { global, root }) {
  const visible = /* @__PURE__ */ new Set();
  const seen = /* @__PURE__ */ new Set();
  for (const [index, raw] of actions.entries()) {
    if (visible.size >= MAX_ACTIONS) break;
    if (!isRecord(raw)) continue;
    const id = validActionId(raw.id);
    if (id === "" || seen.has(id)) continue;
    if (normalizeActionEntry(raw, id, { global, root, issues: [] }) === null) continue;
    seen.add(id);
    visible.add(index);
  }
  return visible;
}
function buildReplacement(existing, normalized, preservedId, { global, root }) {
  const merged = { ...existing, id: preservedId, label: normalized.label, kind: normalized.kind, confirm: normalized.confirm };
  delete merged.command;
  delete merged.prompt;
  if (normalized.kind === "command") merged.command = normalized.command;
  else merged.prompt = normalized.prompt;
  if (merged.description !== void 0 && (typeof merged.description !== "string" || merged.description.length > MAX_DESCRIPTION_LENGTH)) {
    delete merged.description;
  }
  if (merged.skill !== void 0 && typeof merged.skill !== "string") {
    delete merged.skill;
  }
  if (merged.timeoutMs !== void 0 && (typeof merged.timeoutMs !== "number" || !Number.isInteger(merged.timeoutMs) || merged.timeoutMs < MIN_TIMEOUT_MS || merged.timeoutMs > MAX_TIMEOUT_MS)) {
    delete merged.timeoutMs;
  }
  if (global) {
    delete merged.cwd;
  } else if (merged.kind === "command") {
    if (merged.cwd !== void 0 && (typeof merged.cwd !== "string" || merged.cwd.includes("\0") || !inside(root, resolve(root, merged.cwd)))) {
      delete merged.cwd;
    }
  } else {
    delete merged.cwd;
  }
  if (normalizeActionEntry(merged, preservedId, { global, root, issues: [] }) === null) {
    throw new ProjectActionError(`动作 ${preservedId} 合并后无法形成有效条目。`, 400, "REPLACEMENT_INVALID");
  }
  return merged;
}
function assertVisibleAfterReplacement(beforeVisible, afterVisible, index, normalized, prefix) {
  if (!afterVisible.has(index)) {
    throw new ProjectActionError(
      `${prefix} ${normalized.label} 更新后超出 ${MAX_ACTIONS} 个可显示动作的上限，未保存。`,
      409,
      "REPLACEMENT_INVISIBLE"
    );
  }
  for (const visibleIndex of beforeVisible) {
    if (!afterVisible.has(visibleIndex)) {
      throw new ProjectActionError(
        `${prefix} ${normalized.label} 更新后会挤掉之前可见的动作，未保存。`,
        409,
        "REPLACEMENT_HIDES_VISIBLE"
      );
    }
  }
}
function replaceOrInsert(actions, normalized, options) {
  const prefix = options.global ? "全局动作" : "动作";
  const before = parserVisibleIndices(actions, options);
  repairDuplicateIds(actions, options);
  const index = actions.findIndex((entry) => isRecord(entry) && typeof entry.label === "string" && entry.label.trim() === normalized.label);
  if (index === -1) {
    if (actions.length >= MAX_ACTIONS) {
      const name = options.global ? prefix : "项目动作";
      throw new ProjectActionError(name + "已达上限 " + MAX_ACTIONS + " 个，无法继续添加。", 409, "MAX_ACTIONS_REACHED");
    }
    const id2 = uniqueActionId(actions, -1, "", normalized.id);
    actions.push(id2 === normalized.id ? normalized : { ...normalized, id: id2 });
    return { id: id2, label: normalized.label, replaced: false };
  }
  const existing = actions[index];
  if (!isRecord(existing)) throw new ProjectActionError("动作条目不是对象。", 400, "ENTRY_INVALID");
  const id = uniqueActionId(actions, index, existing.id, normalized.id);
  actions[index] = buildReplacement(existing, normalized, id, options);
  assertVisibleAfterReplacement(before, parserVisibleIndices(actions, options), index, normalized, prefix);
  return { id, label: normalized.label, replaced: true };
}
async function upsertNormalized(cwd, normalized) {
  const { file, path, document, actions } = await readActionDocument(cwd);
  const result = replaceOrInsert(actions, normalized, { global: false, root: resolve(cwd) });
  await atomicWrite(path, JSON.stringify(document, null, 2) + "\n");
  return { file, path, ...result };
}
function appendProjectAction(cwd, entry) {
  if (typeof cwd !== "string" || !isAbsolute(cwd)) {
    return Promise.reject(new ProjectActionError("当前工作区目录不可用。", 409, "WORKSPACE_UNAVAILABLE"));
  }
  return serializeMutation(cwd, () => appendNormalized(cwd, normalizeAppendEntry(entry)));
}
function upsertProjectAction(cwd, entry) {
  if (typeof cwd !== "string" || !isAbsolute(cwd)) {
    return Promise.reject(new ProjectActionError("当前工作区目录不可用。", 409, "WORKSPACE_UNAVAILABLE"));
  }
  return serializeMutation(cwd, () => upsertNormalized(cwd, normalizeAppendEntry(entry)));
}
async function readGlobalDocument() {
  const path = globalActionsPath();
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      const document = { actions: [] };
      return { path, document, actions: document.actions, exists: false };
    }
    throw new ProjectActionError(`全局动作文件读取失败：${errorMessage(error)}`, 503, "ACTION_READ_FAILED");
  }
  const parsed = parseRawDocument(text, path);
  return { path, document: parsed.document, actions: parsed.actions, exists: true };
}
const globalMutationQueue = { current: Promise.resolve() };
function serializeGlobalMutation(operation) {
  const previous = globalMutationQueue.current;
  const run = previous.catch(() => {
  }).then(operation);
  globalMutationQueue.current = run;
  run.finally(() => {
    if (globalMutationQueue.current === run) globalMutationQueue.current = Promise.resolve();
  }).catch(() => {
  });
  return run;
}
async function writeGlobalDocument(path, document) {
  await mkdir(dirname(path), { recursive: true, mode: 448 });
  await atomicWrite(path, `${JSON.stringify(document, null, 2)}
`);
}
async function upsertGlobalNormalized(normalized) {
  const { path, document, actions } = await readGlobalDocument();
  const result = replaceOrInsert(actions, normalized, { global: true, root: resolve("/") });
  await writeGlobalDocument(path, document);
  return { file: path, ...result };
}
function upsertGlobalAction(entry) {
  return serializeGlobalMutation(() => upsertGlobalNormalized(normalizeAppendEntry(entry)));
}
export {
  appendProjectAction,
  buildReplacement,
  upsertGlobalAction,
  upsertProjectAction
};
