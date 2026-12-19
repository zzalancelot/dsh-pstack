// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile, rm } from "node:fs/promises";
import { skillCategory } from "./worker-skills.mjs";
const readers = /* @__PURE__ */ new Set(["read", "read_file", "grep", "glob", "ls", "list_directory", "search_files", "todo_write"]);
const observations = /* @__PURE__ */ new Set([
  "remote_list_hosts",
  "remote_get_host",
  "remote_list_sessions",
  "remote_read_session",
  "remote_list_workspaces",
  "remote_list_presets",
  "remote_list_host_web_services",
  "remote_get_operation"
]);
const leasedTool = (name) => /^(?:artemis_|mobile_|browser_)/.test(name);
const writers = /* @__PURE__ */ new Set(["write", "edit", "write_file", "edit_file"]);
const core = /* @__PURE__ */ new Set(["pstack_work", "pstack_check", "pstack_resource"]);
const standard = /* @__PURE__ */ new Set(["pstack_verify", "pstack_closeout", "pstack_collaboration", "pstack_subagent", "pstack_implement", "wait_agent", "close_agent"]);
const selectable = ["filesystem.read", "filesystem.write", "browser", "mobile", "remote.read"];
const advisory = ["network", "desktop", "database", "git", "office", "automation", "other"];
const groups = [
  ["network", /web_search|web_fetch|fetch|search|http/i],
  ["desktop", /cua_|desktop|computer.use/i],
  ["database", /sql|database|redis|mongo/i],
  ["git", /github|gitlab|git_/i],
  ["office", /office|sheet|slides|document|notion/i],
  ["automation", /schedule|workflow|job_|automation/i]
];
function authorizedGroup(name) {
  if (readers.has(name)) return "filesystem.read";
  if (writers.has(name)) return "filesystem.write";
  if (observations.has(name)) return "remote.read";
  if (leasedTool(name)) return name.startsWith("browser_") ? "browser" : "mobile";
  return void 0;
}
function classify(t) {
  const key = authorizedGroup(t.name);
  if (key) return key;
  if (core.has(t.name) || standard.has(t.name)) return "protocol";
  return groups.find(([, re]) => re.test(t.name + " " + (t.description ?? "")))?.[0] ?? "other";
}
const aliases = [
  ["filesystem.read", /read|glob|grep|source.search|file.search|读取|搜索|查找|目录/i],
  ["filesystem.write", /write|edit|修改|编辑|写入/i],
  ["browser", /browser|playwright|浏览器/i],
  ["mobile", /mobile|android|artemis|手机|安卓/i],
  ["remote.read", /remote|远程主机/i]
];
function resolveNeed(value) {
  if (selectable.includes(value)) return value;
  if (/^mcp[_:.]/i.test(value)) return void 0;
  return authorizedGroup(value) ?? aliases.find(([, re]) => re.test(value))?.[0];
}
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function save(dir, name, value) {
  await mkdir(dir, { recursive: true, mode: 448 });
  const target = join(dir, name), temp = target + "." + randomUUID();
  try {
    await writeFile(temp, JSON.stringify(value) + "\n", { flag: "wx", mode: 384 });
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}
const validRule = (key, value) => selectable.includes(key) && (value === "on-demand" || value === "automatic" || value === "disabled");
function capabilityNeeds(text) {
  let needs;
  try {
    if (text.length <= 2048) needs = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")).needs;
  } catch {
  }
  if (!Array.isArray(needs) || needs.length > 12 || !needs.every((n) => typeof n === "string" && n.length <= 160)) return;
  return needs;
}
const firstInstruction = 'Reply only with JSON {"needs":[]} listing required groups (' + selectable.join(", ") + "). No actions yet.";
const continueInstruction = 'Execute now. Request more tools via pstack_work(action="capabilities", capability="group"). Register scopes before writes and acquire resources before device or browser use.';
const featureWords = [
  "query",
  "database",
  "table",
  "row",
  "schema",
  "repository",
  "commit",
  "issue",
  "branch",
  "pull",
  "spreadsheet",
  "document",
  "presentation",
  "page",
  "url",
  "network",
  "screen",
  "window",
  "click",
  "schedule",
  "job",
  "timer"
];
function features(tool) {
  const text = (tool.name + " " + (tool.description ?? "") + " " + Object.keys(tool.parameters?.properties ?? {}).join(" ")).toLowerCase();
  return featureWords.filter((word) => text.includes(word));
}
function isInventory(value) {
  return isRecord(value) && value.version === 1 && typeof value.fingerprint === "string" && Array.isArray(value.rows) && value.rows.every((row) => isRecord(row) && (row.kind === "tool" || row.kind === "skill" || row.kind === "prompt") && typeof row.key === "string" && typeof row.hash === "string" && typeof row.name === "string" && (row.provider === void 0 || typeof row.provider === "string") && typeof row.chars === "number" && typeof row.category === "string");
}
function createCapabilityPool(ctx, dir, signal, labels = () => ({})) {
  function load(file) {
    try {
      return JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch {
      return null;
    }
  }
  const overrides = load("capability-overrides.json");
  let rules = {};
  if (isRecord(overrides)) {
    for (const [key, value] of Object.entries(overrides)) if (validRule(key, value)) rules[key] = value;
  }
  const mode = (group) => rules[group] ?? "on-demand";
  const snapshot = load("capabilities.json");
  let cached = isInventory(snapshot) ? snapshot : null;
  const sessions = /* @__PURE__ */ new WeakMap(), masks = /* @__PURE__ */ new Map();
  const available = (agent) => ctx.get("tools")?.getAll?.(agent) ?? [];
  function known(session, tool) {
    return sessions.get(session)?.known?.has(tool);
  }
  let preview;
  function bind(agent, job, current) {
    const prior = sessions.get(agent.session);
    if (prior && prior.id === job.taskId && prior.agent === agent) return;
    release(agent.session);
    sessions.set(agent.session, { id: job.taskId, agent, current, job, needs: /* @__PURE__ */ new Set() });
  }
  function admits(state, name, view) {
    if (state.job.native) {
      if (name === "pstack_worker") return true;
      if (name === "bash") return state.needs.has("shell") && mode("filesystem.read") !== "disabled";
      if (name === "apply_patch") return !view?.readOnly && state.needs.has("filesystem.write") && mode("filesystem.write") !== "disabled";
      if (!readers.has(name) && !writers.has(name)) return false;
    }
    if (core.has(name)) return true;
    if (standard.has(name)) return state.job.mode === "standard";
    const group = authorizedGroup(name);
    if (!group || mode(group) === "disabled" || !(mode(group) === "automatic" || state.needs.has(group))) return false;
    const task = view?.task;
    if (!task || task.id !== state.id) return false;
    if (group === "filesystem.read") return true;
    if (task.status === "starting") return false;
    if (group === "remote.read") return true;
    if (!task.granted || task.role === "acceptance" || task.park || task.paused) return false;
    if (writers.has(name)) return !view?.readOnly && (state.job.native || !!task.writeScopes?.length);
    const pools = task.resourcePools?.filter((p) => p.guardTools?.includes(name));
    return !!pools?.length && pools.every((p) => task.resourceLease?.resources.some((r) => r.name === p.name));
  }
  function request(agent, value) {
    const state = sessions.get(agent.session);
    if (!state || state.agent !== agent || typeof value !== "string" || !value.trim() || value.length > 160) return { status: "unavailable" };
    if (state.job.native && value === "shell" && mode("filesystem.read") !== "disabled" && available(agent).some((t) => t.name === "bash")) {
      state.needs.add("shell");
      return { status: "granted", category: "shell", tools: ["bash"] };
    }
    const group = resolveNeed(value.trim());
    if (!group || mode(group) === "disabled") return { status: "unavailable" };
    const view = state.current();
    if (!view?.task || view.task.id !== state.id) return { status: "unavailable" };
    const names = available(agent).map((t) => t.name).filter((n) => authorizedGroup(n) === group);
    if (!names.length || group === "filesystem.write" && view.readOnly) return { status: "unavailable" };
    state.needs.add(group);
    const tools = names.filter((n) => admits(state, n, view));
    if (tools.length) return { status: "granted", category: group, tools };
    return { status: "pending", category: group, requires: group === "filesystem.write" ? "writeScopes" : "resource lease" };
  }
  let diagnostic, changingView = false;
  function changeView(operation) {
    const previous = changingView;
    changingView = true;
    try {
      return operation();
    } finally {
      changingView = previous;
    }
  }
  function record(agent, names, status) {
    const unique = [...new Set(names)].sort();
    const key = JSON.stringify([agent.session.id, status, unique]);
    if (diagnostic?.key === key) return;
    diagnostic = { key, status, tools: unique };
    ctx.logger?.warn?.(`pstack ${agent.session.id} ${status}: ${unique.join(", ")}`);
  }
  function isolationError(agent, names, cause) {
    record(agent, names, "blocked");
    return new Error("工具隔离失败，已阻止模型请求。残留工具 " + names.join(", "), { cause });
  }
  function mask(agent, allowed, first = false, coordinator = false) {
    const scoped = agent.ctx.get("tools");
    const known2 = sessions.get(agent.session)?.known;
    if (!first && !coordinator && !known2) throw new Error("Tool inventory unavailable");
    const deny = first || coordinator ? [] : [...known2 ?? []].filter((n) => n !== "run_code" && !allowed.has(n));
    const direct = coordinator && typeof scoped.selectRoot === "function" && typeof scoped.setHosts === "function";
    const restore = coordinator ? direct ? void 0 : scoped.restrict({ allow: [...allowed] }) : first || deny.length ? scoped.restrict(first ? { allow: [] } : { deny }) : void 0;
    let removeHost;
    const dispose = () => {
      try {
        if (removeHost) changeView(removeHost);
      } finally {
        restore?.();
      }
    };
    let residual;
    try {
      residual = available(agent).map((t) => t.name).filter((n) => !allowed.has(n));
      if (!direct && !residual.length) return dispose;
      if (typeof scoped.selectRoot !== "function" || typeof scoped.setHosts !== "function")
        throw new Error("DSH scoped tool host unavailable");
      const original = scoped.selectRoot(agent);
      const setHosts = scoped.setHosts.bind(scoped);
      removeHost = changeView(() => setHosts({
        include: () => () => {
        },
        get: (name, viewer) => viewer !== agent || allowed.has(name) ? original.get(name, viewer) : void 0,
        getAll(viewer) {
          const entries = original.getAll(viewer);
          return viewer === agent ? entries.filter((t) => allowed.has(t.name)) : entries;
        }
      }));
      const leaked = available(agent).map((t) => t.name).filter((n) => !allowed.has(n));
      if (leaked.length) {
        residual = leaked;
        throw new Error("DSH tool host did not isolate declarations");
      }
      record(agent, residual, "filtered");
      return dispose;
    } catch (error) {
      dispose();
      if (residual?.length) throw isolationError(agent, residual, error);
      throw error;
    }
  }
  function verify(agent, declarations, first) {
    const state = sessions.get(agent.session);
    if (!declarations || !first && !state) return;
    const view = first ? void 0 : state?.current();
    const leaked = declarations.map((t) => t.name).filter((name) => first || !state || (state.fallback ? name !== (state.job.native ? "pstack_worker" : "pstack_work") : !admits(state, name, view)));
    if (leaked.length) throw isolationError(agent, leaked);
  }
  function release(session) {
    const dispose = masks.get(session);
    masks.delete(session);
    dispose?.();
  }
  function capture(session, fallback = false) {
    const state = sessions.get(session);
    if (!state) return;
    release(session);
    if (fallback) state.fallback = true;
    const { agent } = state;
    const view = state.current();
    state.known = new Set(available(agent).map((t) => t.name));
    const allowed = new Set([...state.known].filter((n) => state.fallback ? n === (state.job.native ? "pstack_worker" : "pstack_work") : admits(state, n, view)));
    masks.set(session, mask(agent, allowed));
  }
  function event(session, e) {
    const state = sessions.get(session);
    if (!state) return;
    if (e.type === "turn/end") {
      release(session);
      state.starting = state.expect = false;
    }
    if (e.type === "step/end" && state.expect) {
      const last = session.snapshotEvents?.().findLast((x) => x.type === "assistant/message");
      if (last && last.data.turn === e.data?.turn && last.data.step === e.data?.step) event(session, last);
      state.expect = false;
    }
    if (e.type === "turn/start" && !state.starting || e.type === "step/end") capture(session);
    if (e.type === "assistant/message" && state.expect) {
      state.expect = false;
      const text = e.data.message?.content?.filter((p) => p.type === "text").map((p) => p.text).join("") ?? "";
      const needs = capabilityNeeds(text) ?? [];
      for (const need of needs) if (selectable.includes(need) || state.job.native && need === "shell") state.needs.add(need);
    }
  }
  function start(session) {
    const state = sessions.get(session);
    if (state) state.starting = true;
  }
  function entered(session) {
    release(session);
    const state = sessions.get(session);
    const fallback = state?.fallback;
    if (state) state.fallback = false;
    if (state?.starting) {
      state.starting = false;
      state.expect = true;
    }
    return fallback;
  }
  signal.addEventListener("abort", () => {
    for (const key of masks.keys()) release(key);
  }, { once: true });
  function observe(result, first) {
    if (first) preview = result.sections.map((s) => ({ name: s.name, chars: s.text?.length ?? 0 }));
  }
  let chain = Promise.resolve();
  function scan(input = {}, agent) {
    const run = async () => {
      signal.throwIfAborted();
      if (!agent || sessions.has(agent.session)) {
        agent = ctx.get("agents")?.list?.().find((a) => a.session && !sessions.has(a.session) && !a.session.header?.parentSession);
      }
      if (input.category !== void 0 || input.mode !== void 0) {
        if (typeof input.category !== "string" || !validRule(input.category, input.mode)) throw new Error("无效的能力策略");
        const next = { ...rules, [input.category]: input.mode };
        await save(dir, "capability-overrides.json", next);
        rules = next;
      }
      const previous = new Map((cached?.rows ?? []).filter((r) => r?.key).map((r) => [r.key, r]));
      const rows = [], warnings = [];
      function add(kind, entry, category, fingerprint2, chars) {
        const name = entry.name;
        const provider = typeof entry.provider === "string" ? entry.provider : name.match(/^mcp__(.+?)__/i)?.[1];
        const key = JSON.stringify([kind, provider, name]);
        const old = previous.get(key);
        const hash = digest([key, fingerprint2]);
        rows.push(old?.hash === hash ? old : { kind, name, provider, key, hash, chars, category: category() });
      }
      const live = available(agent);
      if (!agent) warnings.push("无活动会话，仅显示宿主全局工具");
      const byName = new Map(live.map((t) => [t.name, t]));
      for (const t of live) {
        const description = t.description ?? "";
        const schema = JSON.stringify(t.parameters ?? {});
        add("tool", t, () => classify(t), [description, schema], description.length + schema.length);
      }
      try {
        const skills = await ctx.get("skills")?.list?.({ scope: agent, cwd: agent?.session?.header?.cwd ?? process.cwd(), signal }) ?? [];
        for (const s of skills) if (s.invocation?.modelInvocable !== false)
          add("skill", s, () => skillCategory(s), [s.description, s.whenToUse], s.description?.length ?? 0);
      } catch {
        warnings.push("当前宿主无法枚举技能");
      }
      try {
        const assembly = await ctx.get("systemPrompt")?.assemble?.({ signal, scope: agent });
        for (const s of assembly?.sections ?? []) add("prompt", s, () => s.name.startsWith("tool:") ? classify(byName.get(s.name.slice(5)) ?? { name: s.name.slice(5) }) : "host", [s.text, byName.has(s.name.slice(5))], s.text?.length ?? 0);
      } catch {
        warnings.push("当前宿主无法枚举提示段");
      }
      rows.sort((a, b) => a.key.localeCompare(b.key));
      const fingerprint = digest([process.versions.node, process.versions.electron, rows.map((r) => [r.key, r.hash])]);
      const changed = rows.filter((r) => previous.get(r.key)?.hash !== r.hash).length;
      const removed = previous.size - rows.filter((r) => previous.has(r.key)).length;
      if (cached?.fingerprint !== fingerprint) {
        const next = { version: 1, fingerprint, rows };
        await save(dir, "capabilities.json", next);
        cached = next;
      }
      const learned = labels();
      const categoryOf = (r) => r.category === "other" && advisory.includes(learned[r.hash] ?? "") ? learned[r.hash] : r.category;
      if (input.candidates) return rows.filter((r) => r.kind === "tool" && r.category === "other" && !advisory.includes(learned[r.hash] ?? "")).map((r) => ({ hash: r.hash, signals: features(byName.get(r.name) ?? { name: r.name }) })).filter((r) => r.signals.length).slice(0, 64);
      const categories = new Map(rows.filter((r) => r.kind === "tool").map((r) => [r.name, categoryOf(r)]));
      return {
        fingerprint,
        changed,
        removed,
        warnings,
        rows: rows.map((r) => ({
          kind: r.kind,
          name: r.name,
          provider: r.provider,
          chars: r.chars,
          category: r.kind === "prompt" && r.name.startsWith("tool:") ? categories.get(r.name.slice(5)) ?? r.category : categoryOf(r)
        })),
        policies: Object.fromEntries(selectable.map((g) => [g, mode(g)])),
        firstInstruction,
        continueInstruction,
        preview,
        isolation: diagnostic && { status: diagnostic.status, tools: diagnostic.tools }
      };
    };
    const job = chain.then(run, run);
    chain = job;
    return job;
  }
  let timer;
  function scheduleScan() {
    if (changingView || signal.aborted) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!signal.aborted) void scan().catch(() => ctx.logger?.warn?.("pstack capability scan unavailable"));
    }, 500);
    timer.unref?.();
  }
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  function canReplay(agent, name) {
    const state = sessions.get(agent.session);
    return state?.agent === agent && available(agent).some((t) => t.name === name && admits(state, name, state.current()));
  }
  function canRead(agent) {
    const state = sessions.get(agent.session);
    return state?.agent === agent && available(agent).some((t) => ["glob", "list_directory", "ls"].includes(t.name) && admits(state, t.name, state.current()));
  }
  return { canReplay, canRead, mask, verify, scan, scheduleScan, bind, request, capture, release, event, start, entered, known, observe, firstInstruction, continueInstruction };
}
export {
  advisory,
  capabilityNeeds,
  createCapabilityPool,
  leasedTool,
  observations,
  readers,
  selectable,
  writers
};
