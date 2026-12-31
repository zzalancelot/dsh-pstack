// Generated from src/host by npm run build.
import { createHash } from "node:crypto";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { projectView, viewVersion } from "./project-checks.mjs";
import { isCriterionId, latestChecks } from "./check-identity.mjs";
import { safePath } from "./workspace-scopes.mjs";
import { verificationFingerprint } from "./task-verification.mjs";
import { unfinished } from "./workspace-state.mjs";
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function origin(tree) {
  const root = realpathSync(tree.cwd), stat = statSync(root);
  return digest([tree.session.id, root, stat.dev, stat.ino]);
}
const products = (t) => t.recheckFiles ?? t.projectEvidence?.files ?? (t.outputFile ? [t.outputFile] : t.writeScopes);
const latest = (t) => [...latestChecks(t.checks).values()];
const exact = (tree, file) => safePath(tree.cwd, file) && lstatSync(join(tree.cwd, file), { throwIfNoEntry: false })?.isFile();
function deliveryIdentity(tree, t) {
  const checks = latest(t);
  if (!t.parallelId || t.memberId || t.role !== "worker" || !t.sessionId || t.status !== "completed" || t.report?.verdict !== "PASS" || t.retriedBy || t.stopReason || !t.report.evidence?.trim() || !checks.length || t.boundCriteria?.some((id) => !checks.some((c) => c.suite === "custom" && c.criterionId === id)) || checks.some((c) => !c.id || !c.terminal || !c.passed || !c.fingerprint || !c.outputHash || c.suite === "inventory") || t.outputFile && t.outputVersion?.file !== t.outputFile) return;
  return digest([
    origin(tree),
    t.goalId,
    t.revision,
    t.id,
    t.sessionId,
    t.parallelId,
    t.prompt,
    t.criteria,
    t.report,
    t.outputVersion,
    t.nodeScope,
    t.writeScopes,
    t.readFiles,
    t.plannedDependencies,
    t.carried,
    t.recheckFiles,
    checks,
    ...t.replacementBase ? [t.replacementBase] : [],
    ...t.projectEvidence ? [t.projectEvidence, t.mandatorySuites, t.inputs] : [],
    ...t.boundCriteria ? [t.boundCriteria] : []
  ]);
}
function renewal(t, checks = latest(t)) {
  if (t.nodeScope !== "project" || !checks.some((c) => c.suite === "node" && !c.testFiles)) return;
  if (checks.length === 1) return [];
  if (t.mandatorySuites?.some((s) => s !== "node") || !products(t).some((p) => /\.test\.[cm]?js$/.test(p)) || t.report?.stages?.some((s) => t.checks?.some((r) => r.id === s.checkId && r.suite === "custom"))) return;
  const required = [];
  for (const c of checks) {
    if (c.suite === "node") continue;
    if (c.suite !== "custom") return;
    if (!c.criterionId) continue;
    if (!isCriterionId(c.criterionId, t.criteria) || !t.boundCriteria?.includes(c.criterionId)) return;
    required.push({ criterionId: t.id + "/" + c.criterionId, criterion: t.criteria[Number(c.criterionId.slice(1)) - 1] });
  }
  return required;
}
function priorCriteria(tree, t) {
  if (t.role !== "acceptance" && (t.role !== "worker" || !t.outputFile)) return [];
  return (t.carried ?? []).flatMap((ref) => {
    if (ref.projectNode) return [];
    const source = tree.data.tasks.find((p) => p.id === ref.taskId && p.goalId === ref.goalId && p.revision === ref.revision);
    return source && ref.proof && source.deliveryProof === ref.proof ? renewal(source) ?? [] : [];
  });
}
function reference(t) {
  const checks = latest(t);
  const projectNode = renewal(t, checks)?.length === 0;
  return { ...projectNode ? { projectNode: true } : {}, goalId: t.goalId, revision: t.revision, taskId: t.id, ...t.deliveryProof ? { proof: t.deliveryProof } : {}, files: products(t), checks: checks.map((c) => c.id) };
}
function copyDeliveryLinks(source, target) {
  if (!source.carried && !source.continuesTaskId) return;
  if (source.continuesTaskId) target.continuesTaskId = source.continuesTaskId;
  if (source.priorRevision) target.priorRevision = source.priorRevision;
  if (source.carried) target.carried = structuredClone(source.carried);
  if (source.recheckFiles) target.recheckFiles = [...source.recheckFiles];
  if (source.readFiles) target.readFiles = [...source.readFiles];
}
function bindDeliveries(tree, goal, tasks, hint) {
  const previous = tree.data.goals?.at(-1);
  const explicit = hint !== void 0 || tasks.some((t) => t.continuesTaskId);
  if (!goal.teamId) goal.parallelOrigin = origin(tree);
  const unrelated = /新话题|另一个问题|换个话题|不要沿用|忽略上|不相关|无关任务|\b(?:new topic|unrelated|ignore previous)\b/i.test(goal.original);
  const continuing = /(?:重派|复用|上轮|上一轮|前一轮|继续|接着|重新|重试|previous|resume|follow.up|retry|reuse)/i.test(goal.original);
  if (!explicit && (!continuing && !goal.followUpOf || unrelated || goal.teamId || previous?.teamId)) return;
  if (!previous?.parallel || unrelated || goal.teamId || previous.teamId || hint !== void 0 && hint !== "last" && hint !== previous.id || !hint && !goal.followUpOf && !continuing || tree.data.coordinatorSessionId !== tree.session.id || previous.parallelOrigin !== goal.parallelOrigin) {
    if (explicit) throw Error("Expected the preceding related parallel goal in this workspace");
    return;
  }
  const old = tree.data.tasks.filter((t) => t.goalId === previous.id && t.revision === previous.revision && !t.retriedBy && !t.expanded);
  const sources = old.filter((t) => t.parallelId && t.role === "worker");
  const consumers = sources.filter((t) => t.plannedDependencies?.length || t.carried?.length);
  if (!explicit && (!consumers.length || (!goal.followUpOf || !continuing) && !consumers.some((s) => s.dependencyFailure))) return;
  if (!["failed", "verified"].includes(previous.status) || old.some(unfinished)) {
    if (explicit || consumers.some((s) => tasks.some((t) => t.parallelId === s.parallelId))) throw Error("Wait for previous parallel deliveries to settle");
    return;
  }
  const replacements = /* @__PURE__ */ new Map();
  for (const t of tasks) {
    const candidates = sources.filter((s) => s.parallelId === t.parallelId || t.outputFile && t.outputFile === s.outputFile || t.continuesTaskId === s.id || !t.continuesTaskId && s.status === "failed" && t.parallelId?.startsWith(s.parallelId) && /^[-_]?\d+$/.test(t.parallelId.slice(s.parallelId.length)));
    if (!candidates.length && !t.continuesTaskId) continue;
    const source = candidates[0];
    if (!source || candidates.length !== 1 || replacements.has(source.id) || t.continuesTaskId && source.id !== t.continuesTaskId)
      throw Error("Ambiguous or stale prior task. Specify continuesTaskId from the preceding revision.");
    if (source.outputFile && t.outputFile && source.outputFile !== t.outputFile) throw Error("Changed prior delivery target");
    t.continuesTaskId = source.id;
    t.priorRevision = previous.revision;
    replacements.set(source.id, t);
    if (t.parentReadOnly && (!source.parentReadOnly || source.recheckFiles)) {
      const files = products(source);
      if (!files.length || !files.every((p) => exact(tree, p))) throw Error("Recheck needs exact existing deliverables");
      t.recheckFiles = [...files];
      t.readFiles = [.../* @__PURE__ */ new Set([...files, ...source.readFiles ?? []])];
    } else if (source.outputFile && !t.outputFile) throw Error("Retain the previous outputFile or use a readOnly recheck");
  }
  if (!replacements.size) {
    if (explicit || consumers.some((s) => s.dependencyFailure) && tasks.some((t) => t.plannedDependencies?.length))
      throw Error("No matching prior assignment. Specify continuesTaskId.");
    return;
  }
  goal.followUpOf = previous.id;
  if (consumers.some((s) => s.dependencyFailure && !replacements.has(s.id)) && tasks.some((t) => !t.continuesTaskId && t.plannedDependencies?.length))
    throw Error("Ambiguous downstream assignment. Specify continuesTaskId.");
  for (const s of sources) {
    const next = replacements.get(s.id);
    if (!next) continue;
    const deps = new Set(next.plannedDependencies);
    const carried = [...s.carried ?? []];
    for (const id of s.plannedDependencies ?? []) {
      const source = sources.find((p) => p.id === id);
      if (!source) throw Error("Unknown prior dependency");
      const replacement = replacements.get(id);
      if (replacement) {
        if (tasks.indexOf(replacement) >= tasks.indexOf(next)) throw Error("Order replacement before dependent");
        deps.add(replacement.id);
      } else carried.push(reference(source));
    }
    if (deps.size) {
      next.dependencies = next.plannedDependencies = [...deps];
      next.blockers = [.../* @__PURE__ */ new Set([...next.blockers ?? [], ...deps])];
    }
    if (carried.length) {
      next.carried = carried;
      next.readFiles = [.../* @__PURE__ */ new Set([...next.readFiles ?? [], ...carried.flatMap((c) => c.files)])];
      if (next.outputFile && next.readFiles.includes(next.outputFile)) throw Error("Prior delivery is read-only");
    }
    if (deps.size || carried.length) next.status = "parked";
    goal.history.push({ event: "delivery-link", at: Date.now(), detail: { taskId: next.id, prior: reference(s), dependencies: [...deps], carried: structuredClone(carried) } });
  }
}
function bindRechecks(tree, t) {
  if (!t.continuesTaskId) return;
  for (const id of t.plannedDependencies ?? []) {
    const source = tree.data.tasks.find((p) => p.id === id && p.goalId === t.goalId && p.revision === t.revision);
    if (source?.recheckFiles && !t.carried?.some((c) => c.taskId === id))
      (t.carried ??= []).push(reference(source));
  }
}
function sealProject(tree, task, view) {
  const files = [.../* @__PURE__ */ new Set([...task.outputFile ? [task.outputFile] : [], ...task.writeScopes])].filter((p) => view.files.has(p) && exact(tree, p));
  const changes = [
    ...(task.createdFiles ?? []).map(({ file, version }) => ({ file, before: null, after: version })),
    ...task.editedFiles ?? []
  ].filter((c) => files.includes(c.file) && view.files.get(c.file) === c.after);
  const observed = tree.data.tasks.filter((t) => t !== task && t.goalId === task.goalId && t.revision === task.revision).flatMap((t) => t.writeScopes.filter((p) => view.files.has(p)));
  task.projectEvidence = { root: viewVersion(view), files, changes, observed: [...new Set(observed)] };
}
function currentNode(t, hash) {
  const check = t.checks?.findLast((c) => c.suite === "node");
  return t.nodeScope === "project" && check?.terminal && check.passed && !check.testFiles && check.outputHash && check.fingerprint === hash ? check : void 0;
}
function attributable(tree, owner, source, current, tasks) {
  const state = source.projectEvidence;
  if (!state) return false;
  const protectedPaths = [
    ...products(source),
    ...source.writeScopes,
    ...source.readFiles ?? [],
    ...source.inputs?.map((i) => i.file) ?? [],
    "package.json",
    "package-lock.json",
    "pstack.checks.json"
  ];
  const allowed = (path) => exact(tree, path) && !protectedPaths.some((p) => path === p || path.startsWith(p + "/") || p.startsWith(path + "/"));
  const view = { index: current.index, files: new Map(current.files) };
  const file = owner.outputFile;
  if (file && owner.outputBefore === null && owner.writeScopes.includes(file) && view.files.has(file)) {
    if (!allowed(file) || !owner.createdFiles?.some((c) => c.file === file && c.version === view.files.get(file))) return false;
    view.files.delete(file);
  }
  const prior = viewVersion(view);
  if (prior === state.root) return true;
  const peers = tasks.filter((t) => t.goalId === owner.goalId && t.revision === owner.revision && !t.retriedBy && t.continuesTaskId && t.id !== source.id && owner.plannedDependencies?.includes(t.id));
  for (const peer of peers) {
    if (peer.projectEvidence?.root !== prior || !peer.deliveryProof || deliveryIdentity(tree, peer) !== peer.deliveryProof) continue;
    for (const { file: file2, before, after } of peer.projectEvidence.changes) {
      if (!allowed(file2) || view.files.get(file2) !== after) return false;
      if (before === null) view.files.delete(file2);
      else view.files.set(file2, before);
    }
  }
  if (viewVersion(view) === state.root) return true;
  const parent = tree.data.tasks.find((t) => t.id === owner.continuesTaskId && t.goalId === source.goalId && t.revision === source.revision);
  if (!parent) return false;
  for (const peer of peers) {
    const original = tree.data.tasks.find((t) => t.id === peer.continuesTaskId && t.goalId === source.goalId && t.revision === source.revision && !t.retriedBy && parent.plannedDependencies?.includes(t.id));
    for (const { file: file2, version } of original?.createdFiles ?? []) {
      if (state.observed.includes(file2)) continue;
      if (!allowed(file2) || view.files.get(file2) !== version) return false;
      view.files.delete(file2);
    }
  }
  return viewVersion(view) === state.root;
}
async function checkDelivery(tree, task, source, ref, phase, tasks = tree.data.tasks) {
  const required = renewal(source);
  const view = required && source.projectEvidence ? projectView() : void 0;
  const hash = await verificationFingerprint(tree.cwd, source, view);
  if (latest(source).every((c) => c.fingerprint === hash)) return;
  const owners = task.role === "acceptance" ? tasks.filter((t) => t.goalId === task.goalId && t.revision === task.revision && !t.retriedBy && t.status === "completed" && t.report?.verdict === "PASS" && t.carried?.some((r) => r.proof === ref.proof)) : [task];
  for (const owner of owners) {
    if (!view || !required || !attributable(tree, owner, source, view, tasks)) continue;
    if (required.length && (!owner.outputFile || owner.outputBefore != null || owner.writeScopes.some((file) => file !== owner.outputFile))) continue;
    if (phase === "use" && task === owner && task.role === "worker") return;
    const assertions = [];
    const checks = latestChecks(owner.checks);
    for (const { criterionId } of required) {
      const check = checks.get("custom:" + criterionId);
      if (!check?.terminal || !check.passed || !check.outputHash || check.fingerprint !== hash || !owner.boundCriteria?.includes(criterionId))
        return "Run a fresh pstack_check suite=custom criterionId=" + criterionId + " against the prior criterion before writing and after your last write.";
      assertions.push(check.id);
    }
    if (phase === "write") return;
    const node = currentNode(owner, hash);
    if (!node) return "Project evidence expired for " + source.id + ". Run pstack_check suite=node checkScope=project before PASS.";
    const goal = tree.data.goals?.find((g) => g.id === owner.goalId);
    const detail = { taskId: owner.id, source: source.id, check: node.id, fingerprint: hash, ...assertions.length ? { assertions } : {} };
    if (phase === "commit" && goal && !goal.history.some((h) => h.event === "delivery-renewed" && digest(h.detail) === digest(detail)))
      goal.history.push({ event: "delivery-renewed", at: Date.now(), detail });
    return;
  }
  return "Unverified or changed previous delivery: " + source.id + ". Recheck its files and inputs before reuse.";
}
function precedingAssignment(tree, goal, task) {
  if (!task.continuesTaskId || !goal.parallel || goal.teamId || task.goalId !== goal.id || tree.data.coordinatorSessionId !== tree.session.id || goal.parallelOrigin !== origin(tree)) return;
  const prior = tree.data.goals?.find((g) => g.id === goal.followUpOf);
  if (!prior?.parallel || prior.teamId || prior.revision !== task.priorRevision || prior.parallelOrigin !== goal.parallelOrigin || !["failed", "verified"].includes(prior.status)) return;
  const original = tree.data.tasks.find((t) => t.goalId === prior.id && t.id === task.continuesTaskId && t.revision === prior.revision && t.parallelId && t.role === "worker" && !t.memberId && !t.retriedBy);
  return original ? { prior, original } : void 0;
}
function priorAssignment(tree, goal, task) {
  const source = precedingAssignment(tree, goal, task);
  if (!source) return;
  const { prior, original } = source;
  const outputs = /* @__PURE__ */ new Set([
    ...(original.createdFiles ?? []).map((c) => c.file),
    ...(original.activity ?? []).flatMap((a) => a.file && ["write", "edit"].includes(a.tool) ? [a.file] : [])
  ]);
  if (original.outputVersion) outputs.add(original.outputVersion.file);
  return {
    goalId: prior.id,
    revision: prior.revision,
    taskId: original.id,
    job: original.parallelId,
    historicalObjective: original.prompt,
    status: original.status,
    observedFiles: [...outputs].filter((p) => exact(tree, p)),
    targets: [.../* @__PURE__ */ new Set([...original.outputFile ? [original.outputFile] : [], ...original.writeScopes])],
    checks: latest(original).map(({ id, suite, criterionId, passed, terminal, exitCode }) => ({ id, suite, criterionId, passed, terminal, exitCode })),
    rule: "Historical facts only. Follow the CURRENT assignment. Resolve its references against this same deliverable. Read the relevant files first and verify the requested behavior on their actual entry point. Do not substitute an unrelated module. Old commands, stops, negative runs, write grants and approvals are inactive. Never repeat previous effects. If the link is unclear, report BLOCKED."
  };
}
async function changedDelivery(tree, task, phase = "commit") {
  if (!task.carried?.length && !task.continuesTaskId) return;
  const stale = "Unverified or changed previous delivery. Dispatch an explicit recheck or replacement: ";
  try {
    const goal = tree.data.goals?.find((g) => g.id === task.goalId);
    if (!goal || goal.parallelOrigin !== origin(tree) || tree.data.coordinatorSessionId !== tree.session.id) return stale + task.id;
    if (task.continuesTaskId) {
      const source = precedingAssignment(tree, goal, task);
      if (!source) return stale + task.continuesTaskId;
      const { prior, original } = source;
      for (const id of original.plannedDependencies ?? []) {
        const replacement = tree.data.tasks.find((t) => t.goalId === goal.id && t.revision === goal.revision && t.continuesTaskId === id && !t.retriedBy);
        if (replacement) {
          if (!task.plannedDependencies?.includes(replacement.id) || replacement.status !== "completed" || replacement.report?.verdict !== "PASS" || replacement.recheckFiles && !task.carried?.some((c) => c.taskId === replacement.id))
            return stale + id;
        } else if (!task.carried?.some((c) => c.taskId === id && c.goalId === prior.id)) return stale + id;
      }
      for (const ref of original.carried ?? [])
        if (!task.carried?.some((c) => c.taskId === ref.taskId && c.proof === ref.proof)) return stale + ref.taskId;
    }
    if (task.recheckFiles && !task.recheckFiles.every((p) => exact(tree, p))) return stale + task.id;
    for (const ref of task.carried ?? []) {
      const prior = tree.data.goals?.find((g) => g.id === ref.goalId);
      const source = tree.data.tasks.find((t) => t.id === ref.taskId && t.goalId === ref.goalId && t.revision === ref.revision);
      if (!prior || prior.revision !== ref.revision || prior.parallelOrigin !== goal.parallelOrigin || (prior === goal ? !source?.recheckFiles : !["failed", "verified"].includes(prior.status)) || !source || !ref.proof || source.deliveryProof !== ref.proof || deliveryIdentity(tree, source) !== ref.proof || digest(reference(source)) !== digest(ref) || !ref.files.length || !ref.files.every((p) => exact(tree, p))) return stale + ref.taskId;
      const reason = await checkDelivery(tree, task, source, ref, phase);
      if (reason) return reason;
    }
  } catch {
    return stale + task.id;
  }
  return void 0;
}
const newWork = /复核|补测|重验|再验|重新|更新|修改|续写|继续|检查|验证|补充|追加|新增|添加|执行|重跑|完善|写入|生成|重算|再做|(?:并|请|再|另|需要)修复|\b(?:check|review|verify|validate|run|update|add|edit|write|change|continue)\b/i;
function legacyReference(text, job) {
  const request = text.trim().replace(/[。.]$/, "");
  const zh = request.replace(/\s+/g, "").replace(/^(仅?复用|沿用)(.*)$/, (_, verb, body) => verb + (body.startsWith(job) ? body.slice(job.length) : body));
  if (/^(?:仅?复用|沿用)(?:原|上轮|已有|已完成)?(?:的)?(?:交付物?|产物|成果)(?:[（(][^()（）;；。]*已完成[）)]|[，,](?:上轮)?已完成)?(?:[，,]?(?:不重做|无需重做|不再开发))?$/.test(zh)) return true;
  const en = request.toLowerCase().replace(/^reuse\s+(?:the\s+)?/, "");
  return en !== request.toLowerCase() && /^(?:(?:existing|previous|completed) )?(?:delivery|deliverable|output|artifact)(?: only| unchanged| without rework)?$/.test(
    en.startsWith(job.toLowerCase() + " ") ? en.slice(job.length + 1) : en
  );
}
function deliveryPlan(plan, input, enabled) {
  const reused = [];
  if (!Array.isArray(input)) throw Error("Expected parallel assignments");
  for (const [index, row] of plan.entries()) {
    if (row.reuseDelivery === false || !row.reuseDelivery && !row.reuseTaskId) continue;
    const consumers = plan.filter((c) => c.dependencies.includes(row.id)).map((c) => c.id);
    const reference2 = enabled && row.reuseTaskId && !newWork.test(row.prompt) && consumers.length && !row.hold && !plan.some((c) => c.afterCheckpoint === row.id) && Object.keys(input[index]).every((k) => ["id", "prompt", "reuseTaskId", "reuseDelivery"].includes(k));
    if (row.reuseDelivery && !reference2) throw Error("Delivery reuse needs followUpOf, a source task and downstream dependencies only");
    if (!reference2 || !row.reuseTaskId || !(row.reuseDelivery ?? legacyReference(row.prompt, row.id))) continue;
    reused.push({ job: row.id, taskId: row.reuseTaskId, consumers, files: [] });
  }
  if (!reused.length) return { plan, reused };
  const active = (id) => !reused.some((r) => r.job === id);
  return { plan: plan.filter((r) => active(r.id)).map((r) => ({ ...r, dependencies: r.dependencies.filter(active) })), reused };
}
async function validateReusedDeliveries(tree, goal, tasks) {
  for (const alias of goal.reusedDeliveries ?? []) {
    const source = tree.data.tasks.find((t) => t.id === alias.taskId && t.goalId === goal.followUpOf && t.parallelId === alias.job);
    if (!source || !source.deliveryProof || deliveryIdentity(tree, source) !== source.deliveryProof || tasks.some((t) => t.continuesTaskId === source.id)) throw Error("Expected a verified previous delivery for " + alias.job);
    const ref = reference(source);
    if (!ref.files.length || !ref.files.every((p) => exact(tree, p))) throw Error("Unverified or changed previous delivery: " + alias.taskId);
    for (const job of alias.consumers) {
      const consumer = tasks.find((t) => t.parallelId === job);
      if (!consumer?.carried?.some((c) => digest(c) === digest(ref))) throw Error("Expected the same prior delivery dependency for " + job);
      const reason = await checkDelivery(tree, consumer, source, ref, "use", tasks);
      if (reason) throw Error(reason);
    }
    alias.files = [.../* @__PURE__ */ new Set([...ref.files, ...source.writeScopes])];
    if (tasks.some((t) => t.outputFile && alias.files.includes(t.outputFile))) throw Error("Prior delivery is read-only");
  }
}
export {
  bindDeliveries,
  bindRechecks,
  changedDelivery,
  copyDeliveryLinks,
  deliveryIdentity,
  deliveryPlan,
  priorAssignment,
  priorCriteria,
  sealProject,
  validateReusedDeliveries
};
