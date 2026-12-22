// Generated from src/host by npm run build.
import { SAFE_ID, unfinished } from "./workspace-state.mjs";
function followUpSource(tree, goal) {
  if (!goal?.notifyParent || goal.approvals.some((a) => a.status === "pending")) return false;
  if (goal.status === "verified") return true;
  return goal.status === "failed" && tree.data.tasks.some((t) => t.id === goal.primaryTaskId && t.goalId === goal.id && t.role === "worker" && t.status === "failed" && !!t.reportError && !t.stopReason);
}
function selectFollowUp(tree, hint) {
  const goals = tree.data.goals ?? [];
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
  if (!goal?.followUpOf || goal.primaryTaskId !== task.id || goal.revision !== 1 || task.routing !== "pending" || task.role !== "worker") return;
  const prior = tree.data.goals?.find((g) => g.id === goal.followUpOf);
  if (!prior?.sessionId || prior.analysis || !followUpSource(tree, prior)) return;
  const sessionId = prior.sessionId;
  if (sessionId === tree.session.id || !SAFE_ID.test(sessionId) || tree.archivedSessions.has(sessionId)) return;
  const primary = tree.data.tasks.find((t) => t.id === prior.primaryTaskId && t.goalId === prior.id);
  if (primary?.role !== "worker" || primary.sessionId !== sessionId) return;
  const previous = tree.data.tasks.findLast((t) => t.sessionId === sessionId);
  if (!previous || previous.goalId !== prior.id) return;
  if (prior.status === "verified") {
    if (primary.status !== "completed" || previous.status !== "completed") return;
  } else if (previous !== primary) return;
  return { kind: "follow-up", sessionId, previous };
}
function planContinuation(tree, task) {
  const goal = tree.data.goals?.find((g) => g.id === task.goalId);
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
  planContinuation,
  resumedFrom,
  selectFollowUp,
  sessionReleased
};
