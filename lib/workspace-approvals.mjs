// Generated from src/host by npm run build.
import { interviewAnswer, matchesQuestionOption } from "./requirements.mjs";
import { errorMessage } from "../shared/contracts.mjs";
import { isRecord } from "../shared/contracts.mjs";
import { randomUUID } from "node:crypto";
function permission(id, question, detail, approve, reject) {
  return {
    id: "pstack-approval-" + id,
    question,
    detail,
    options: [{ label: approve }, { label: reject }],
    intent: { kind: "approval", approve, reject }
  };
}
function prompt(goal, approval) {
  const label = [goal.id, goal.title, approval.taskIds.join(", ")].join(" · ");
  if (approval.kind === "permission") {
    return permission(
      approval.id,
      "允许本任务运行隔离检查命令吗？",
      label + "。仅限当前任务的 pstack_check，仍受宿主沙箱和审批限制。申请理由「" + approval.question + "」",
      "允许本任务",
      "拒绝"
    );
  }
  if (approval.kind === "upgrade") {
    return permission(
      approval.id,
      "允许此任务开启 /pstack 吗？",
      label + "。申请理由为「" + approval.question + "」。仅此任务从 Lite 升级为 Standard，可使用多模型协作和独立评审，可能增加 Token 消耗。拒绝后不升级，必须使用 Standard 的任务将阻塞。",
      "允许开启 /pstack",
      "保持 Lite"
    );
  }
  const options = approval.choices.map((label2) => ({ label: label2 }));
  const extra = ["交给父会话决定", "本需求后续问题也交给父会话"].map((text) => {
    while (approval.choices.includes(text)) text += "（委托）";
    return { label: text };
  });
  return { id: "pstack-question-" + approval.id, header: label, question: approval.question, options: options.concat(extra) };
}
function decision(item, result) {
  if (!isRecord(result) || !Array.isArray(result.answers) || result.answers.length !== 1) return;
  const answer = result.answers[0];
  if (!isRecord(answer) || answer.id !== item.id || !Array.isArray(answer.selected)) return;
  const { selected, custom } = answer;
  if (custom != null && typeof custom !== "string") return;
  if (!item.intent && !selected.length && custom?.trim()) return { action: "decide", answer: custom.trim() };
  if (selected.length !== 1 || custom?.trim()) return;
  const choice = selected[0];
  if (typeof choice !== "string") return;
  if (item.intent) {
    if (!item.options.some((o) => o.label === choice)) return;
    return { action: "decide", answer: choice === item.intent.approve ? "approve" : "reject" };
  }
  if (choice === item.options.at(-1)?.label) return { action: "delegate", future: true };
  if (choice === item.options.at(-2)?.label) return { action: "delegate" };
  if (!matchesQuestionOption(item.options.slice(0, -2), choice)) return;
  return { action: "decide", answer: choice };
}
function nativeApprovals({ ctx, controller, signal, control, warn, wake, workerFor }) {
  const live = /* @__PURE__ */ new Map();
  const tools = /* @__PURE__ */ new Map();
  const withdrawn = /* @__PURE__ */ new Set();
  async function present(id, items, lifetime) {
    const questions = ctx.get("userQuestions");
    if (!questions?.ask) throw new Error("DSH userQuestions unavailable");
    const { agent } = await controller().resolveAgent(id);
    lifetime.throwIfAborted();
    if (!agent || agent.session?.id !== id) throw new Error("Coordinator unavailable");
    const result = await questions.ask({ agent, signal: lifetime, questions: items });
    lifetime.throwIfAborted();
    return result;
  }
  async function ask(id, item, lifetime) {
    return decision(item, await present(id, [item], lifetime));
  }
  async function askInterview(id, goal, items, confirmation, lifetime) {
    const header = goal.id + " · " + goal.title;
    const result = await present(id, items.map((q) => ({ ...q, header })), lifetime);
    const answer = interviewAnswer(items, result, confirmation);
    return answer ? { action: "decide", answer } : void 0;
  }
  ctx.on?.("approval/request", async (req, next) => {
    const owner = workerFor(req.agent.session);
    if (!owner) return next();
    if (!owner.task) return "unavailable";
    const { tree, goal, task } = owner;
    const abort = new AbortController();
    const lifetime = AbortSignal.any(req.signal ? [signal, abort.signal, req.signal] : [signal, abort.signal]);
    const valid = () => !lifetime.aborted && approval.revision === goal.revision && workerFor(req.agent.session)?.task === task;
    const id = randomUUID();
    const approval = {
      id,
      kind: "tool",
      taskIds: [task.id],
      revision: goal.revision,
      question: req.toolName,
      status: "pending",
      authority: "user"
    };
    tools.set(id, { tree, goal, approval, abort, valid });
    try {
      const reason = req.displayReason?.["zh-CN"] || req.displayReason?.zh || req.reason || req.displayReason?.en;
      const call = req.callId && req.agent.session.snapshotEvents?.().findLast((e) => e.type === "tool/call" && e.data.callId === req.callId && e.data.name === req.toolName);
      const detail = [
        goal.id + " · " + goal.title + " · " + task.id,
        reason,
        call && JSON.stringify(call.data.arguments)
      ].filter(Boolean).join("\n");
      const item = permission(id, "允许子会话执行 " + req.toolName + " 吗？", detail, "仅允许本次", "拒绝");
      const reply = await ask(tree.session.id, item, lifetime);
      if (!valid()) return "cancelled";
      if (reply?.answer === "approve") return "allowed-once";
      return reply?.answer === "reject" ? "rejected" : "cancelled";
    } catch (error) {
      if (lifetime.aborted) return "cancelled";
      warn("DSH worker approval unavailable: " + errorMessage(error));
      return "unavailable";
    } finally {
      tools.delete(id);
      wake(tree.session.id);
    }
  }, { prepend: true });
  function pending(goal) {
    return [...tools.values()].filter((t) => t.goal === goal && t.valid()).map((t) => t.approval);
  }
  function sync(tree) {
    for (const t of tools.values()) if (t.tree === tree && !t.valid()) t.abort.abort();
    const id = tree.session.id;
    for (const goal of tree.data.goals ?? []) for (const approval of goal.approvals) {
      const key = approval.id;
      if (approval.status !== "pending" || approval.authority !== "user" || approval.revision !== goal.revision) {
        live.get(key)?.abort();
        withdrawn.delete(key);
        continue;
      }
      if (live.has(key) || withdrawn.has(key) || signal.aborted) continue;
      const abort = new AbortController();
      const lifetime = AbortSignal.any([signal, abort.signal]);
      live.set(key, abort);
      const request = approval.interview ? askInterview(id, goal, approval.interview.items, !!approval.interview.proposal, lifetime) : ask(id, prompt(goal, approval), lifetime);
      void request.then(async (reply) => {
        if (!reply) {
          withdrawn.add(key);
          return;
        }
        await control(id, { ...reply, approvalId: key, goalId: goal.id, revision: approval.revision }, "user");
      }).catch((error) => {
        if (lifetime.aborted) return;
        withdrawn.add(key);
        warn("DSH approval " + key + " pending: " + errorMessage(error));
      }).finally(() => live.delete(key));
    }
  }
  async function confirmPause(id, count) {
    const reply = await ask(id, permission(
      "pause-all-" + randomUUID(),
      "暂停全部任务？",
      "将暂停当前会话下 " + count + " 个需求的全部未完成任务，包括正在执行、排队和等待审批的任务。已写入的修改会保留，可在任务与审批中心逐项恢复。",
      "确认全部暂停",
      "取消"
    ), signal);
    return reply?.answer === "approve";
  }
  async function confirmGoal(id, goal, change) {
    const item = permission(
      "amend-" + randomUUID(),
      "将补充需求交给此需求的分析会话？",
      [goal.id, goal.title, change, "当前版本正在进行的任务将停止。"].join(" · "),
      "确认更新",
      "取消"
    );
    return (await ask(id, item, signal))?.answer === "approve";
  }
  return {
    sync,
    pending,
    confirmPause,
    confirmGoal,
    dismissed: (id) => withdrawn.has(id),
    reopen(id, key) {
      withdrawn.delete(key);
      wake(id, 0);
    }
  };
}
export {
  nativeApprovals
};
