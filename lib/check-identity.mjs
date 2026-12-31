// Generated from src/host by npm run build.
function isCriterionId(value, criteria) {
  return typeof value === "string" && !!criteria?.some((_, index) => value === "C" + (index + 1));
}
function checkKey(check) {
  return check.suite === "custom" && check.criterionId ? "custom:" + check.criterionId : check.suite;
}
function latestChecks(checks) {
  const latest = /* @__PURE__ */ new Map();
  for (const check of checks ?? []) latest.set(checkKey(check), check);
  return latest;
}
export {
  checkKey,
  isCriterionId,
  latestChecks
};
