// Generated from src/host by npm run build.
function workerPreflightNotice(result) {
  const issues = [...result.entryAuthorization?.issues ?? []];
  if (result.status !== "ready") issues.push(result.message || result.status);
  for (const [key, row] of Object.entries(result.pools ?? {})) {
    if (row.status === "blocked") issues.push(key + " pool blocked");
  }
  if (!issues.length) return "";
  const scope = result.entryAuthorization?.status === "skipped" && result.entryAuthorization.issues?.length ? " Sub-model authorization affects delegation only. Continue authorized local checks. Never skip a required reviewer or use an unauthorized model." : "";
  return "pstack preflight: " + [...new Set(issues)].join(" | ") + scope;
}
function preflightNotice(result, entering) {
  const { authorization, project, entryAuthorization: entry } = result;
  const routes = [];
  const indices = /* @__PURE__ */ new Map();
  const catalogue = new Map(result.health?.map((row) => [row.route, row]));
  function reference(row) {
    if (row.status === "inherit") return "inherit";
    const info = catalogue.get(row.route);
    const item = {
      route: row.route,
      effort: row.effort || void 0,
      status: row.status,
      defaultEffort: info?.defaultEffort || void 0,
      advertisedEfforts: row.status === "available" ? void 0 : info?.efforts,
      mechanism: row.mechanism,
      path: row.path,
      reason: row.reason === authorization.reason ? void 0 : row.reason,
      spawnVerified: row.spawnVerified,
      observed: row.spawnObservation ?? void 0
    };
    const key = JSON.stringify(item);
    if (!indices.has(key)) indices.set(key, routes.push(item) - 1);
    return indices.get(key);
  }
  const bindings = (rows2) => Object.fromEntries(Object.entries(rows2).map(([name, row]) => [name, reference(row)]));
  const rows = {
    roles: bindings(result.roles),
    extraBindings: Object.keys(result.extraBindings).length ? bindings(result.extraBindings) : void 0,
    pools: Object.fromEntries(Object.entries(result.pools).map(([tier, pool]) => [
      tier,
      pool.status === "empty" ? "empty" : {
        status: pool.status,
        candidates: pool.candidates.map(reference),
        selected: pool.selected ? reference(pool.selected) : null
      }
    ])),
    routes: routes.length ? routes : void 0,
    project
  };
  const bound = new Set(routes.map((row) => row.route));
  function scoped(policy) {
    if (!Array.isArray(policy?.routes) || policy.routes.length <= 16) return policy;
    const { routes: allowed, ...rest } = policy;
    return { ...rest, configuredRoutes: allowed.filter((route) => bound.has(route)), totalRoutes: allowed.length };
  }
  return [
    "pstack preflight. Only available/inherit. Empty pools inherit." + (routes.length ? " Zero-based routes. Past spawns prove no current work." : ""),
    JSON.stringify({ status: result.status, authorization: scoped(authorization), ...rows, entryAuthorization: scoped(entry) }),
    result.status !== "ready" && result.message,
    entering && entry && "Repeat entryAuthorization.message and any issues publicly.",
    "Disclose substitutes via fallbackReason. Report actualRoutes and degradation. After code run configured pstack_verify then pstack_closeout."
  ].filter(Boolean).join("\n");
}
function reviewNotice(args, value) {
  if (!value.evidence || !Array.isArray(value.diagnostics?.recentEvents)) return value;
  const { recentEvents, ...diagnostics } = value.diagnostics;
  const view = { ...value, diagnostics: { ...diagnostics, eventsInEvidence: recentEvents.length } };
  if (args?.scope === value.taskScope) delete view.taskScope;
  if (value.verdict === "PASS" && !value.reused && diagnostics.exitCode === 0 && !diagnostics.signal && !diagnostics.spawnError && !diagnostics.categories?.length) {
    view.diagnostics = {
      eventsInEvidence: recentEvents.length,
      durationMs: diagnostics.durationMs,
      commandCount: diagnostics.timings?.commandCount,
      exitCode: 0
    };
    delete view.cacheKey;
  }
  return view;
}
const unchanged = "pstack preflight unchanged.";
function retainedNotice(session, text, entering) {
  if (entering) return text;
  const messages = session.deriveMessages();
  for (let i = messages.length - 1; i >= 0; i--) {
    const { source, content } = messages[i] ?? {};
    if (source?.kind === "compact-checkpoint" || source?.kind === "skill-invocation") break;
    if (source?.kind !== "pstack-audit" || source.archive) continue;
    const previous = content?.[0]?.text;
    if (previous === unchanged) continue;
    return previous === text ? unchanged : text;
  }
  return text;
}
function closeoutNotice(value) {
  if (!value.coordinator || !value.writingEvidence?.length) return value;
  const { writingEvidence, ...receipt } = value;
  const groups = /* @__PURE__ */ new Map();
  for (const { route, actor, path, tool, sessionId } of writingEvidence) {
    const key = JSON.stringify([route, actor, path, tool, sessionId]);
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { route, actor, path, tool, sessionId, count: 1 });
  }
  return { ...receipt, writes: [...groups.values()] };
}
const reentry = "Reapply the identical /pstack instructions and settings above.";
function retainedEntry(session, incoming, aliases) {
  const history = session.deriveMessages();
  const names = /* @__PURE__ */ new Set(["pstack", ...aliases]);
  return incoming.map((message) => {
    const { source, content } = message;
    if (source?.kind !== "skill-invocation" || source.form !== "instructions" || !names.has(source.name) || content?.length !== 1 || content[0]?.type !== "text" || !content[0].text.includes("## Active settings")) return message;
    for (let i = history.length - 1; i >= 0; i--) {
      const previous = history[i];
      if (!previous) continue;
      if (previous.source?.kind === "compact-checkpoint") break;
      if (previous.source?.kind !== "skill-invocation") continue;
      if (previous.source.name !== source.name || previous.source.form !== "instructions") break;
      if (previous.content?.length !== 1 || previous.content[0]?.type !== "text") break;
      if (previous.content[0].text === reentry) continue;
      if (previous.content[0].text !== content[0].text) break;
      return { ...message, content: [{ type: "text", text: reentry }] };
    }
    return message;
  });
}
export {
  closeoutNotice,
  preflightNotice,
  retainedEntry,
  retainedNotice,
  reviewNotice,
  workerPreflightNotice
};
