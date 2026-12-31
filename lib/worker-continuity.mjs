// Generated from src/host by npm run build.
import { workerPolicy } from "./workspace-policy.mjs";
import { goalDelivered, SAFE_ID, unfinished } from "./workspace-state.mjs";
function followUpSource(tree, goal) {
  if (!goal?.notifyParent || goal.approvals.some((a) => a.status === "pending")) return false;
  if (goalDelivered(goal.status)) return true;
  return goal.status === "failed" && tree.data.tasks.some((t) => t.id === goal.primaryTaskId && t.goalId === goal.id && t.role === "worker" && t.status === "failed" && !!t.reportError && !t.stopReason);
}
function refersToLast(text) {
  const start = text.trimStart();
  if (/新话题|另一个问题|换个话题|不要沿用|忽略上|\b(?:new topic|unrelated|ignore previous)\b/i.test(start)) return false;
  return /^(?:请|麻烦)?(?:你)?(?:把|按|沿用|接着|继续|根据|基于|结合|针对|就|在)?(?:你(?:刚才|上轮|上次)?(?:提到|给出|写|说|列出|选|采用|给|用)的|(?:你)?(?:上[一两]?轮|刚才|上一条|前一条)(?:的|中|提到|说|给|写|列|选|结果|回答|结论))|^(?:based on|using|continue from|revise) (?:your |the )?(?:last|previous) (?:reply|answer|response)\b/i.test(start);
}
function selectFollowUp(tree, hint) {
  const goals = tree.data.goals ?? [];
  hint = hint.trim().replace(/^"(last|G-\d+)"$/, "$1");
  const related = hint === "last" ? goals.at(-1) : goals.find((g) => g.id === hint);
  if (!followUpSource(tree, related)) return;
  const head = related.sessionId && goals.findLast((g) => g.sessionId === related.sessionId);
  return head && followUpSource(tree, head) ? head : related;
}
function continueWorker(tree, goal, previous, next) {
  if (previous.role !== "worker") return;
  if (previous.id === goal.primaryTaskId) goal.primaryTaskId = next.id;
  if (previous.sessionId && tree.data.tasks.findLast((t) => t.sessionId === previous.sessionId)?.goalId !== goal.id) {
    if (goal.sessionId === previous.sessionId) delete goal.sessionId;
    return;
  }
  next.continueFrom = previous.sessionId ? previous.id : previous.continueFrom;
}
function resumedFrom(tree, goal, task) {
  if (!goal.followUpOf || task.continueFrom || !task.previousStageId || !task.sessionId) return;
  return tree.data.tasks.find((t) => t.id === task.previousStageId && t.goalId === goal.followUpOf && t.sessionId === task.sessionId);
}
function followUp(tree, task, goal) {
  if (!goal?.followUpOf || goal.primaryTaskId !== task.id || goal.revision !== 1 || task.routing !== "pending" && task.routing !== "native" || task.role !== "worker") return;
  const prior = tree.data.goals?.find((g) => g.id === goal.followUpOf);
  if (!prior?.sessionId || prior.parallel || prior.analysis || !followUpSource(tree, prior)) return;
  const sessionId = prior.sessionId;
  if (sessionId === tree.session.id || !SAFE_ID.test(sessionId) || tree.archivedSessions.has(sessionId)) return;
  const primary = tree.data.tasks.find((t) => t.id === prior.primaryTaskId && t.goalId === prior.id);
  if (primary?.role !== "worker" || primary.sessionId !== sessionId) return;
  const previous = tree.data.tasks.findLast((t) => t.sessionId === sessionId);
  if (!previous || previous.goalId !== prior.id) return;
  if (goalDelivered(prior.status)) {
    if (primary.status !== "completed" || previous.status !== "completed") return;
  } else if (previous !== primary) return;
  return { kind: "follow-up", sessionId, previous };
}
function activeOwner(tree, sessionId) {
  const owners = tree.data.tasks.filter((t) => t.sessionId === sessionId && t.eventEnd == null);
  return owners.length === 1 ? owners[0] : void 0;
}
function compatibleSpace(previous, next) {
  return previous.space?.id === next.space?.id && previous.space?.cwd === next.space?.cwd && previous.space?.root === next.space?.root;
}
function memberExperience(tree, task, goal) {
  const member = tree.data.team?.members.find((m) => m.id === task.memberId);
  const prior = tree.data.tasks.find((t) => t.id === member?.lastVerified);
  if (!prior || prior.memberId !== task.memberId || prior.status !== "completed" || prior.retriedBy || prior.report?.verdict !== "PASS" || prior.mode !== task.mode || prior.role !== task.role) return;
  const source = tree.data.goals?.find((g) => g.id === prior.goalId);
  if (!source || !goal.teamId || source.teamId !== goal.teamId || source.revision !== prior.revision || source.status !== "verified" || source.productVerdict !== "PASS") return;
  const local = source.decisions?.findLast((d) => d.kind === "localOrder" && d.source === "worker" && d.sourceId === prior.id && d.scope === prior.id && d.revision === source.revision && !d.invalidatedAt);
  const technique = local && ["tests-first", "implementation-first"].includes(local.answer) ? local.answer : void 0;
  return { technique, passedChecks: prior.checks?.filter((c) => c.passed).length ?? 0 };
}
function planContinuation(tree, task) {
  const goal = tree.data.goals?.find((g) => g.id === task.goalId);
  if (task.memberId && !task.reuseTaskId) {
    const member = tree.data.team?.members.find((m) => m.id === task.memberId);
    const sessionId2 = member?.sessionId;
    if (task.freshSession || !sessionId2 || sessionId2 === tree.session.id || !SAFE_ID.test(sessionId2) || tree.archivedSessions.has(sessionId2)) return;
    const previous2 = activeOwner(tree, sessionId2);
    if (previous2?.memberId !== task.memberId || !previous2 || !compatibleSpace(previous2, task) || previous2.generation !== member.generation || previous2.status !== "completed" || previous2.report?.verdict !== "PASS" || previous2.mode !== task.mode || previous2.role !== task.role || previous2.parentReadOnly !== task.parentReadOnly || previous2.permissionMode !== task.permissionMode || previous2.shellApproved !== void 0 || !tree.data.goals?.some((g) => g.id === previous2.goalId && g.status !== "cancelled" && g.revision === previous2.revision)) return;
    const prior = tree.data.goals?.find((g) => g.id === previous2.goalId);
    if (!goal || !prior || JSON.stringify(workerPolicy(prior, previous2)) !== JSON.stringify(workerPolicy(goal, task))) return;
    return { kind: "persistent", previous: previous2, sessionId: sessionId2 };
  }
  if (task.reuseTaskId) {
    const prior = tree.data.goals?.find((g) => g.id === goal?.followUpOf);
    const previous2 = tree.data.tasks.find((t) => t.id === task.reuseTaskId);
    const sessionId2 = previous2?.sessionId;
    if (!prior?.parallel || prior.status === "cancelled" || !goal?.parallel || !task.parallelId || previous2?.goalId !== prior.id || !compatibleSpace(previous2, task) || previous2.revision !== prior.revision || previous2.retriedBy || previous2.memberId !== task.memberId || previous2.parallelId !== task.parallelId || previous2.role !== "worker" || previous2.status !== "completed" || previous2.report?.verdict !== "PASS" || !sessionId2 || !SAFE_ID.test(sessionId2) || sessionId2 === tree.session.id || tree.archivedSessions.has(sessionId2) || activeOwner(tree, sessionId2) !== previous2)
      throw new Error("Unavailable or mismatched worker identity");
    if (goal.teamId && (previous2.mode !== task.mode || previous2.shellApproved !== void 0 || previous2.permissionMode !== task.permissionMode || previous2.parentReadOnly !== task.parentReadOnly || JSON.stringify(workerPolicy(prior, previous2)) !== JSON.stringify(workerPolicy(goal, task))))
      throw new Error("Incompatible worker authority");
    return { kind: "member", sessionId: sessionId2, previous: previous2 };
  }
  if (!task.continueFrom) return followUp(tree, task, goal);
  const anchor = tree.data.tasks.find((t) => t.id === task.continueFrom);
  const sessionId = anchor?.sessionId;
  const compatible = task.role === "worker" || task.role === "analyst" ? anchor?.role === task.role : (task.role === "acceptance" || task.role === "repair") && sessionId === goal?.sessionId;
  if (!sessionId || anchor.goalId !== task.goalId || sessionId === tree.session.id || !SAFE_ID.test(sessionId) || !compatible)
    throw new Error("Invalid worker continuation");
  const previous = tree.data.tasks.findLast((t) => t.sessionId === sessionId);
  if (!previous || previous.goalId !== task.goalId) throw new Error("Previous worker session unavailable");
  return { kind: "stage", sessionId, previous };
}
function sessionReleased(tree, { sessionId, previous }) {
  return previous.eventEnd == null && !tree.data.tasks.some((t) => t.sessionId === sessionId && (unfinished(t) || t !== previous && t.eventEnd == null));
}
export {
  continueWorker,
  memberExperience,
  planContinuation,
  refersToLast,
  resumedFrom,
  selectFollowUp,
  sessionReleased
};
