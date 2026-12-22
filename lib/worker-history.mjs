// Generated from src/host by npm run build.
import { inTaskRange } from "./workspace-state.mjs";
import { toolGroup } from "./capability-pool.mjs";
import { evidenceIndex } from "./workspace-evidence.mjs";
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
        content: [{ type: "text", text: "[Prior work archived. Follow current assignment only.]" }]
      });
      changed = true;
    }
    group.length = 0;
    calls.clear();
    safe = true;
  };
  const seen = /* @__PURE__ */ new Set(), redundant = /* @__PURE__ */ new Set();
  for (let i = view.nodes.length - 1; i >= 0; i--) {
    const e = view.nodes[i];
    if (!e || e.seq >= task.eventStart || e.type !== "user/message" || !session.isOwnSeq?.(e.seq)) continue;
    const m = session.deriveEventMessage?.(e);
    if (m?.role !== "user" || m.source?.kind !== "runtime-context" || m.source.sections?.map((s) => s.name).join("|") !== "working-directory:current|sandbox:policy|approval:policy|subagent:identity" || m.content.length !== 1 || m.content[0]?.type !== "text") continue;
    const key = JSON.stringify([m.source, m.content]);
    if (seen.has(key)) redundant.add(e.seq);
    else seen.add(key);
  }
  for (const e of view.nodes) {
    if (!e || e.seq >= task.eventStart) {
      flush();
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
    } else if (msg?.role !== "user" || !redundant.has(e.seq) && !["user", "time-context", "ptc-mode", "skill-catalog", "pstack-audit"].includes(msg.source?.kind ?? "")) {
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
function pruneReads(ctx, session, task, turn, step, expired) {
  const periodic = Number.isInteger(step) && step >= 5 && (step - 5) % 4 === 0;
  if (!task || !periodic && !expired?.size) return;
  const view = projection(ctx, session);
  if (!view) return;
  let retained = task.taskType === "research" && !task.native ? 8192 : 0;
  const calls = /* @__PURE__ */ new Map();
  const captured = task.native ? /* @__PURE__ */ new Map() : new Map(evidenceIndex(session, task).map((row) => [row.id, row]));
  for (const e of view.nodes) {
    if (!e || session.isOwnSeq?.(e.seq) === false) continue;
    if (expired?.size && e.type === "system/message") retireHints(view, session, e, expired);
    if (!inTaskRange(task, e.seq) || e.surfaceOp?.op === "replace") continue;
    if (e.type === "assistant/message") {
      for (const p of e.data.message?.content ?? []) {
        if (p.type === "tool-call" && typeof p.id === "string" && p.id && p.name) calls.set(p.id, p.name);
      }
    }
    if (e.type !== "tool/result" || !e.data.message?.toolCallId) continue;
    const name = calls.get(e.data.message.toolCallId);
    if (!name) continue;
    calls.delete(e.data.message.toolCallId);
    const read = ["glob", "read", "grep"].includes(name);
    const group = toolGroup(name);
    const retiring = group && expired?.has(group);
    const replayable = !task.native && ["edit", "write", "pstack_check"].includes(name);
    if (!retiring && !((read || replayable) && periodic && e.data.turn === turn && (e.data.step ?? 0) <= step - 4)) continue;
    if (!read && (!session.isOwnSeq?.(e.seq) || task.sessionId !== session.id)) continue;
    const msg = session.deriveEventMessage?.(e);
    if (!msg || msg.isError || msg.content.length !== 1 || msg.content[0]?.type !== "text") continue;
    const text = msg.content[0].text;
    if (!text || text.length < 1500) continue;
    if (name === "pstack_check") {
      try {
        if (JSON.parse(text)?.passed !== true) continue;
      } catch {
        continue;
      }
    }
    const pageId = (read ? "read-" : "tool-") + e.seq;
    const entry = captured.get("ev-" + e.seq);
    if (entry?.tool === "read" && entry.from === 1 && text.length <= retained && text.endsWith("(End of file - total " + entry.to + " lines)\n</content>")) {
      retained -= text.length;
      continue;
    }
    const marker = entry?.from ? JSON.stringify([entry.id, entry.path?.slice(-180), entry.from, entry.to]) + " " : "";
    const hint = retiring ? "Request " + group + " again to replay. " : "";
    const preview = marker + text.slice(0, marker ? 65 : 140) + "\n[… " + text.length + " chars. " + hint + (task.native ? "pstack_worker " : "pstack_work ") + JSON.stringify({ action: "page", pageId, offset: 0 }) + "]";
    view.replace([e], "tool/result", { ...e.data, message: { ...msg, content: [{ type: "text", text: preview }] } });
  }
  view.commit();
}
export {
  isolateHistory,
  pruneReads
};
