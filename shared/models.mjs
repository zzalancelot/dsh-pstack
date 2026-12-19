// Generated from src/shared by npm run build.
function splitRoute(route) {
  const cut = (route ?? "").indexOf("/");
  return cut === -1 ? ["", route] : [route.slice(0, cut), route.slice(cut + 1)];
}
function splitEffort(candidate) {
  const at = candidate.indexOf("@");
  return at === -1 ? [candidate, ""] : [candidate.slice(0, at), candidate.slice(at + 1)];
}
function isNativeRoute(value) {
  return typeof value === "object" && value !== null && "provider" in value && "model" in value && typeof value.provider === "string" && !!value.provider && typeof value.model === "string" && !!value.model;
}
const nativeKey = (route) => route.provider + "/" + route.model;
function parseModelRoute(value) {
  if (value === "inherit") return { kind: "inherit" };
  if (value.startsWith("cli:")) return value.length > 4 ? { kind: "cli", id: value.slice(4) } : void 0;
  if (!/^[^/\s]+\/\S+$/.test(value)) return void 0;
  const [provider, model] = splitRoute(value);
  return { kind: "model", provider, model };
}
const ROLES = [
  { key: "feature-refactoring", label: "开发重构", hint: "改代码与结构", shape: "single", upstream: "feature, refactoring" },
  { key: "bug-fix", label: "缺陷修复", hint: "定位并修一个 bug", shape: "single", upstream: "bug-fix" },
  { key: "perf-issue", label: "性能优化", hint: "先测量再优化", shape: "single", upstream: "perf-issue" },
  { key: "hillclimb", label: "持续优化", hint: "一步步爬到目标", shape: "single", upstream: "hillclimb" },
  { key: "judgment-and-prose", label: "评审撰文", hint: "评审与文档", shape: "single", upstream: "judgment and prose" }
];
const POOLS = [
  { key: "strong", label: "强", hint: "错了代价高", detail: "开发重构、性能优化、评审撰文" },
  { key: "medium", label: "中", hint: "要推理但范围窄", detail: "缺陷修复、对抗评审" },
  { key: "weak", label: "弱", hint: "反复跑的活", detail: "持续优化、并行执行" }
];
export {
  POOLS,
  ROLES,
  isNativeRoute,
  nativeKey,
  parseModelRoute,
  splitEffort,
  splitRoute
};
