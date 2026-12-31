// Generated from src/host by npm run build.
import { HOST_BASE as ROUTE, errorMessage, isRecord, isSessionId, isTaskModeRequest } from "../shared/contracts.mjs";
import { saveSettings } from "./settings-save.mjs";
import { readFile } from "node:fs/promises";
import { configuredCliModel } from "./cli-models.mjs";
import { mergedClis } from "./detect-models.mjs";
import { DETECTED, normalizeConfig } from "./settings.mjs";
import { collectCatalogue, routesOf, routeEfforts, routesInUse } from "./model-catalog.mjs";
import { modeState } from "./mode-state.mjs";
import { checkSettingsHealth } from "./settings-health.mjs";
import { readConfiguration } from "./settings-persistence.mjs";
import { isAbsolute } from "node:path";
import { checkCli, supportsIndependentReview, createCliCheckCache } from "./cli-health.mjs";
import { collectConversationUsage } from "./session-usage.mjs";
import { recommendConfiguration } from "./recommend-config.mjs";
import { sessionLinks } from "./session-links.mjs";
import { readRunLedger } from "./run-ledger.mjs";
import { listProjectActions, runProjectAction, resolveSession } from "./project-actions.mjs";
function statusOf(error) {
  return isRecord(error) && typeof error.status === "number" ? error.status : void 0;
}
function codeOf(error) {
  return isRecord(error) && typeof error.code === "string" ? error.code : void 0;
}
function parseBody(chunks) {
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
let capabilityCache = { at: 0, data: null };
const cliChecks = createCliCheckCache();
async function capabilityRows(ctx, { fresh = false } = {}) {
  const llm = ctx.get("llm");
  if (llm === void 0) throw new Error("no llm service in this context");
  if (!fresh && capabilityCache.data !== null && Date.now() - capabilityCache.at < 10 * 60 * 1e3) {
    return { rows: capabilityCache.data, cached: true, errors: [] };
  }
  const catalogue = await collectCatalogue(ctx);
  const rows = [];
  for (const entry of catalogue.providers) {
    for (const model of entry.models) {
      const route = `${entry.provider}/${model}`;
      try {
        const info = await llm.resolveModelInfo(entry.provider, model);
        rows.push({
          route,
          provider: entry.provider,
          model,
          name: typeof info.name === "string" ? info.name : model,
          contextWindow: info.context?.contextWindow ?? 0,
          maxTokens: info.defaultMaxTokens ?? 0,
          efforts: (info.reasoning?.efforts ?? []).map((effort) => effort.id),
          defaultEffort: info.reasoning?.defaultEffort ?? "",
          modalities: info.inputModalities ?? []
        });
      } catch (error) {
        rows.push({ route, provider: entry.provider, model, error: errorMessage(error) });
      }
    }
  }
  capabilityCache = { at: Date.now(), data: rows };
  return { rows, cached: false, errors: catalogue.errors };
}
function registerConfigRoute(ctx, settings, collaboration, runtime, tasks) {
  const webServer = ctx.get("webServer");
  if (webServer === void 0 || typeof webServer.register !== "function") return;
  const usageCache = /* @__PURE__ */ new Map();
  const handler = async (req, res) => {
    const url = new URL(req.url ?? "/", "http://dsh.internal");
    const send = (status, body) => {
      const payload = JSON.stringify(body);
      res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) });
      res.end(payload);
    };
    const sub = url.pathname.startsWith(`/api${ROUTE}`) ? url.pathname.slice(4) : url.pathname;
    if (sub === `${ROUTE}/session-links`) {
      if (req.method !== "GET") return send(405, { ok: false });
      const query = ctx.get("sessionQuery");
      if (!query?.listSessions) return send(503, { ok: false });
      try {
        send(200, { ok: true, links: await sessionLinks(await query.listSessions()) });
      } catch {
        send(503, { ok: false });
      }
      return;
    }
    if (sub === `${ROUTE}/cli-check`) {
      if (req.method !== "POST") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      let body;
      try {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 8192) {
            send(413, { ok: false });
            return;
          }
          ;
          chunks.push(chunk);
        }
        body = parseBody(chunks);
        if (!isRecord(body) || typeof body.id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(body.id) || typeof body.path !== "string" || !isAbsolute(body.path.trim()) || body.path.includes("\0")) throw new Error("invalid CLI");
      } catch {
        send(400, { ok: false, reason: "请输入 CLI 名称及可执行文件绝对路径。" });
        return;
      }
      if (settings.disabledClis?.includes(body.id)) return send(403, { ok: false, reason: "此 CLI 已禁用。" });
      const identity = cliChecks.identity(body.path.trim());
      const cli = await checkCli({ cliPaths: { [body.id]: body.path.trim() }, extraClis: "" }, body.id);
      cliChecks.remember(cli, identity);
      send(200, { ok: true, cli });
      return;
    }
    if (sub === `${ROUTE}/health`) {
      if (req.method !== "POST") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      let body;
      try {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 65536) {
            send(413, { ok: false });
            return;
          }
          ;
          chunks.push(chunk);
        }
        body = parseBody(chunks);
        if (!isRecord(body)) throw new Error("invalid settings");
        for (const key of ["models", "pools", "efforts", "cliPaths"]) {
          if (body[key] !== void 0 && (!body[key] || typeof body[key] !== "object" || Array.isArray(body[key]) || Object.values(body[key]).some((value) => typeof value !== "string"))) throw new Error("invalid settings");
        }
        for (const key of ["verificationModel", "verificationCli", "extraClis"]) if (body[key] !== void 0 && typeof body[key] !== "string") throw new Error("invalid settings");
      } catch {
        send(400, { ok: false });
        return;
      }
      try {
        const chosen = normalizeConfig({
          ...settings,
          ...body,
          disabledProviders: settings.disabledProviders,
          disabledClis: settings.disabledClis,
          aliases: settings.aliases.join(","),
          models: { ...settings.additionalModels, ...settings.models, ...isRecord(body.models) ? body.models : {} }
        });
        send(200, { ok: true, ...await checkSettingsHealth(ctx, chosen) });
      } catch {
        send(500, { ok: false });
      }
      return;
    }
    if (sub === `${ROUTE}/runs/clear`) {
      if (req.method !== "POST") return send(405, { ok: false });
      if (req.headers?.["x-pstack-action"] !== "clear-all-runs" || ["cross-site", "same-site"].includes(req.headers?.["sec-fetch-site"] ?? "")) return send(403, { ok: false });
      if (!runtime?.clearRuns) return send(503, { ok: false });
      try {
        send(200, { ok: true, ...await runtime.clearRuns() });
      } catch {
        send(500, { ok: false });
      }
      return;
    }
    if (sub === `${ROUTE}/runs`) {
      if (req.method !== "GET") return send(405, { reason: "只支持读取运行账本" });
      try {
        resolveSession(ctx, url.searchParams.get("session"));
        await runtime?.flushRuns?.();
        const archived = ctx.get("workspaceRegistry")?.archivedSessionIds;
        const data = await readRunLedger(void 0, archived && new Set(archived));
        send(200, data);
      } catch (error) {
        send(statusOf(error) ?? 500, { reason: statusOf(error) ? errorMessage(error) : "无法读取运行账本" });
      }
      return;
    }
    if (sub === `${ROUTE}/actions`) {
      if (req.method !== "GET") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      try {
        const session = url.searchParams.get("session") ?? "";
        send(200, { ok: true, ...await listProjectActions(ctx, session) });
      } catch (error) {
        send(statusOf(error) ?? 500, { ok: false, code: codeOf(error), reason: errorMessage(error) });
      }
      return;
    }
    if (sub === `${ROUTE}/actions/run`) {
      if (req.method !== "POST") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      let body;
      try {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          size += bytes.length;
          if (size > 4096) {
            send(413, { ok: false, reason: "body too large" });
            return;
          }
          chunks.push(bytes);
        }
        body = parseBody(chunks);
        if (!isRecord(body) || typeof body.session !== "string" || typeof body.id !== "string" || body.confirmed !== void 0 && typeof body.confirmed !== "boolean" || body.scope !== void 0 && body.scope !== "workspace" && body.scope !== "global") throw new Error("invalid project action");
      } catch {
        send(400, { ok: false, reason: "session、id、布尔 confirmed 与可选 scope（workspace|global）需合法。" });
        return;
      }
      try {
        const options = { confirmed: body.confirmed === true, scope: body.scope };
        const result = await runProjectAction(ctx, body.session, body.id, options);
        send(200, { ok: true, result });
      } catch (error) {
        send(statusOf(error) ?? 500, { ok: false, code: codeOf(error), reason: errorMessage(error) });
      }
      return;
    }
    if (sub === `${ROUTE}/collaboration/select`) {
      if (req.method !== "POST") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      try {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 4096) {
            send(413, { ok: false, reason: "selection too large" });
            return;
          }
          ;
          chunks.push(chunk);
        }
        const body = parseBody(chunks);
        if (!isRecord(body) || typeof body.session !== "string" || typeof body.group !== "string" || typeof body.agent !== "string") throw new Error("discussion unavailable");
        const group = collaboration?.select(body.session, body.group, body.agent);
        if (!group) throw new Error("discussion unavailable");
        send(200, { ok: true, group });
      } catch (error) {
        send(409, { ok: false, reason: errorMessage(error) });
      }
      return;
    }
    if (sub === `${ROUTE}/audit`) {
      if (req.method !== "GET") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      send(200, { ok: true, audit: runtime?.query(url.searchParams.get("session")) ?? null });
      return;
    }
    if (sub === `${ROUTE}/collaboration`) {
      if (req.method !== "GET") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      const session = url.searchParams.get("session"), id = url.searchParams.get("group");
      const group = id?.startsWith("tasks-") ? await tasks?.panel?.(session, id.slice(6)) : collaboration?.query(session, id);
      send(group ? 200 : 404, group ? { ok: true, group } : { ok: false, reason: "collaboration not found in this session" });
      return;
    }
    if (sub === `${ROUTE}/avatar.webp` || sub === `${ROUTE}/avatar.png` || sub === `${ROUTE}/avatar-original.gif`) {
      try {
        const original = sub === `${ROUTE}/avatar-original.gif`;
        const bytes = await readFile(new URL(original ? "../assets/avatar/lauren-tan-original.gif" : "../assets/avatar/potato-sister.webp", import.meta.url));
        res.writeHead(200, { "content-type": original ? "image/gif" : "image/webp", "content-length": bytes.length, "cache-control": "max-age=3600" });
        res.end(bytes);
      } catch {
        res.writeHead(404);
        res.end("no avatar");
      }
      return;
    }
    if (sub === `${ROUTE}/goals`) {
      if (!tasks?.full) {
        send(503, { reason: "Task center unavailable" });
        return;
      }
      try {
        if (req.method === "GET") {
          send(200, await tasks.full.center(url.searchParams.get("session")));
          return;
        }
        if (req.method !== "POST" || req.headers?.["x-pstack-action"] !== "task-center" || ["cross-site", "same-site"].includes(req.headers?.["sec-fetch-site"] ?? "")) {
          send(403, { reason: "Task center requests only" });
          return;
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if ((size += bytes.length) > 64e3) throw new Error("Request too large");
          chunks.push(bytes);
        }
        const body = parseBody(chunks);
        if (!isRecord(body) || typeof body.session !== "string" || typeof body.action !== "string") throw new Error("Invalid task center request");
        send(200, await tasks.full.centerControl(body.session, body));
      } catch (error) {
        send(409, { reason: errorMessage(error) });
      }
      return;
    }
    if (sub === `${ROUTE}/task-mode`) {
      if (req.method !== "POST") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      let body;
      try {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          size += bytes.length;
          if (size > 4096) {
            send(413, { ok: false, reason: "body too large" });
            return;
          }
          chunks.push(bytes);
        }
        body = parseBody(chunks);
        if (!isTaskModeRequest(body)) throw new Error("invalid task mode");
      } catch {
        send(400, { ok: false, reason: "session and boolean enabled are required" });
        return;
      }
      if (typeof tasks?.setEnabled !== "function" || typeof tasks?.isEnabled !== "function" || typeof tasks?.taskSwitchLock !== "function" || tasks?.enabled !== true) {
        if (tasks?.enabled === false && typeof tasks?.taskSwitchLock === "function") {
          try {
            const lock = await tasks.taskSwitchLock(body.session);
            if (lock?.code === "PSTACK_COORDINATOR_UNAVAILABLE") {
              send(409, { ok: false, reason: lock.reason });
              return;
            }
          } catch {
          }
        }
        send(503, { ok: false, reason: tasks?.unavailableReason?.() ?? "task service unavailable" });
        return;
      }
      try {
        const value = await tasks.setEnabled(body.session, body.enabled);
        if (value === null) {
          send(404, { ok: false, reason: "unknown session" });
          return;
        }
        send(200, { ok: true, session: body.session, taskMode: value === true });
      } catch (error) {
        send(codeOf(error) === "PSTACK_TASK_MODE_LOCKED" ? 409 : 503, { ok: false, reason: errorMessage(error) });
      }
      return;
    }
    if (sub === `${ROUTE}/mode`) {
      const id = url.searchParams.get("session") ?? "";
      const validId = isSessionId(id);
      const taskWorker = validId && tasks?.isWorker?.(id) === true;
      const available = !taskWorker && tasks?.enabled === true && typeof tasks?.setEnabled === "function" && typeof tasks?.isEnabled === "function" && typeof tasks?.taskSwitchLock === "function";
      let taskMode = false, modeUnknown = !available || !validId;
      try {
        if (available && validId) {
          const value = await tasks.isEnabled?.(id);
          if (typeof value !== "boolean") throw new Error("Invalid task mode snapshot");
          taskMode = value;
        }
      } catch {
        modeUnknown = true;
      }
      let taskSwitchLocked = false, taskSwitchLockedReason = "";
      try {
        const lock = available && validId ? await tasks.taskSwitchLock?.(id) : null;
        if (!lock || typeof lock !== "object" || Array.isArray(lock) || typeof lock.locked !== "boolean" || lock.locked && (typeof lock.reason !== "string" || lock.reason.trim() === "")) throw new Error("Invalid task switch lock snapshot");
        taskSwitchLocked = lock.locked;
        taskSwitchLockedReason = taskSwitchLocked ? lock.reason : "";
      } catch {
        taskSwitchLocked = true;
        taskSwitchLockedReason = "执行状态暂不可确认，暂不能切换多会话任务模式";
      }
      if (modeUnknown) {
        taskSwitchLocked = true;
        taskSwitchLockedReason = "执行状态暂不可确认，暂不能切换多会话任务模式";
      }
      let execution = null;
      try {
        if (typeof runtime?.execution !== "function") throw new Error("Execution service unavailable");
        const snapshot = runtime.execution(id, { forTaskSwitch: true });
        if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) || !Array.isArray(snapshot.participants)) throw new Error("Execution snapshot invalid or unavailable");
        execution = snapshot;
      } catch {
        taskSwitchLocked = true;
        taskSwitchLockedReason = "执行状态暂不可确认，暂不能切换多会话任务模式";
      }
      if ((execution?.participants?.length ?? 0) > 0 && !taskSwitchLocked) {
        taskSwitchLocked = true;
        taskSwitchLockedReason = "任务执行中，暂不能切换多会话任务模式";
      }
      const goalStatus = taskMode && tasks?.full?.status?.(id);
      const mode = modeState.query(id, { taskMode, taskWorker, always: settings?.collaboration === "always" && !taskWorker });
      const liteWait = mode.sessionMode === "lite" ? tasks?.liteWait?.(id) : void 0;
      send(200, { ...mode, liteWait, ...goalStatus ? { goalStatus } : {}, execution, taskMode, taskWorker, taskModeAvailable: available, taskSwitchLocked, taskSwitchLockedReason });
      return;
    }
    if (sub === `${ROUTE}/usage`) {
      if (req.method !== "GET") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      const sessionId = url.searchParams.get("session") ?? "";
      if (sessionId === "") {
        send(400, { ok: false, reason: "session is required" });
        return;
      }
      const sessionQuery = ctx.get("sessionQuery");
      if (sessionQuery === void 0 || typeof sessionQuery.observeSession !== "function" || typeof sessionQuery.traceSession !== "function") {
        send(503, { ok: false, reason: "no session query service in this context" });
        return;
      }
      try {
        const request = {
          sessionQuery,
          sessionId,
          cache: usageCache,
          signal: AbortSignal.timeout(3e4)
        };
        const result = await collectConversationUsage(request);
        const mode = modeState.query(sessionId)?.mode ?? "";
        const pstack = mode === "on" || mode === "" && settings?.collaboration === "always";
        send(200, { ...result, pstack });
      } catch (error) {
        const message = errorMessage(error);
        const notFound = /SESSION_QUERY_SESSION_NOT_FOUND|session .* was not found/i.test(message);
        send(notFound ? 404 : 500, { ok: false, reason: message });
      }
      return;
    }
    if (sub === `${ROUTE}/models`) {
      try {
        const result = await capabilityRows(ctx);
        const models = result.rows.filter((row) => !settings.disabledProviders?.includes(row.provider));
        send(200, result.cached ? { ok: true, models, cached: true } : { ok: true, models, errors: result.errors, cached: false });
      } catch (error) {
        send(503, { ok: false, reason: errorMessage(error) });
      }
      return;
    }
    if (sub === `${ROUTE}/capabilities`) {
      if (req.method !== "POST") return send(405, { ok: false });
      if (req.headers?.["x-pstack-action"] !== "capabilities" || ["cross-site", "same-site"].includes(req.headers?.["sec-fetch-site"] ?? "")) return send(403, { ok: false });
      if (!tasks?.scanCapabilities) return send(503, { ok: false, reason: "任务服务不可用" });
      try {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 2048) return send(413, { ok: false });
        }
        const options = JSON.parse(body || "{}");
        if (!isRecord(options)) throw new Error("Invalid capability request");
        const { sessionId, category, mode, idle } = options;
        const agent = typeof sessionId === "string" && sessionId ? ctx.get("agents")?.get?.(sessionId) : void 0;
        const result = await tasks.scanCapabilities({ category, mode, idle }, agent);
        if (!isRecord(result)) throw new Error("Invalid capabilities");
        return send(200, { ok: true, ...result });
      } catch {
        return send(400, { ok: false, reason: "无法读取本机能力或保存策略，请检查宿主和配置目录" });
      }
    }
    if (sub === `${ROUTE}/optimize-workers`) {
      if (req.method !== "POST") return send(405, { ok: false });
      if (req.headers?.["x-pstack-action"] !== "optimize-workers" || ["cross-site", "same-site"].includes(req.headers?.["sec-fetch-site"] ?? "")) return send(403, { ok: false });
      if (!tasks?.optimizeWorkers) return send(503, { ok: false, reason: "任务服务不可用" });
      try {
        const result = await tasks.optimizeWorkers(readConfiguration(ctx, settings).config);
        send(200, { ok: true, ...result });
      } catch (error) {
        send(502, { ok: false, reason: error instanceof SyntaxError ? "强池返回格式错误" : errorMessage(error) });
      }
      return;
    }
    if (sub === `${ROUTE}/recommend`) {
      if (req.method !== "POST") {
        send(405, { ok: false, reason: "method not allowed" });
        return;
      }
      if (req.headers?.["x-pstack-action"] !== "recommend" || ["cross-site", "same-site"].includes(req.headers?.["sec-fetch-site"] ?? "")) return send(403, { ok: false });
      const llm = ctx.get("llm");
      if (llm === void 0 || typeof llm.stream !== "function") {
        send(503, { ok: false, reason: "no llm service in this context" });
        return;
      }
      try {
        const result = await capabilityRows(ctx, { fresh: true });
        const answer = await recommendConfiguration(ctx, {
          rows: result.rows,
          disabledProviders: settings.disabledProviders,
          signal: AbortSignal.timeout(115e3)
        });
        send(200, { ok: true, ...answer });
      } catch (error) {
        send(502, { ok: false, reason: errorMessage(error) });
      }
      return;
    }
    if (sub === `${ROUTE}/skills`) {
      const skills = ctx.get("skills");
      if (skills === void 0 || typeof skills.list !== "function") {
        send(503, { ok: false, reason: "no skills service in this context" });
        return;
      }
      try {
        const summaries = await skills.list();
        send(200, {
          ok: true,
          total: summaries.length,
          skills: summaries.map((entry) => ({
            name: entry.name,
            provider: entry.provider,
            source: entry.source,
            path: entry.path ?? "",
            modelInvocable: entry.invocation?.modelInvocable === true,
            userInvocable: entry.invocation?.userInvocable === true,
            description: entry.description
          }))
        });
      } catch (error) {
        send(500, { ok: false, reason: errorMessage(error) });
      }
      return;
    }
    if (sub === `${ROUTE}/efforts`) {
      const route = url.searchParams.get("route") ?? "";
      const cut = route.indexOf("/");
      if (cut === -1) {
        send(400, { ok: false, reason: "route must be provider/model" });
        return;
      }
      const llm = ctx.get("llm");
      if (llm === void 0) {
        send(200, { ok: true, efforts: [] });
        return;
      }
      try {
        const info = await llm.resolveModelInfo(route.slice(0, cut), route.slice(cut + 1));
        send(200, { ok: true, efforts: (info.reasoning?.efforts ?? []).map((e) => e.id), default: info.reasoning?.defaultEffort ?? "" });
      } catch (error) {
        send(200, { ok: false, efforts: [], reason: errorMessage(error) });
      }
      return;
    }
    if (sub !== `${ROUTE}/config`) {
      send(404, { ok: false, reason: "未找到 pstack 接口，请重启 DSH 并检查插件版本。" });
      return;
    }
    if (req.method === "GET") {
      const current = readConfiguration(ctx, settings);
      const catalogue = await collectCatalogue(ctx);
      const annotations = {};
      for (const route of routesInUse(settings)) {
        annotations[route] = await routeEfforts(ctx, route);
      }
      send(200, {
        ok: true,
        routes: routesOf(catalogue),
        catalogue: catalogue.providers,
        discoveryErrors: catalogue.errors,
        annotations,
        keys: DETECTED.keys,
        acp: await Promise.all(mergedClis(current.config).map(async (cli) => ({
          ...cli,
          defaultModel: await configuredCliModel(cli.id),
          reviewSupported: supportsIndependentReview(cli.id),
          ...cliChecks.get(cli.id, cli.path)
        }))),
        config: current.config,
        revision: current.revision
      });
      return;
    }
    if (req.method !== "POST") {
      send(405, { ok: false, reason: "method not allowed" });
      return;
    }
    return saveSettings(ctx, settings, req, send);
  };
  const mounts = [];
  for (const path of [ROUTE, `/api${ROUTE}`]) {
    try {
      mounts.push(webServer.register({ kind: "prefix", path, auth: "required", handler }));
    } catch (error) {
      console.error("[dsh-pstack] could not mount " + path, error);
    }
  }
  ctx.effect(() => () => {
    for (const dispose of mounts) void dispose();
  });
}
export {
  registerConfigRoute
};
