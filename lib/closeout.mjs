// Generated from src/host by npm run build.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { errorMessage, isRecord } from "../shared/contracts.mjs";
import { checkDecisionLog } from "./project-checks.mjs";
import { settleTodos } from "./todo-lifecycle.mjs";
function matchesCurrentFile(cwd, proof) {
  try {
    const path = resolve(cwd, proof.path);
    if (!path.startsWith(resolve(cwd) + "/")) return false;
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return false;
    const hash = createHash("sha256").update(String(stat.mode) + "\0").update(readFileSync(path)).digest("hex");
    return hash === proof.afterHash;
  } catch {
    return false;
  }
}
async function validateReceipt(cwd, review, fingerprint) {
  let evidenceOK = false;
  if (review?.evidence && /^[a-zA-Z0-9_-]+$/.test(review.id) && review.evidence === ".pstack/verification/" + review.id + ".json") {
    try {
      const receipt = JSON.parse(await readFile(resolve(cwd, review.evidence), "utf8"));
      if (!isRecord(receipt)) return false;
      const scopeOK = !review.assignmentEvidence || review.assignmentEvidence === `.pstack/verification/${review.id}.scope.json` && receipt.assignmentEvidence === review.assignmentEvidence && receipt.assignmentHash === review.assignmentHash && createHash("sha256").update(await readFile(resolve(cwd, review.assignmentEvidence))).digest("hex") === review.assignmentHash;
      evidenceOK = scopeOK && receipt.id === review.id && receipt.verdict === "PASS" && receipt.reviewer === review.reviewer && receipt.fingerprint === fingerprint;
    } catch {
    }
  }
  return evidenceOK;
}
function createCloseout(options) {
  const { stateOf, policy, cwdOf, settings, reviewer, workspaceTasks, fingerprintOf, windowsOf, issue, record } = options;
  return async (agent, kind = "code") => {
    const todos = settleTodos(agent.session);
    const state = stateOf(agent.session), cwd = cwdOf(agent);
    const config = policy(agent.session);
    let workspaceIssues = [];
    const tasks = workspaceTasks();
    try {
      if (tasks) workspaceIssues = await tasks.closeoutIssues(agent.session, state.taskId);
    } catch (error) {
      workspaceIssues = [{ id: "workspace-unavailable", kind: "workspace", message: `无法确认多会话任务状态，收尾未通过。 ${errorMessage(error)}` }];
    }
    const fingerprint = await fingerprintOf(agent.session);
    const writingRoutes = { ...state.writingRoutes }, writingEvidence = [...state.writingEvidence];
    const proofs = workspaceTasks()?.proofs(agent.session.id, state.taskId) ?? [];
    for (const proof of proofs) {
      if (!matchesCurrentFile(cwd, proof)) continue;
      writingEvidence.push(proof);
      writingRoutes[proof.route] = (writingRoutes[proof.route] ?? 0) + 1;
    }
    const codeWork = kind !== "read-only" || state.codeChanged || Object.keys(writingRoutes).length > 0;
    const integrity = !state.startFingerprint || !fingerprint ? "missing-baseline" : fingerprint !== state.startFingerprint ? "changed" : "unchanged";
    if (!codeWork && integrity !== "unchanged") workspaceIssues.push({
      id: "readonly-baseline",
      kind: "integrity",
      message: integrity === "changed" ? "项目指纹变化，无法确认只读期间的变更来源。需要独立验证。" : "缺少初始项目指纹，无法验证只读状态。"
    });
    const children = Object.values(state.childResults);
    const failed = children.filter((c) => c.status !== "completed");
    if (failed.length) workspaceIssues.push({
      id: "native-workers",
      kind: "delegation",
      message: "子任务未交付：" + failed.map((c) => c.id + " (" + c.status + ")").join(", ") + "。父会话补查不能代替子任务交付。"
    });
    const assignment = workspaceTasks()?.assignment?.(agent.session);
    const strict = assignment?.role === "acceptance" && assignment.acceptanceLevel === "L3";
    const needsReview = strict || !!reviewer && (codeWork || assignment?.role === "acceptance");
    if (strict && (!reviewer || state.verification?.reused)) workspaceIssues.push({
      id: "strict-review",
      kind: "verification",
      message: "L3 需要配置独立评审模型或 CLI 并取得本次评审结果。"
    });
    const role = state.codingBinding ?? "feature-refactoring";
    const expected = settings.models[role]?.split("@")[0];
    state.issues = state.issues.filter((item) => !["participation", "attribution"].includes(item.kind));
    if (workspaceTasks()?.assignment?.(agent.session)?.role !== "acceptance" && codeWork && expected && expected !== "inherit" && !writingRoutes[expected]) {
      const gaps = [...state.attributionGaps];
      for (const window of windowsOf(agent.session)) {
        if (window.state === state && window.before && window.before !== fingerprint) gaps.push({ childId: window.id, route: state.messageRoutes[window.id] ?? "" });
      }
      const gap = gaps.find((item) => !item.route || item.route === expected);
      if (gap) issue(agent.session, "attribution", `编码写入归因未观测：子代理 ${gap.childId} 运行期间项目内容发生变化，但因执行重叠、失败或路由及完成状态证据不足，无法将变化归因于 ${role} → ${expected}；不能据此判断该路由未参与。请补充独占实施证据，或用 fallbackReason 公开说明。`, expected);
      else issue(agent.session, "participation", `编码路由未参与：${role} → ${expected} 没有当前任务的成功写入证据；只读评审不计作编码。请派工实施，或用 fallbackReason 公开说明替代方案。`, expected);
    }
    const review = state.verification;
    const evidenceOK = review?.evidence ? await validateReceipt(cwd, review, fingerprint) : false;
    const sameReport = assignment?.role !== "acceptance" || assignment.reportVersion != null && review?.reportVersion === assignment.reportVersion;
    const reviewOK = !needsReview || sameReport && review?.verdict === "PASS" && review.reviewer === reviewer && review.fingerprint === fingerprint && review.taskId === state.taskId && evidenceOK;
    const unresolved = state.issues.filter((item) => ["routing", "participation", "attribution"].includes(item.kind));
    const routingOK = unresolved.length === 0 || !!state.fallbackReason;
    const log = !codeWork && !existsSync(resolve(cwd, config.decisionLog)) ? { ok: true, mode: "not-required", output: "No decision log was created for unchanged read-only work." } : await checkDecisionLog(cwd, config, needsReview && reviewOK ? review?.id : void 0);
    const degradation = reviewOK && review?.reused ? `Reused review: reusedFrom=${review.reusedFrom?.evidence} origin=${review.reusedFrom?.timestamp} cacheKey=${review.cacheKey}` : "";
    const planIssue = todos.unfinished ? {
      id: "unfinished-plan",
      kind: "plan",
      message: `仍有 ${todos.unfinished} 项计划未完成；残留进行中事项已转回待处理，不代表有子代理在执行。请用 todo_write 核实完成项，并明确说明未完成或取消项。`
    } : null;
    if (stateOf(agent.session) !== state) throw new Error("The workspace or task changed during closeout. Run closeout again.");
    const nextActions = [];
    for (const issue2 of workspaceIssues) {
      if (!issue2.recovery) continue;
      nextActions.push(issue2.recovery.remaining ? `用 pstack_task_status 和 pstack_task_output 核查 ${issue2.id}。解决阻塞后用 pstack_task_control retry 重试，剩余 ${issue2.recovery.remaining} 次。` : `${issue2.id} 已达到重试上限，报告阻塞原因及证据。`);
    }
    if (!reviewOK) {
      if (review?.verdict === "ISSUES") nextActions.push("核实评审发现，用 pstack_implement 修复并复测，再运行 pstack_verify。");
      else if (review?.verdict === "BLOCKED") nextActions.push("先解决独立评审阻塞，再运行 pstack_verify。");
      else nextActions.push("交付物稳定后运行 pstack_verify。");
    }
    if (planIssue) nextActions.push("用 todo_write 核实实际完成项，明确保留未完成项。");
    const result = {
      verdict: reviewOK && routingOK && log.ok && !planIssue && !workspaceIssues.length ? state.fallbackReason || degradation ? "VERIFIED_WITH_DEGRADATION" : "VERIFIED" : "NOT_VERIFIED",
      kind: codeWork ? "code" : "read-only",
      integrity,
      children,
      delivery: failed.length ? state.parentEvidence ? "parent-rechecked" : "undelivered" : children.length ? "child-completed" : "parent-only",
      reviewer: needsReview ? review?.reviewer ?? `${reviewer} (not run)` : "not required for unchanged read-only work",
      verificationId: review?.id ?? "",
      verificationCurrent: reviewOK,
      log,
      actualRoutes: state.actualRoutes,
      writingRoutes,
      issues: [...state.issues, ...workspaceIssues, ...planIssue ? [planIssue] : []],
      todos,
      fallbackReason: state.fallbackReason,
      degradation,
      writingEvidence,
      ...nextActions.length ? { nextActions } : {},
      message: [
        degradation,
        planIssue?.message,
        ...workspaceIssues.map((item) => item.message),
        !routingOK && unresolved.map((item) => item.message).join("；"),
        !reviewOK && "独立验证缺失、未通过或已过期，不能报告全部完成。",
        !log.ok && "决策日志检查未通过。"
      ].filter(Boolean).join("；") || "收尾检查已完成。"
    };
    record(agent.session, "closeout", { value: result });
    return result;
  };
}
export {
  createCloseout
};
