// Generated from src/host by npm run build.
import { readFile, readdir } from "node:fs/promises";
import { join, resolve, isAbsolute } from "node:path";
import { errorMessage, isRecord, isSessionId } from "../shared/contracts.mjs";
import { clipOutput, executeShell, outputText, publicAction } from "./action-execution.mjs";
import { runRemotePackageAction } from "./action-remote.mjs";
import {
  ProjectActionError,
  ID_PATTERN,
  MAX_ID_LENGTH,
  MAX_LABEL_LENGTH,
  globalActionsPath,
  parseProjectActions,
  PROJECT_ACTION_FILES
} from "./action-schema.mjs";
import { ProjectActionError as ProjectActionError2, globalActionsPath as globalActionsPath2, parseProjectActions as parseProjectActions2, PROJECT_ACTION_FILES as PROJECT_ACTION_FILES2, GLOBAL_ACTION_FILE_NAME } from "./action-schema.mjs";
import { appendProjectAction, buildReplacement, upsertGlobalAction, upsertProjectAction } from "./action-store.mjs";
const activeWorkspaces = /* @__PURE__ */ new Set();
const PROJECT_SKILL_ROOTS = [".dsh/skills", ".agents/skills"];
const MAX_DISCOVERED_SKILLS = 8;
const SKILL_ID_PREFIX = "skill-";
function splitFrontmatter(text) {
  const source = String(text ?? "").replace(/^\uFEFF/, "");
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  if (match?.[1] === void 0) return { fields: {}, body: source };
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const entry = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line);
    if (!entry?.[1] || entry[2] === void 0) continue;
    let value = entry[2];
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2 || value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      value = value.slice(1, -1);
    }
    fields[entry[1]] = value.trim();
  }
  return { fields, body: source.slice(match[0].length) };
}
function userInvocable(value) {
  if (value === void 0) return true;
  const text = String(value).trim().toLowerCase();
  if (["false", "no", "off", "0"].includes(text)) return false;
  return true;
}
function firstH1(text) {
  let fenced = false;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const match = /^#\s+(.+?)\s*$/.exec(line);
    if (match?.[1]) return match[1].trim();
  }
  return "";
}
function skillActionId(name) {
  const sanitized = String(name).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, MAX_ID_LENGTH - SKILL_ID_PREFIX.length);
  return `${SKILL_ID_PREFIX}${sanitized || "skill"}`;
}
async function discoverProjectSkills(cwd) {
  const root = resolve(cwd);
  const skills = [];
  const seen = /* @__PURE__ */ new Set();
  for (const skillRoot of PROJECT_SKILL_ROOTS) {
    if (skills.length >= MAX_DISCOVERED_SKILLS) break;
    const directory = join(root, skillRoot);
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (skills.length >= MAX_DISCOVERED_SKILLS) break;
      const file = entry.isDirectory() ? join(directory, entry.name, "SKILL.md") : entry.isFile() && entry.name.endsWith(".md") ? join(directory, entry.name) : null;
      if (file === null) continue;
      let text;
      try {
        text = await readFile(file, "utf8");
      } catch {
        continue;
      }
      const { fields, body } = splitFrontmatter(text);
      const name = typeof fields.name === "string" ? fields.name.trim() : "";
      const description = typeof fields.description === "string" ? fields.description.trim() : "";
      if (name === "" || description === "") continue;
      if (!userInvocable(fields["user-invocable"])) continue;
      if (seen.has(name)) continue;
      const h1 = firstH1(body);
      const label = h1 !== "" && h1.length <= MAX_LABEL_LENGTH ? h1 : name;
      seen.add(name);
      skills.push({ name, label, description });
    }
  }
  return skills;
}
async function readProjectActions(cwd) {
  if (typeof cwd !== "string" || !isAbsolute(cwd)) {
    return { file: null, actions: [], issues: ["当前工作区目录不可用。"] };
  }
  for (const file of PROJECT_ACTION_FILES) {
    const path = join(cwd, file);
    let text;
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      return { file, actions: [], issues: [`${file}: ${errorMessage(error)}`] };
    }
    const parsed = parseProjectActions(text, cwd);
    return { file, ...parsed };
  }
  return { file: null, actions: [], issues: [] };
}
function resolveSession(ctx, sessionId) {
  if (!isSessionId(sessionId)) {
    throw new ProjectActionError("无效的会话 id。", 400, "INVALID_SESSION");
  }
  const sessions = ctx.get("sessions");
  const session = sessions?.get?.(sessionId);
  if (!session) throw new ProjectActionError("找不到当前会话。", 404, "SESSION_NOT_FOUND");
  const directory = ctx.get("workingDirectory")?.get?.(session) ?? session.header?.cwd;
  if (typeof directory !== "string" || !isAbsolute(directory)) {
    throw new ProjectActionError("当前会话的工作区目录不可用。", 409, "WORKSPACE_UNAVAILABLE");
  }
  return { session, cwd: directory };
}
async function readGlobalActions() {
  const path = globalActionsPath();
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { file: path, actions: [], issues: [] };
    return { file: path, actions: [], issues: [`全局动作文件读取失败：${errorMessage(error)}`] };
  }
  const parsed = parseProjectActions(text, path, { global: true });
  return { file: path, ...parsed };
}
function normalizeLabel(value) {
  return String(value ?? "").trim().toLowerCase();
}
function actionSignatures(action) {
  const signatures = /* @__PURE__ */ new Set();
  const skill = typeof action?.skill === "string" ? action.skill.trim() : "";
  if (skill !== "") signatures.add(`skill:${skill}`);
  if (action?.kind === "command") signatures.add(`command:${String(action.command ?? "")}`);
  else if (action?.kind === "prompt") signatures.add(`prompt:${String(action.prompt ?? "")}`);
  else if (action?.kind === "skill") signatures.add(`skill:${String(action.skill ?? "")}`);
  if (signatures.size === 0) signatures.add(`${String(action?.kind ?? "")}:`);
  return signatures;
}
function shadowsGlobal(local, global) {
  if (local.id === global.id) return true;
  if (normalizeLabel(local.label) === normalizeLabel(global.label)) return true;
  const localSignatures = actionSignatures(local);
  const globalSignatures = actionSignatures(global);
  for (const signature of localSignatures) {
    if (globalSignatures.has(signature)) return true;
  }
  return false;
}
function mergeGlobalActions(localActions, globalActions, discovered = []) {
  const discoveredShadows = discovered.map((skill) => ({
    id: skillActionId(skill.name),
    label: skill.label,
    kind: "skill",
    confirm: false,
    description: skill.description,
    skill: skill.name
  }));
  const visible = [];
  for (const global of globalActions) {
    const shadowed = localActions.some((local) => shadowsGlobal(local, global)) || discoveredShadows.some((shadow) => shadowsGlobal(shadow, global));
    if (!shadowed) {
      visible.push({ ...global, scope: "global" });
    }
  }
  return [...visible, ...localActions];
}
async function collectEffectiveActions(cwd) {
  const [config, global] = await Promise.all([readProjectActions(cwd), readGlobalActions()]);
  const targeted = /* @__PURE__ */ new Set();
  for (const action of config.actions) {
    if (typeof action.skill === "string" && action.skill !== "") targeted.add(action.skill);
  }
  const discovered = await discoverProjectSkills(cwd);
  const skillActions = discovered.filter((skill) => !targeted.has(skill.name)).map((skill) => ({
    id: skillActionId(skill.name),
    label: skill.label,
    description: skill.description,
    kind: "skill",
    skill: skill.name,
    confirm: false
  }));
  const localActions = [
    ...config.actions.map((action) => ({ ...action, scope: "workspace" })),
    ...skillActions.map((action) => ({ ...action, scope: "workspace" }))
  ];
  return {
    file: config.file,
    actions: mergeGlobalActions(localActions, global.actions, discovered),
    issues: [...config.issues, ...global.issues],
    discovered
  };
}
async function listProjectActions(ctx, sessionId) {
  const { cwd } = resolveSession(ctx, sessionId);
  const collected = await collectEffectiveActions(cwd);
  return {
    file: collected.file,
    actions: collected.actions.map(publicAction),
    issues: collected.issues
  };
}
async function runProjectAction(ctx, sessionId, actionId, { confirmed = false, scope } = {}) {
  if (typeof actionId !== "string" || !ID_PATTERN.test(actionId) || actionId.length > MAX_ID_LENGTH) {
    throw new ProjectActionError("无效的项目动作 id。", 400, "INVALID_ACTION");
  }
  const { session, cwd } = resolveSession(ctx, sessionId);
  const key = cwd;
  if (activeWorkspaces.has(key)) {
    throw new ProjectActionError("当前工作区已有项目动作正在运行，请等待它结束。", 409, "ACTION_RUNNING");
  }
  activeWorkspaces.add(key);
  const startedAt = Date.now();
  try {
    const collected = await collectEffectiveActions(cwd);
    const action = collected.actions.find((item) => item.id === actionId);
    if (!action) {
      if (collected.discovered.some((skill) => skillActionId(skill.name) === actionId)) {
        throw new ProjectActionError("这个项目技能需要在输入框中通过 /技能名 调用，不能由宿主直接执行。", 400, "SKILL_ACTION");
      }
      throw new ProjectActionError("找不到这个项目动作，请刷新按钮列表。", 404, "ACTION_NOT_FOUND");
    }
    if (scope !== void 0 && action.scope !== scope) {
      throw new ProjectActionError("这个动作已过期，请刷新按钮列表后重试。", 409, "SCOPE_MISMATCH");
    }
    if (action.kind === "prompt") {
      throw new ProjectActionError("这个项目动作需要在输入框中发送，不能由宿主直接执行。", 400, "PROMPT_ACTION");
    }
    if (action.kind === "skill") {
      throw new ProjectActionError("这个项目技能需要在输入框中通过 /技能名 调用，不能由宿主直接执行。", 400, "SKILL_ACTION");
    }
    if (action.confirm && confirmed !== true) {
      throw new ProjectActionError("这个项目动作需要确认后才能执行。", 409, "CONFIRM_REQUIRED");
    }
    if (action.kind === "remote-package") {
      return await runRemotePackageAction(ctx, session, cwd, action, startedAt);
    }
    const workdir = action.kind === "command" ? action.workdir ?? cwd : cwd;
    const result = await executeShell(ctx, session, { command: action.command, workdir, timeoutMs: action.timeoutMs });
    const stdout = clipOutput(outputText(result?.stdout));
    const stderr = clipOutput(outputText(result?.stderr));
    return {
      action: publicAction(action),
      durationMs: Date.now() - startedAt,
      exitCode: typeof result?.exitCode === "number" ? result.exitCode : null,
      signal: typeof result?.signal === "string" ? result.signal : null,
      timedOut: result?.timedOut === true,
      aborted: result?.aborted === true,
      stdout: stdout.text,
      stderr: stderr.text,
      stdoutTruncated: stdout.truncated,
      stderrTruncated: stderr.truncated,
      ...result?.sandbox && typeof result.sandbox === "object" ? { sandbox: result.sandbox } : {}
    };
  } catch (error) {
    if (error instanceof ProjectActionError) throw error;
    throw new ProjectActionError(errorMessage(error), 503, "ACTION_FAILED");
  } finally {
    activeWorkspaces.delete(key);
  }
}
export {
  GLOBAL_ACTION_FILE_NAME,
  PROJECT_ACTION_FILES2 as PROJECT_ACTION_FILES,
  ProjectActionError2 as ProjectActionError,
  appendProjectAction,
  buildReplacement,
  discoverProjectSkills,
  globalActionsPath2 as globalActionsPath,
  listProjectActions,
  parseProjectActions2 as parseProjectActions,
  readGlobalActions,
  readProjectActions,
  resolveSession,
  runProjectAction,
  upsertGlobalAction,
  upsertProjectAction
};
