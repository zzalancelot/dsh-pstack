// Generated from src/host by npm run build.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { isRecord } from "../shared/contracts.mjs";
import { MODE_SKILL, MODE_OFF_SKILL, renderSettings, normalizeConfig } from "./settings.mjs";
import { routeHealth } from "./model-catalog.mjs";
function isEntry(value) {
  return isRecord(value) && ["name", "description", "group", "body", "resourceBase"].every((key) => typeof value[key] === "string") && (value.whenToUse === void 0 || typeof value.whenToUse === "string") && (value.modelInvocable === void 0 || typeof value.modelInvocable === "boolean");
}
const PROVIDER_NAME = "pstack";
const BUNDLED_RANK = 600;
const PILL_SKILL = "pill";
const ASSETS_DIR = fileURLToPath(new URL("../assets/", import.meta.url));
const REGISTRY_FILE = new URL("../assets/registry.json", import.meta.url);
let registryCache;
async function loadRegistry() {
  if (registryCache !== void 0) return registryCache;
  const registry = JSON.parse(await readFile(REGISTRY_FILE, "utf8"));
  if (!isRecord(registry) || !Array.isArray(registry.entries) || !registry.entries.every(isEntry)) {
    throw new Error("Invalid bundled pstack skill registry");
  }
  registryCache = registry.entries;
  return registryCache;
}
function buildCandidates(entries, settings, nativeExit) {
  const byName = /* @__PURE__ */ new Map();
  for (const entry of entries) {
    const isMode = entry.group === "router" || entry.name === MODE_SKILL;
    const name = isMode ? MODE_SKILL : entry.name;
    const bodyPath = `${ASSETS_DIR}${entry.body}`;
    byName.set(name, {
      name,
      description: entry.description,
      ...entry.whenToUse === void 0 ? {} : { whenToUse: entry.whenToUse },
      invocation: {
        // Native exit owns its palette entry; skill-only hosts keep a fallback.
        modelInvocable: isMode ? settings.autoInvoke : entry.modelInvocable === true,
        // Only the mode control, its exit fallback, and the pill generator are
        // exposed as human slash commands. The remaining bundled skills are
        // playbooks selected by the mode agent.
        userInvocable: isMode || entry.name === PILL_SKILL || entry.name === MODE_OFF_SKILL && !nativeExit
      },
      provider: PROVIDER_NAME,
      source: "bundled",
      resourceBase: { kind: "directory", path: entry.resourceBase === "./" ? ASSETS_DIR : `${ASSETS_DIR}${entry.resourceBase}` },
      rank: BUNDLED_RANK,
      locator: { name, body: bodyPath, mode: isMode },
      path: bodyPath
    });
  }
  const mode = byName.get(MODE_SKILL);
  if (mode !== void 0) {
    for (const alias of settings.aliases) {
      if (byName.has(alias)) continue;
      byName.set(alias, { ...mode, name: alias, locator: { ...mode.locator, name: alias } });
    }
  }
  return byName;
}
function createProvider(ctx, settings, nativeExit, collaboration, runtime) {
  let cachedNames;
  async function candidates() {
    if (cachedNames !== void 0) return cachedNames;
    cachedNames = buildCandidates(await loadRegistry(), settings, nativeExit);
    return cachedNames;
  }
  return {
    name: PROVIDER_NAME,
    async list() {
      return [...(await candidates()).values()];
    },
    async get(candidate) {
      const known = (await candidates()).get(candidate.name);
      if (known === void 0 || known.locator.body !== candidate.locator?.body) {
        throw new Error(`pstack does not serve a skill named ${String(candidate.name)}`);
      }
      const body = await readFile(known.locator.body, "utf8");
      return {
        name: known.name,
        description: known.description,
        ...known.whenToUse === void 0 ? {} : { whenToUse: known.whenToUse },
        invocation: known.invocation,
        provider: known.provider,
        source: known.source,
        resourceBase: known.resourceBase,
        path: known.path,
        content: known.locator.mode ? `${body}${renderSettings(settings, await routeHealth(ctx, settings), collaboration.enabled)}
Session checks: ${runtime.enabled ? "Delegation checks the binding automatically. Use pstack_verify if configured, then pstack_closeout." : "runtime checks unavailable; session authorization and independent verification are NOT VERIFIED."}
` : body
      };
    }
  };
}
export {
  createProvider
};
