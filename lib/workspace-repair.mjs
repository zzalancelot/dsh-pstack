// Generated from src/host by npm run build.
import { recoveryDecision } from "./worker-recovery.mjs";
import { checkKey, latestChecks } from "./check-identity.mjs";
import { createHash } from "node:crypto";
import { workerPolicy } from "./workspace-policy.mjs";
const issueTypes = ["implementation", "state", "resource", "approval", "evidence"];
function repairDecision(goal, group, review, owner) {
  const issue = review.report?.issueType;
  const readOnly = workerPolicy(goal, owner).readOnly;
  const block = (route, reason) => ({ block: { review: review.id, owner: owner.id, route, reason } });
  if (issue === "state") return block("coordinator", issue);
  const decision = recoveryDecision({ waiting: issue === "resource", approval: issue === "approval", defect: true });
  if (decision === "wait-reread") return block("scheduler", "resource");
  if (decision === "await-approval") return block("approval", "approval");
  if (issue === "evidence") return block("verifier", issue);
  if (readOnly && (goal.parallel || issue === "implementation")) return block("coordinator", "read-only-owner");
  if (!goal.parallel) return {};
  const target = owner.repairOf ?? owner.id;
  const check = review.checks?.at(-1);
  const fingerprint = check?.fingerprint ?? review.baseline?.fingerprint;
  const failures = [...latestChecks(review.checks).values()].filter((c) => !c.passed).map((c) => [checkKey(c), c.commandHash, c.exitCode]).sort();
  const signature = createHash("sha256").update(JSON.stringify([
    goal.revision,
    target,
    readOnly,
    fingerprint,
    failures,
    failures.length && fingerprint ? void 0 : review.report?.evidence.trim().replace(/\s+/g, " ")
  ])).digest("hex");
  if (group.some((t) => t.repairSignature === signature)) return block("coordinator", "no-progress");
  return { signature, target };
}
export {
  issueTypes,
  repairDecision
};
