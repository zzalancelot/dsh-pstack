// Generated from src/shared by npm run build.
import { isRecord } from "./contracts.mjs";
function validCliList(value) {
  return Array.isArray(value) && value.every((id) => typeof id === "string" && /^[\w.-]+$/.test(id));
}
function validProviderList(value) {
  return Array.isArray(value) && value.every((id) => typeof id === "string" && /^[^/\s,]+$/.test(id) && !id.startsWith("cli:"));
}
function routeDisabled(policy, route) {
  const value = route.trim();
  if (value.startsWith("cli:")) return policy.disabledClis?.includes(splitEffort(value)[0].slice(4)) === true;
  const [provider] = splitRoute(value);
  return !!provider && policy.disabledProviders?.includes(provider) === true;
}
const supportsCliModel = (id) => id === "codex" || id === "cursor";
function validCliModel(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:+/-]{0,127}$/.test(value);
}
function cliSelection(route, settings) {
  const [base, inline] = splitEffort(route);
  const id = base.slice(4);
  const model = inline || settings.cliModels?.[id] || "";
  if (route.includes("@") && !inline || model && (!supportsCliModel(id) || !validCliModel(model))) {
    throw new Error("CLI 不支持指定模型或模型 ID 无效。");
  }
  return { id, model };
}
function readCliUsage(value) {
  if (!isRecord(value) || typeof value.cli !== "string" || !supportsCliModel(value.cli)) return;
  const { cli, requested, configured, reported } = value;
  if ((requested === "" || validCliModel(requested)) && (configured === "" || validCliModel(configured)) && (reported === "" || validCliModel(reported))) return { cli, requested, configured, reported };
  return;
}
function cliModelLabel(info) {
  const request = info.requested || (info.configured ? `CLI 默认（配置为 ${info.configured}）` : "CLI 默认");
  return `${info.cli} · 请求模型 ${request} · CLI 回报 ${info.reported || "未确认"}`;
}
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
  cliModelLabel,
  cliSelection,
  isNativeRoute,
  nativeKey,
  parseModelRoute,
  readCliUsage,
  routeDisabled,
  splitEffort,
  splitRoute,
  supportsCliModel,
  validCliList,
  validCliModel,
  validProviderList
};
