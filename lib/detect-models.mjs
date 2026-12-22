// Generated from src/host by npm run build.
import { existsSync, readFileSync, accessSync, statSync, constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
function readIfPresent(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}
function routesFrom(text) {
  const routes = [];
  const pairs = text.matchAll(/provider:\s*([\w.-]+)\s*\n\s*model:\s*([\w.-]+)/g);
  for (const [, provider, model] of pairs) routes.push(`${provider}/${model}`);
  const defaultMatch = /agent-default-model:\s*\n\s*provider:\s*([\w.-]+)\s*\n\s*model:\s*([\w.-]+)/.exec(text);
  if (defaultMatch !== null) routes.push(`${defaultMatch[1]}/${defaultMatch[2]}`);
  return routes;
}
function keysFrom(text) {
  const keys = [];
  for (const [, name] of text.matchAll(/^ {1,4}([A-Z][A-Z0-9_]{2,}):/gm)) if (name) keys.push(name);
  return keys;
}
function detectLocalClis(options = {}) {
  const overrides = options.overrides ?? {};
  const home = options.home ?? process.env.DSH_HOME ?? join(homedir(), ".dsh");
  const profile = options.profile ?? process.env.DSH_PROFILE ?? "desktop";
  const files = [
    join(home, "settings.yaml"),
    join(home, "settings.yaml.imported"),
    join(home, "profiles", profile, "settings.yaml")
  ];
  const found = /* @__PURE__ */ new Map();
  for (const path of files) {
    const text = readIfPresent(path);
    if (text === "") continue;
    for (const match of text.matchAll(/- id:\s*([\w.-]+)\s*\n\s*(?:enabled:\s*(\w+)\s*\n\s*)?command:\s*([\w./-]+)/g)) {
      const [, id, enabled, command] = match;
      if (!id || !command || found.has(id)) continue;
      const override = typeof overrides[id] === "string" ? overrides[id].trim() : "";
      const resolved = override === "" ? resolveCommand(command) : resolveCommand(override);
      found.set(id, {
        id,
        command,
        args: ["acp"],
        enabled: enabled === void 0 ? true : enabled !== "false",
        ...resolved,
        ...override === "" ? {} : { override }
      });
    }
  }
  return [...found.values()];
}
const KNOWN = [
  ["codex", ["codex"]],
  ["cursor-agent", ["cursor"]],
  ["agent", ["cursor"]],
  ["kimi", ["kimi"]],
  ["claude", ["claude"]],
  ["gemini", ["gemini"]],
  ["opencode", ["opencode"]],
  ["aider", ["aider"]]
];
const APP_HINTS = [
  "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin",
  "/Applications/Cursor.app/Contents/Resources/app/bin",
  "/opt/homebrew/bin",
  "/usr/local/bin"
];
function scanLocalClis() {
  const dirs = [...(process.env.PATH ?? "").split(":").filter((dir) => dir !== ""), ...APP_HINTS];
  const seen = /* @__PURE__ */ new Map();
  for (const [command, ids] of KNOWN) {
    const found = dirs.map((dir) => join(dir, command)).find((candidate) => existsSync(candidate));
    if (found === void 0) continue;
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.set(id, { id, command, path: found, available: true, source: "scan" });
    }
  }
  return [...seen.values()];
}
function resolveCommand(command) {
  if (command.includes("/")) {
    return existsSync(command) ? { available: true, path: command } : { available: false };
  }
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (dir === "") continue;
    const candidate = join(dir, command);
    if (existsSync(candidate)) return { available: true, path: candidate };
  }
  return { available: false };
}
function resolveCli(settings, id) {
  const extra = String(settings.extraClis ?? "").split("\n").find((line) => line.split("=")[0]?.trim() === id);
  const override = settings.cliPaths?.[id]?.trim();
  const local = detectLocalClis().find((cli) => cli.id === id);
  const scanned = scanLocalClis().find((cli) => cli.id === id);
  const command = override || (extra ? extra.slice(extra.indexOf("=") + 1).trim() : "") || local?.path || scanned?.path || id;
  if (settings.disabledClis?.includes(id)) return { id, path: command, available: false };
  const resolved = resolveCommand(command);
  try {
    if (!resolved.path) throw new Error("not found");
    accessSync(resolved.path, constants.X_OK);
    if (!statSync(resolved.path).isFile()) throw new Error("not a file");
    return { id, path: resolved.path, available: true };
  } catch {
    return { id, path: resolved.path ?? command, available: false };
  }
}
function detectModels(options = {}) {
  const home = options.home ?? process.env.DSH_HOME ?? join(homedir(), ".dsh");
  const profile = options.profile ?? process.env.DSH_PROFILE ?? "desktop";
  const candidates = [
    join(home, "settings.yaml"),
    join(home, "settings.yaml.imported"),
    join(home, "profiles", profile, "settings.yaml")
  ];
  const routes = /* @__PURE__ */ new Set();
  const sources = [];
  for (const path of candidates) {
    const text = readIfPresent(path);
    if (text === "") continue;
    sources.push(path);
    for (const route of routesFrom(text)) routes.add(route);
  }
  const credentials = readIfPresent(join(home, ".credentials.yaml"));
  const keys = credentials === "" ? [] : [...new Set(keysFrom(credentials))];
  return { routes: [...routes].sort(), keys, sources };
}
function configuredCliIds(settings) {
  const ids = new Set([...detectLocalClis(), ...scanLocalClis()].map((cli) => cli.id));
  for (const [id, path] of Object.entries(settings.cliPaths ?? {})) {
    if (/^[a-z0-9][a-z0-9-]*$/.test(id) && typeof path === "string" && path.trim()) ids.add(id);
  }
  for (const line of String(settings.extraClis ?? "").split("\n")) {
    const [rawId, ...rest] = line.split("="), id = (rawId ?? "").trim();
    if (/^[a-z0-9][a-z0-9-]*$/.test(id) && rest.join("=").trim()) ids.add(id);
  }
  return [...ids];
}
function mergedClis(settings) {
  const byId = /* @__PURE__ */ new Map();
  for (const cli of detectLocalClis({ overrides: settings.cliPaths })) {
    byId.set(cli.id, { ...cli, source: "acp" });
  }
  for (const line of String(settings.extraClis ?? "").split("\n")) {
    const [rawId, ...rest] = line.split("=");
    const id = (rawId ?? "").trim();
    const path = rest.join("=").trim();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || path === "" || byId.has(id)) continue;
    byId.set(id, { id, command: path, path, available: existsSync(path), source: "extra" });
  }
  for (const cli of scanLocalClis()) {
    if (!byId.has(cli.id)) byId.set(cli.id, cli);
  }
  for (const [id, path] of Object.entries(settings.cliPaths ?? {})) {
    if (path) byId.set(id, { ...byId.get(id), command: path, ...resolveCli({ cliPaths: { [id]: path } }, id), source: "override" });
  }
  return [...byId.values()].filter((cli) => cli.available === true && typeof cli.path === "string").sort((a, b) => a.id.localeCompare(b.id));
}
export {
  configuredCliIds,
  detectLocalClis,
  detectModels,
  mergedClis,
  resolveCli,
  scanLocalClis
};
