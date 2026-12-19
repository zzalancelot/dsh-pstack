// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
const numbered = (criteria) => Object.fromEntries(criteria.map((text, n) => ["C" + (n + 1), text]));
function invalid(reason) {
  throw Object.assign(new Error("Invalid coverage: " + reason), { code: "PSTACK_REPORT_FORMAT" });
}
function normalizeCoverage(criteria, coverage, index, original) {
  const ids = Object.keys(numbered(criteria));
  if (Array.isArray(coverage)) {
    const tags = coverage.map((text) => typeof text === "string" && /^\s*(C[1-9]\d*)\s*[:：]\s*(.*)$/su.exec(text));
    if (!tags.some(Boolean)) {
      if (coverage.length !== ids.length || coverage.some((s) => typeof s !== "string" || !s.trim()))
        invalid("expected " + ids.length + " criteria, received " + coverage.length);
      coverage = numbered(coverage);
    } else {
      if (!tags.every(Boolean)) invalid("mixed keyed and positional entries");
      const mapped = {};
      for (const pair of tags) {
        if (!pair || !pair[1] || pair[2] === void 0) invalid("mixed keyed and positional entries");
        (mapped[pair[1]] ??= []).push(pair[2]);
      }
      coverage = mapped;
    }
  }
  if (!isRecord(coverage)) invalid("missing entries");
  const unknown = Object.keys(coverage).filter((id) => !ids.includes(id));
  if (unknown.length) invalid("unknown IDs " + unknown.join(", ").slice(0, 160));
  const known = new Set(index.map((row) => row.id));
  const used = /* @__PURE__ */ new Set();
  const result = ids.map((id) => {
    const values = Array.isArray(coverage[id]) ? coverage[id] : [coverage[id]];
    if (!values.length) invalid("empty " + id);
    return values.map((value) => {
      if (typeof value === "number" && Number.isSafeInteger(value) && Array.isArray(original) && value > 0 && value <= original.length) {
        used.add(value);
        value = original[value - 1];
      }
      if (typeof value !== "string" || !value.trim()) invalid("missing evidence for " + id);
      for (const match of value.matchAll(/\bev-\d+\b/g)) if (!known.has(match[0])) invalid("unknown evidence " + match[0]);
      return value.trim();
    }).join("\n");
  });
  if (used.size && Array.isArray(original) && used.size !== original.length) invalid("map every previous row or provide replacement text");
  return result;
}
function stageSources(stages, index) {
  return stages?.map((stage) => {
    const ids = stage.evidenceIds ?? [];
    if (!Array.isArray(ids) || ids.some((id) => !index.some((e) => e.id === id))) throw new Error("unknown stage evidence");
    const statement = stage.name + " " + stage.evidence;
    const linked = index.filter((e) => e.tool === "read" && e.path && statement.includes(e.path) || e.matches?.some(([path]) => statement.includes(path)));
    const evidenceIds = [.../* @__PURE__ */ new Set([...ids, ...linked.map((e) => e.id)])];
    return { ...stage, ...evidenceIds.length ? { evidenceIds } : {} };
  });
}
function rejectedText(task, events) {
  const saved = task.rejectedReports?.at(-1)?.raw ?? task.pendingReport?.raw;
  if (saved) return saved.evidence;
  if (!task.reportError || task.report) return;
  for (const e of events.slice().reverse()) {
    if (e.type !== "tool/call" || e.data.name !== "pstack_work") continue;
    try {
      const args = JSON.parse(e.data.arguments ?? "");
      if (isRecord(args) && args.action === "report" && typeof args.evidence === "string") return args.evidence;
    } catch {
    }
  }
  return void 0;
}
export {
  normalizeCoverage,
  numbered,
  rejectedText,
  stageSources
};
