// Generated from src/host by npm run build.
import { stageDefaults } from "../shared/contracts.mjs";
import { detectModels, detectLocalClis, mergedClis } from "./detect-models.mjs";
import { routeDisabled, supportsCliModel, validCliModel, validCliList, validProviderList, ROLES as roles, POOLS as tiers } from "../shared/models.mjs";
const MODE_SKILL = "pstack";
const MODE_OFF_SKILL = "pstack-off";
const DETECTED = detectModels();
const LOCAL_CLIS = detectLocalClis();
const ROLES = roles.map(({ key, label, shape, upstream }) => ({ key, label, shape, upstream }));
const POOLS = tiers.map(({ key, label, hint, detail }) => ({ key, label, hint: hint + "：" + detail }));
const LEGACY_ROLES = {
  code: "feature-refactoring",
  judgment: "judgment-and-prose",
  verification: "interrogate-reviewers",
  requirements: "judgment-and-prose",
  fanout: "swarm-workers"
};
const LEGACY_POOLS = {
  "arena-runners": "strong",
  "arena-cross-judge": "strong",
  "swarm-workers": "weak",
  "interrogate-reviewers": "medium"
};
const ceilings = {
  acceptanceRounds: 1e3,
  modelCalls: 1e4,
  toolCalls: 1e5,
  failures: 100,
  revisions: 10
};
function validLimit(key, value) {
  return Object.hasOwn(stageDefaults, key) && typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= (ceilings[key] ?? 1e9);
}
const DEFAULTS = {
  stageLimits: stageDefaults,
  autoAuthorizeModels: true,
  disabledProviders: [],
  disabledClis: [],
  aliases: "",
  autoInvoke: false,
  decisionLog: "decisions.tsv",
  verificationBar: "standard",
  verificationModel: "",
  verificationCli: "",
  verificationTimeoutSeconds: 600,
  verificationEvidenceCharacters: 24e3,
  verificationMaxCommands: 4,
  verificationReuse: "reuse",
  extraClis: "",
  pools: { strong: "", medium: "", weak: "" },
  efforts: {},
  collaboration: "gated",
  humanConfirmation: false,
  discussionAgents: 3,
  workerPermissions: "inherit",
  persistentTeam: "off",
  defaultTaskMode: "standard",
  taskConcurrency: 0,
  exitCompactMinTokens: 8e3
};
function fields(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}
function integer(value, min, max, fallback) {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}
function normalizeLimits(value) {
  const input = fields(value);
  const result = { ...stageDefaults };
  for (const name of Object.keys(stageDefaults)) {
    if (validLimit(name, input[name])) result[name] = input[name];
  }
  return result;
}
function normalizeConfig(config) {
  const raw = fields(config);
  const input = { ...DEFAULTS, ...raw };
  const merged = {
    ...input,
    models: fields(input.models),
    pools: fields(raw.pools),
    efforts: fields(input.efforts)
  };
  const workerPermissions = merged.workerPermissions;
  const collaboration = merged.collaboration;
  const legacyReview = merged.models.verification;
  const verificationModel = typeof merged.verificationModel === "string" ? merged.verificationModel.trim() : "";
  const rawAliases = typeof raw.aliases === "string" ? raw.aliases : raw.aliases === void 0 && typeof raw.alias === "string" ? raw.alias : DEFAULTS.aliases;
  return {
    disabledClis: validCliList(merged.disabledClis) ? [...new Set(merged.disabledClis)].sort() : [],
    disabledProviders: validProviderList(merged.disabledProviders) ? [...new Set(merged.disabledProviders)].sort() : [],
    autoAuthorizeModels: merged.autoAuthorizeModels !== false,
    stageLimits: normalizeLimits(merged.stageLimits),
    workerPermissions: workerPermissions === "strict" || workerPermissions === "ask" ? workerPermissions : "inherit",
    teamRiskReview: merged.teamRiskReview === true,
    teamDeliveryMode: merged.teamDeliveryMode === "owner" && merged.persistentTeam === "standard" && merged.teamWorkspace === "git" && merged.teamBusiness === true && merged.teamATDD === true ? "owner" : "legacy",
    teamATDD: merged.teamATDD === true && merged.teamBusiness === true,
    teamBusiness: merged.teamBusiness === true,
    teamSpeculation: integer(merged.teamSpeculation, 0, 2, 0),
    teamWorkspace: merged.teamWorkspace === "git" ? "git" : "shared",
    teamGovernance: merged.teamGovernance === true,
    teamModels: integer(merged.teamModels, 1, 16, 4),
    teamWriters: integer(merged.teamWriters, 1, 8, 3),
    teamChecks: integer(merged.teamChecks, 1, 8, 2),
    teamElastic: merged.teamElastic === true && merged.persistentTeam === "standard",
    teamMinWorkers: integer(merged.teamMinWorkers, 0, 1, 0),
    teamMaxWorkers: integer(merged.teamMaxWorkers, 1, 8, 8),
    teamIdleSeconds: integer(merged.teamIdleSeconds, 1, 3600, 300),
    persistentTeam: merged.persistentTeam === "lite" || merged.persistentTeam === "standard" ? merged.persistentTeam : "off",
    defaultTaskMode: merged.defaultTaskMode === "full" ? "full" : "standard",
    taskConcurrency: merged.taskConcurrency === 0 ? 0 : typeof merged.taskConcurrency === "number" && Number.isFinite(merged.taskConcurrency) ? Math.max(1, Math.min(8, Math.trunc(merged.taskConcurrency))) : 0,
    verificationReuse: merged.verificationReuse === "off" ? "off" : "reuse",
    verificationMaxCommands: integer(merged.verificationMaxCommands, 1, 100, DEFAULTS.verificationMaxCommands),
    verificationEvidenceCharacters: integer(merged.verificationEvidenceCharacters, 1, 24e4, DEFAULTS.verificationEvidenceCharacters),
    verificationTimeoutSeconds: integer(merged.verificationTimeoutSeconds, 30, 1800, DEFAULTS.verificationTimeoutSeconds),
    additionalModels: Object.fromEntries(Object.entries(merged.models ?? {}).filter((entry) => !ROLES.some((role) => role.key === entry[0]) && typeof entry[1] === "string")),
    exitCompactMinTokens: typeof merged.exitCompactMinTokens === "number" && Number.isFinite(merged.exitCompactMinTokens) && merged.exitCompactMinTokens >= 0 ? Math.floor(merged.exitCompactMinTokens) : DEFAULTS.exitCompactMinTokens,
    aliases: rawAliases.split(",").map((name) => name.trim()).filter((name) => name !== "" && name !== MODE_SKILL),
    autoInvoke: merged.autoInvoke === true,
    decisionLog: typeof merged.decisionLog === "string" && merged.decisionLog.trim() !== "" ? merged.decisionLog.trim() : DEFAULTS.decisionLog,
    verificationBar: merged.verificationBar === "strict" ? "strict" : "standard",
    cliModels: Object.fromEntries(Object.entries(fields(merged.cliModels)).filter((entry) => supportsCliModel(entry[0]) && (entry[1] === "" || validCliModel(entry[1])))),
    cliPaths: Object.fromEntries(Object.entries(merged.cliPaths ?? {}).filter((entry) => /^[a-z0-9][a-z0-9-]*$/.test(entry[0]) && typeof entry[1] === "string").map(([id, value]) => [id, value.trim()])),
    extraClis: typeof merged.extraClis === "string" ? merged.extraClis : "",
    pools: Object.fromEntries(
      POOLS.map(({ key }) => {
        const written = Object.prototype.hasOwnProperty.call(merged.pools ?? {}, key);
        const own = merged.pools?.[key];
        const resolved = typeof own === "string" ? own.trim() : "";
        if (written) return [key, resolved];
        for (const [oldKey, pool] of Object.entries(LEGACY_POOLS)) {
          if (pool !== key) continue;
          const legacy = merged.models?.[oldKey];
          if (typeof legacy === "string" && legacy !== "" && legacy !== "inherit") return [key, legacy];
        }
        if (key === "medium" && typeof merged.reviewPanel === "string" && merged.reviewPanel.trim() !== "") {
          return [key, merged.reviewPanel.trim()];
        }
        return [key, ""];
      })
    ),
    collaboration: collaboration === "always" || collaboration === "per-task" ? collaboration : "gated",
    humanConfirmation: merged.humanConfirmation === true,
    discussionAgents: integer(merged.discussionAgents, 1, 5, DEFAULTS.discussionAgents),
    efforts: Object.fromEntries(
      ROLES.map(({ key }) => {
        const value = merged.efforts?.[key];
        return [key, typeof value === "string" ? value.trim() : ""];
      })
    ),
    verificationModel,
    verificationCli: verificationModel ? "" : raw.verificationCli === void 0 && typeof legacyReview === "string" && legacyReview.startsWith("cli:") ? legacyReview.slice(4).trim() : typeof merged.verificationCli === "string" ? merged.verificationCli.trim() : "",
    models: Object.fromEntries(
      ROLES.map(({ key }) => {
        const written = Object.prototype.hasOwnProperty.call(merged.models ?? {}, key);
        if (written) {
          const value = merged.models[key];
          return [key, typeof value === "string" && value !== "" ? value : "inherit"];
        }
        for (const [oldKey, target] of Object.entries(LEGACY_ROLES)) {
          if (target !== key) continue;
          const legacy = merged.models?.[oldKey];
          if (typeof legacy === "string" && legacy !== "" && legacy !== "inherit") return [key, legacy];
        }
        return [key, "inherit"];
      })
    )
  };
}
function renderSettings(settings, health, collaborationPanel = false) {
  const roles2 = Object.fromEntries(ROLES.map(({ key }) => {
    const route = settings.models[key] || "inherit";
    const effort = settings.efforts[key];
    return [key, effort && !route.includes("@") && route !== "inherit" && !route.startsWith("cli:") ? `${route}@${effort}` : route];
  }));
  const gates = {
    gated: "Only after invocation, for this conversation.",
    "per-task": "Only this task. Ordinary follow-ups need fresh invocation.",
    always: "Active even before invocation."
  };
  const lines = [
    "\n## Active settings",
    `/${MODE_SKILL}${settings.aliases.map((alias) => " /" + alias).join(" ")}. Auto-invoke ${settings.autoInvoke ? "on" : "off"}. Collaboration: ${gates[settings.collaboration]} /${MODE_OFF_SKILL} overrides all gates until explicit re-entry. Handle ordinary follow-ups yourself using the compacted summary as needed.`,
    `Append one row per decision to ${JSON.stringify(settings.decisionLog)}. Verification bar: ${settings.verificationBar}.`,
    settings.verificationBar === "strict" && "Without pasted command output report NOT VERIFIED.",
    `Default task mode ${settings.defaultTaskMode}, concurrency ${settings.taskConcurrency || "unlimited"}. Discussion participant limit: ${settings.discussionAgents} per stage including pending and nested. Work defaults to limit, review to one.`,
    collaborationPanel ? "pstack_collaboration available." : "Host live panels are unavailable. Report inline.",
    settings.humanConfirmation ? "Human confirmation required. Finish, expose buttons and wait for user selection before continuing." : "Choose by evidence.",
    `Host model auto-authorization ${settings.autoAuthorizeModels ? "enabled" : "disabled"}. Report actual entry audit and issues. Session preflight controls access.`,
    Object.values(settings.cliModels ?? {}).some(Boolean) && `CLI --model overrides: ${JSON.stringify(settings.cliModels)}. Pool cli:id@model takes precedence.`,
    settings.disabledClis?.length && `Disabled CLIs (do not invoke): ${JSON.stringify(settings.disabledClis)}`,
    settings.disabledProviders?.length && `Disabled providers (never dispatch or inherit): ${JSON.stringify(settings.disabledProviders)}`,
    `Roles (provider/model@effort): ${JSON.stringify(roles2)}`,
    `Pools: ${JSON.stringify(settings.pools)}`,
    "Arena strong + medium across vendors. Cross-review strong outside author vendor. Swarm weak. Adversaries medium across vendors."
  ];
  if (Object.keys(settings.additionalModels).length) {
    lines.push(`Extra bindings (canonical settings win, report CLI assignments): ${JSON.stringify(settings.additionalModels)}`);
  }
  if (health?.length) {
    lines.push(
      "Catalogue only, NOT session spawn authorization. Efforts and defaults or errors:",
      ...health.map((row) => JSON.stringify(row.served ? [row.route, row.efforts, row.defaultEffort] : [row.route, row.error]))
    );
  }
  const ids = [...new Set(Object.values(roles2).filter((route) => route.startsWith("cli:") && !routeDisabled(settings, route)).map((route) => route.slice(4)))];
  if (ids.length) {
    const clis = mergedClis(settings);
    lines.push(
      "CLI roles run separately with noninteractive flags. Ask once if unclear.",
      ...ids.map((id) => `${id}: ${clis.find((cli) => cli.id === id)?.path ?? "not on PATH"}`)
    );
  }
  if (settings.verificationModel) {
    lines.push(`Code requires pstack_verify (${settings.verificationModel}) before pstack_closeout. The reviewer sees only the evidence bundle and your scope. Include checks and results.`);
  } else if (settings.verificationCli) {
    lines.push(`Code requires pstack_verify (${settings.verificationCli}) before pstack_closeout. Exit zero alone cannot prove PASS or vendor independence.`);
  }
  return lines.filter(Boolean).join("\n") + "\n";
}
export {
  DEFAULTS,
  DETECTED,
  LEGACY_POOLS,
  LEGACY_ROLES,
  LOCAL_CLIS,
  MODE_OFF_SKILL,
  MODE_SKILL,
  POOLS,
  ROLES,
  normalizeConfig,
  renderSettings,
  stageDefaults,
  validLimit
};
