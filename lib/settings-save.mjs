// Generated from src/host by npm run build.
import { errorMessage, isRecord } from "../shared/contracts.mjs";
import { cliSelection, supportsCliModel, validCliModel, splitEffort, routeDisabled, validCliList, validProviderList } from "../shared/models.mjs";
import { configuredCliIds } from "./detect-models.mjs";
import { POOLS, ROLES, validLimit } from "./settings.mjs";
import { collectCatalogue, routesOf, routeEfforts } from "./model-catalog.mjs";
import { readConfiguration, saveConfiguration } from "./settings-persistence.mjs";
import { syncHostAuthorization } from "./host-authorization.mjs";
async function saveSettings(ctx, settings, req, send) {
  const editor = ctx.get("configEditor");
  if (editor === void 0 || typeof editor.edit !== "function") {
    send(503, { ok: false, reason: "this profile cannot save configuration" });
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    send(400, { ok: false, reason: "body is not JSON" });
    return;
  }
  if (!isRecord(body)) {
    send(400, { ok: false, reason: "body must be an object" });
    return;
  }
  if (typeof body.revision !== "string" || !/^[a-f0-9]{64}$/.test(body.revision)) {
    send(428, { ok: false, reason: "请重新读取设置后保存；缺少设置版本，已阻止覆盖。" });
    return;
  }
  const current = readConfiguration(ctx, settings).config;
  if (body.models !== void 0 && !isRecord(body.models)) return send(400, { ok: false, reason: "models must be an object" });
  const patch = { models: {} };
  if (body.disabledClis !== void 0) {
    if (!validCliList(body.disabledClis)) return send(400, { ok: false, reason: "CLI 列表只能包含 CLI ID。" });
    patch.disabledClis = [...new Set(body.disabledClis)].sort();
  }
  if (body.disabledProviders !== void 0) {
    if (!validProviderList(body.disabledProviders)) return send(400, { ok: false, reason: "渠道列表只能包含渠道 ID。" });
    patch.disabledProviders = [...new Set(body.disabledProviders)].sort();
  }
  if (body.models) {
    for (const [key, value] of Object.entries(body.models)) {
      if (typeof value !== "string") return send(400, { ok: false, reason: `models.${key} must be a string` });
    }
    patch.models = Object.fromEntries(Object.entries(body.models).filter((pair) => typeof pair[1] === "string"));
  }
  if (body.cliModels !== void 0) {
    if (!isRecord(body.cliModels)) return send(400, { ok: false, reason: "CLI 模型配置无效。" });
    const cliModels = {};
    for (const [id, value] of Object.entries(body.cliModels)) {
      if (!supportsCliModel(id) || typeof value !== "string" || value.trim() && !validCliModel(value.trim())) {
        return send(400, { ok: false, reason: "请填写有效的 Codex 或 Cursor 模型 ID。" });
      }
      cliModels[id] = value.trim();
    }
    patch.cliModels = cliModels;
  }
  if (body?.cliPaths !== void 0) {
    const paths = {};
    if (!body.cliPaths || typeof body.cliPaths !== "object" || Array.isArray(body.cliPaths)) {
      send(400, { ok: false, reason: "cliPaths must be an object" });
      return;
    }
    for (const [id, value] of Object.entries(body.cliPaths)) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || typeof value !== "string") {
        send(400, { ok: false, reason: `cliPaths.${id} must have a valid CLI id and a string path` });
        return;
      }
      paths[id] = value.trim();
    }
    patch.cliPaths = paths;
  }
  if (body?.extraClis !== void 0) {
    if (typeof body.extraClis !== "string") {
      send(400, { ok: false, reason: "extraClis must be a string of id=/path lines" });
      return;
    }
    const lines = body.extraClis.split("\n").map((line) => line.trim()).filter((line) => line !== "");
    for (const line of lines) {
      const [id, ...rest] = line.split("=");
      if (!/^[a-z0-9][a-z0-9-]*$/.test((id ?? "").trim()) || rest.join("=").trim() === "") {
        send(400, { ok: false, reason: `extraClis line must be id=/absolute/path, got: ${line}` });
        return;
      }
    }
    patch.extraClis = lines.join("\n");
  }
  const candidate = { ...current, ...patch, cliPaths: { ...current.cliPaths, ...patch.cliPaths } };
  const dormant = (route) => routeDisabled(current, route) || routeDisabled(candidate, route);
  const cliIds = configuredCliIds(candidate).map((id) => `cli:${id}`);
  const liveCatalogue = await collectCatalogue(ctx);
  const allowed = /* @__PURE__ */ new Set(["inherit", ...routesOf(liveCatalogue), ...cliIds]);
  const models = {};
  for (const { key, shape } of ROLES) {
    const value = body?.models?.[key];
    if (value === void 0) continue;
    if (typeof value !== "string") {
      send(400, { ok: false, reason: `models.${key} must be a string` });
      return;
    }
    const parts = value.split(",").map((part) => part.trim()).filter((part) => part !== "");
    if (shape === "single" && parts.length > 1) {
      send(400, { ok: false, reason: `models.${key}: a single-route role cannot hold a comma-separated list` });
      return;
    }
    for (const part of parts) {
      if (!allowed.has(part) && !(part === current.models[key] && dormant(part))) {
        send(400, { ok: false, reason: `models.${key}: ${part} is not one of ${[...allowed].join(", ")}` });
        return;
      }
    }
    models[key] = shape === "list" ? parts.join(",") : value;
  }
  if (body.collaboration !== void 0) {
    const mode = body.collaboration;
    if (mode !== "gated" && mode !== "always" && mode !== "per-task") {
      return send(400, { ok: false, reason: "collaboration must be gated, always or per-task" });
    }
    patch.collaboration = mode;
  }
  if (body.humanConfirmation !== void 0) {
    if (typeof body.humanConfirmation !== "boolean") {
      send(400, { ok: false, reason: "humanConfirmation must be boolean" });
      return;
    }
    patch.humanConfirmation = body.humanConfirmation;
  }
  if (body.autoAuthorizeModels !== void 0) {
    if (typeof body.autoAuthorizeModels !== "boolean") {
      send(400, { ok: false, reason: "autoAuthorizeModels must be boolean" });
      return;
    }
    patch.autoAuthorizeModels = body.autoAuthorizeModels;
  }
  if (body.verificationReuse !== void 0) {
    if (body.verificationReuse !== "reuse" && body.verificationReuse !== "off") {
      send(400, { ok: false, reason: "verificationReuse must be reuse or off" });
      return;
    }
    patch.verificationReuse = body.verificationReuse;
  }
  for (const [key, minimum, maximum] of [["verificationEvidenceCharacters", 1, 24e4], ["verificationMaxCommands", 1, 100]]) {
    if (body[key] === void 0) continue;
    if (typeof body[key] !== "number" || !Number.isInteger(body[key]) || body[key] < minimum || body[key] > maximum) {
      send(400, { ok: false, reason: `${key} must be an integer from ${minimum} to ${maximum}` });
      return;
    }
    patch[key] = body[key];
  }
  if (body.verificationTimeoutSeconds !== void 0) {
    if (typeof body.verificationTimeoutSeconds !== "number" || !Number.isInteger(body.verificationTimeoutSeconds) || body.verificationTimeoutSeconds < 30 || body.verificationTimeoutSeconds > 1800) {
      send(400, { ok: false, reason: "verificationTimeoutSeconds must be an integer from 30 to 1800" });
      return;
    }
    patch.verificationTimeoutSeconds = body.verificationTimeoutSeconds;
  }
  if (body.stageLimits !== void 0) {
    if (!body.stageLimits || typeof body.stageLimits !== "object" || Array.isArray(body.stageLimits) || Object.entries(body.stageLimits).some(([key, value]) => !validLimit(key, value)))
      return send(400, { ok: false, reason: "Invalid stageLimits" });
    patch.stageLimits = { ...current.stageLimits, ...body.stageLimits };
  }
  if (body.workerPermissions !== void 0) {
    if (body.workerPermissions !== "strict" && body.workerPermissions !== "inherit" && body.workerPermissions !== "ask") return send(400, { ok: false, reason: "Invalid workerPermissions" });
    patch.workerPermissions = body.workerPermissions;
  }
  if (body.defaultTaskMode !== void 0) {
    if (body.defaultTaskMode !== "standard" && body.defaultTaskMode !== "full") return send(400, { ok: false, reason: "Invalid defaultTaskMode" });
    patch.defaultTaskMode = body.defaultTaskMode;
  }
  if (body.taskConcurrency !== void 0) {
    if (typeof body.taskConcurrency !== "number" || !Number.isInteger(body.taskConcurrency) || body.taskConcurrency < 0 || body.taskConcurrency > 8) {
      send(400, { ok: false, reason: "taskConcurrency must be an integer from 0 to 8" });
      return;
    }
    patch.taskConcurrency = body.taskConcurrency;
  }
  if (body.discussionAgents !== void 0) {
    if (typeof body.discussionAgents !== "number" || !Number.isInteger(body.discussionAgents) || body.discussionAgents < 1 || body.discussionAgents > 5) {
      send(400, { ok: false, reason: "discussionAgents must be an integer from 1 to 5" });
      return;
    }
    patch.discussionAgents = body.discussionAgents;
  }
  if (body?.pools !== void 0) {
    if (!isRecord(body.pools)) return send(400, { ok: false, reason: "pools must be an object" });
    const pools = {};
    for (const { key } of POOLS) {
      const value = body.pools[key];
      if (value === void 0) continue;
      if (typeof value !== "string") {
        send(400, { ok: false, reason: `pools.${key} must be a comma-separated string` });
        return;
      }
      const parts = value.split(",").map((part) => part.trim()).filter((part) => part !== "");
      for (const part of parts) {
        const [route, inline] = splitEffort(part);
        const effort = inline.trim();
        if (dormant(route) && current.pools[key]?.split(",").some((entry) => entry.trim() === part)) continue;
        if (!allowed.has(route)) {
          send(400, { ok: false, reason: `pools.${key}: ${route} is not one of ${[...allowed].join(", ")}` });
          return;
        }
        if (route.startsWith("cli:")) {
          try {
            cliSelection(part, candidate);
          } catch (error) {
            return send(400, { ok: false, reason: errorMessage(error) });
          }
        }
        if (effort !== "" && route.includes("/")) {
          const info = await routeEfforts(ctx, route);
          if (info.error !== "") {
            send(400, { ok: false, reason: `pools.${key}: cannot verify ${route} - ${info.error}` });
            return;
          }
          if (info.efforts.length === 0) {
            send(400, {
              ok: false,
              reason: `pools.${key}: ${route} advertises no reasoning levels, so drop the level or pick another route`
            });
            return;
          }
          if (!info.efforts.includes(effort)) {
            send(400, {
              ok: false,
              reason: `pools.${key}: ${effort} is not offered by ${route} (${info.efforts.join(", ")})`
            });
            return;
          }
        }
      }
      pools[key] = parts.join(",");
    }
    patch.pools = pools;
  }
  if (body?.efforts !== void 0) {
    if (!isRecord(body.efforts)) return send(400, { ok: false, reason: "efforts must be an object" });
    const efforts = {};
    for (const { key, shape } of ROLES) {
      const value = body.efforts[key];
      if (value === void 0) continue;
      if (typeof value !== "string") {
        send(400, { ok: false, reason: `efforts.${key} must be a string` });
        return;
      }
      const trimmed = value.trim();
      if (trimmed !== "" && shape === "single") {
        const route = models[key] ?? current.models[key];
        if (typeof route === "string" && route.includes("/") && !routeDisabled(candidate, route)) {
          const info = await routeEfforts(ctx, route);
          if (info.error === "" && info.efforts.length > 0 && !info.efforts.includes(trimmed)) {
            send(400, {
              ok: false,
              reason: `efforts.${key}: ${trimmed} is not offered by ${route} (${info.efforts.join(", ")})`
            });
            return;
          }
        }
      }
      efforts[key] = trimmed;
    }
    patch.efforts = efforts;
  }
  if (body?.verificationCli !== void 0) {
    const value = body.verificationCli;
    const known = new Set(configuredCliIds(candidate));
    const retained = value === current.verificationCli && dormant(`cli:${current.verificationCli}`);
    if (typeof value !== "string" || value !== "" && !retained && !known.has(value)) {
      send(400, { ok: false, reason: `verificationCli: ${String(value)} is not a configured CLI` });
      return;
    }
    patch.verificationCli = value;
    if (value) patch.verificationModel = "";
  }
  if (body?.verificationModel !== void 0) {
    const value = body.verificationModel;
    const retained = value === current.verificationModel && dormant(current.verificationModel);
    if (typeof value !== "string" || value && (patch.verificationCli || !retained && !routesOf(liveCatalogue).includes(value))) {
      send(400, { ok: false, reason: "请选择一个已配置的评审模型或本地 CLI。" });
      return;
    }
    patch.verificationModel = value;
    if (value) patch.verificationCli = "";
  }
  try {
    const result = await saveConfiguration(editor, ctx.fiber.entry, body.revision, patch);
    if (patch.disabledClis) settings.disabledClis.splice(0, settings.disabledClis.length, ...patch.disabledClis);
    if (patch.disabledProviders) settings.disabledProviders.splice(0, settings.disabledProviders.length, ...patch.disabledProviders);
    const authorization = await syncHostAuthorization(ctx, {
      ...current,
      ...patch,
      models: { ...current.additionalModels, ...current.models, ...patch.models },
      pools: { ...current.pools, ...patch.pools }
    });
    send(200, { ok: true, ...result, authorization });
  } catch (error) {
    send(isRecord(error) && typeof error.status === "number" ? error.status : 500, { ok: false, reason: errorMessage(error) });
    return;
  }
}
export {
  saveSettings
};
