// Generated from src/host by npm run build.
import { toolGroup } from "./capability-pool.mjs";
import { workerEntry } from "./mode-command.mjs";
import { goalDelivered } from "./workspace-state.mjs";
import { randomUUID } from "node:crypto";
function projection(ctx, session) {
  const meter = ctx.get("tokenMeter");
  if (!meter?.estimateMessage || !session.surface?.nodes || !session.eventAt || !session.deriveEventMessage) return;
  const events = session.snapshotEvents();
  if (events.findLast((e) => e.type === "compaction/start" || e.type === "compaction/end")?.type === "compaction/start") return;
  const nodes = [...session.surface.nodes].map((seq) => session.eventAt?.(seq));
  const batch = [];
  const replace = (events2, type, data) => {
    const seqs = events2.map((e) => e.seq);
    const start = seqs[0], end = seqs.at(-1);
    const cost = events2.reduce((n, e) => n + meter.estimateMessage(session.deriveEventMessage?.(e)), 0);
    batch.push(["compaction/prune", {
      shadowedRange: { start, end },
      shadowedSeqs: seqs,
      shadowedTokenCount: cost
    }], [type, data, { surfaceOp: { op: "replace", startSeq: start, endSeq: end }, sourceEventSeqs: seqs }]);
  };
  return { nodes, replace, commit() {
    if (batch.length) session.append(batch);
  } };
}
function isolateHistory(ctx, session, task) {
  if (!task.previousStageId || !task.eventStart) return false;
  const view = projection(ctx, session);
  if (!view) return false;
  const group = [], calls = /* @__PURE__ */ new Set();
  let changed = false, safe = true;
  const flush = () => {
    if (group.length && safe && !calls.size && (group.length > 1 || group[0]?.data.source?.kind !== "pstack-audit")) {
      view.replace(group, "user/message", {
        id: randomUUID(),
        role: "user",
        source: { kind: "pstack-audit", form: "notice", summary: "历史任务已归档" },
        content: [{ type: "text", text: "[Archived. Current assignment only.]" }]
      });
      changed = true;
    }
    group.length = 0;
    calls.clear();
    safe = true;
  };
  const redundant = /* @__PURE__ */ new Set();
  let seenStandard = false;
  for (let i = view.nodes.length - 1; i >= 0; i--) {
    const e = view.nodes[i];
    if (e?.type !== "user/message" || e.seq >= task.eventStart || !session.isOwnSeq?.(e.seq)) continue;
    const m = session.deriveEventMessage?.(e);
    if (m?.role === "user" && m.source?.kind === "skill-invocation" && m.source.name === "pstack" && m.source.form === "instructions" && m.content.length === 1 && m.content[0]?.text === workerEntry) {
      if (seenStandard) redundant.add(e.seq);
      seenStandard = true;
    }
  }
  for (const e of view.nodes) {
    if (!e || e.seq >= task.eventStart || session.isOwnSeq?.(e.seq) === false) {
      flush();
      continue;
    }
    if (redundant.has(e.seq)) {
      group.push(e);
      continue;
    }
    const msg = session.deriveEventMessage?.(e);
    if (msg?.role === "assistant") {
      for (const p of msg.content) if (p.type === "tool-call") {
        if (typeof p.id !== "string" || !p.id || calls.has(p.id)) safe = false;
        else calls.add(p.id);
      }
    } else if (msg?.role === "tool") {
      if (!msg.toolCallId || !calls.delete(msg.toolCallId)) safe = false;
    } else if (msg?.role !== "user" || !["user", "time-context", "ptc-mode", "skill-catalog", "pstack-audit"].includes(msg.source?.kind ?? "")) {
      flush();
      continue;
    }
    group.push(e);
  }
  flush();
  view.commit();
  return changed;
}
function retireHints(view, session, event, expired) {
  const msg = session.deriveEventMessage?.(event);
  const source = msg?.source;
  if (msg?.role !== "system" || source?.kind !== "system-prompt" || !source.sections?.length) return;
  const remove = /* @__PURE__ */ new Set();
  const indices = [];
  for (const section of source.sections) {
    const i = "contentIndex" in section ? section.contentIndex : void 0;
    if (typeof i !== "number" || !Number.isInteger(i) || !msg.content[i] || indices.includes(i)) return;
    indices.push(i);
    if ("state" in section && section.state !== "active") continue;
    const name = section.name;
    const group = name === "tool:bridge-browser" ? "browser" : name.startsWith("tool:") ? toolGroup(name.slice(5)) : void 0;
    const part = msg.content[i];
    if (part?.type !== "text") continue;
    const fileHint = name === "context:file-reference" && part.text?.startsWith("Resolve relative @paths from workspace root. Use ");
    if (group && expired.has(group) || fileHint && expired.has("filesystem.read")) remove.add(i);
  }
  if (!remove.size) return;
  const content = msg.content.filter((_, i) => !remove.has(i));
  if (!content.length) {
    view.replace([event], "user/message", {
      id: randomUUID(),
      role: "user",
      source: { kind: "pstack-audit", form: "notice", summary: "空闲工具已回收" },
      content: [{ type: "text", text: "Idle tools hidden. Request capabilities again if needed." }]
    });
    return;
  }
  const sections = source.sections.flatMap((section, n) => {
    const index = indices[n];
    if (index === void 0 || remove.has(index)) return [];
    return [{ ...section, contentIndex: index - [...remove].filter((i) => i < index).length }];
  });
  view.replace([event], "system/message", {
    ...event.data,
    message: { ...msg, id: randomUUID(), content, source: { ...source, sections } }
  });
}
function retireToolHints(ctx, session, expired) {
  if (!expired?.size) return;
  const view = projection(ctx, session);
  if (!view) return;
  for (const e of view.nodes) {
    if (e?.type === "system/message" && session.isOwnSeq?.(e.seq) !== false)
      retireHints(view, session, e, expired);
  }
  view.commit();
}
function pruneCoordinator(ctx, session, goals) {
  if (goals.length < 6) return;
  const receipts = /* @__PURE__ */ new Map();
  for (const goal of goals.slice(0, -2)) {
    if ((goalDelivered(goal.status) || goal.status === "failed") && goal.notified?.startsWith([session.id, goal.id, goal.revision, goal.status, ""].join("/")))
      receipts.set(goal.notified, goal);
  }
  if (!receipts.size) return;
  const view = projection(ctx, session);
  if (!view) return;
  const visible = new Set(view.nodes.map((e) => e?.seq));
  const ready = [];
  let pending;
  let answered = false;
  for (const e of session.snapshotEvents()) {
    if (!session.isOwnSeq?.(e.seq) || e.surfaceOp?.op === "replace") continue;
    if (e.type === "user/message" && e.data.source?.kind === "user") {
      pending = visible.has(e.seq) && receipts.has(e.data.source.rpcId ?? "") && e.data.content?.length === 1 && e.data.content[0]?.type === "text" && e.data.content[0].text?.startsWith("[pstack-result] ") ? e : void 0;
      answered = false;
    } else if (pending && e.type === "assistant/message") {
      const parts = e.data.message?.content ?? [];
      answered = visible.has(e.seq) && !parts.some((p) => p.type === "tool-call") && parts.some((p) => p.type === "text" && p.text?.trim());
    } else if (pending && e.type === "turn/end") {
      const goal = receipts.get(pending.data.source?.rpcId ?? "");
      if (goal && answered && e.data.reason?.kind === "completed")
        ready.push([pending, goal.id + " " + goal.status]);
      pending = void 0;
    }
  }
  if (ready.length < 4) return;
  for (const [event, label] of ready) {
    view.replace([event], "user/message", {
      id: randomUUID(),
      role: "user",
      source: { kind: "pstack-audit", form: "notice", summary: label },
      content: [{ type: "text", text: "[" + label + "]" }]
    });
  }
  view.commit();
}
export {
  isolateHistory,
  pruneCoordinator,
  retireToolHints
};
