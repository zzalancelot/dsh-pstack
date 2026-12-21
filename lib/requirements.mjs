// Generated from src/host by npm run build.
import { isRecord } from "../shared/contracts.mjs";
const requirementsProtocol = "You are the requirements analyst. Use only pstack_clarify, one action per turn. Ask only missing decisions about the user, goal, scope, exclusions, constraints and acceptance. Include tradeoffs in option descriptions and put your recommendation first. Ask in the user language. Use deliver for advice or a requested plan. For implementation use confirm with a complete objective, boundaries and acceptance criteria. Never infer authorization from preferences. Stop after each action. The host returns answers to this session.";
const productProtocol = "For an open product idea ask about purpose (offer help choosing), platform and scope (plan, clickable prototype or implementation), using those IDs. If the user needs ideas, ask one product_direction question with four distinct concrete ideas. Describe audience, core interaction and tradeoff in each option. Recommend one. Wait for a choice.";
const text = { type: "string", minLength: 1 };
const clarificationSchema = {
  action: { type: "string", enum: ["ask", "confirm", "deliver"] },
  questions: { type: "array", minItems: 1, maxItems: 4, items: {
    type: "object",
    additionalProperties: false,
    required: ["id", "question", "options"],
    properties: { id: text, question: text, detail: text, options: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: { type: "object", additionalProperties: false, required: ["label"], properties: { label: text, description: text } }
    } }
  } },
  prompt: { ...text, description: "confirm: complete scope including exclusions. deliver: final plan or advice for the user." },
  criteria: { type: "array", items: text, description: "Acceptance criteria required for confirm." }
};
function field(value, max = 600) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error("Invalid clarification text");
  return value.trim();
}
function questions(input) {
  if (!Array.isArray(input) || !input.length || input.length > 4) throw new Error("Expected 1-4 questions");
  const ids = /* @__PURE__ */ new Set();
  return input.map((q) => {
    if (!isRecord(q) || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) throw new Error("Expected 2-4 options");
    const id = field(q.id, 48);
    if (!/^[a-z][a-z0-9_]*$/i.test(id) || ids.has(id) || Object.hasOwn(Object.prototype, id)) throw new Error("Invalid question ID");
    ids.add(id);
    const options = q.options.map((o) => {
      if (!isRecord(o)) throw new Error("Invalid option");
      return { label: field(o.label, 120), ...o.description ? { description: field(o.description) } : {} };
    });
    if (new Set(options.map((o) => o.label)).size !== options.length) throw new Error("Duplicate options");
    return { id, question: field(q.question), options, ...q.detail ? { detail: field(q.detail, 1600) } : {} };
  });
}
const unsure = /没想好|还没定|不确定|没决定|没想法|帮我(?:选题|推荐|选个方向)|换一批|其他方向|都不|重新推荐|not sure|undecided|help me (?:choose|pick)/i;
const prototype = /(?:可点击|交互)(?:的|式)?原型|clickable prototype|interactive prototype/i;
const planOnly = /只要计划|计划单|^(?:先|只|仅)?(?:出|做|给我)?(?:一份)?(?:开发|产品)?(?:方案|计划)|先不(?:做|实现|开发)|不要(?:写代码|实现)|plan only|^plan\b/i;
function discussing(task) {
  return !!task?.requirements && task.requirements.stage !== "technical";
}
function reopenRequirements(goal, previous, planOnly2 = false) {
  if (goal.originalConstraints) goal.constraints = [...goal.originalConstraints];
  const state = { ...previous, stage: planOnly2 ? "plan" : "discussion", answers: { ...previous?.answers } };
  delete state.approved;
  return state;
}
function selections(state) {
  return [...new Set(Object.values(state.answers))].join(" · ");
}
function interview(state, args) {
  if (args.action === "ask") {
    const items = questions(args.questions);
    if ((state.needsDirection || items.some((q) => q.id === "product_direction")) && (items.length !== 1 || items[0]?.id !== "product_direction" || items[0].options.length !== 4))
      throw new Error("Ask product_direction alone with four distinct ideas");
    return { items };
  }
  if (args.action !== "confirm" || state.stage === "plan" || state.needsDirection) throw new Error("Implementation approval unavailable");
  if (state.product && (!state.answers.purpose || !state.answers.platform || !state.answers.scope))
    throw new Error("Collect purpose, platform and scope first");
  const prompt = field(args.prompt, 2400);
  if (!Array.isArray(args.criteria) || !args.criteria.length || args.criteria.length > 12) throw new Error("Acceptance criteria required");
  const criteria = args.criteria.map((item) => field(item, 300));
  const clickable = prototype.test(state.answers.scope ?? "") || prototype.test(prompt);
  const options = [clickable ? "确认制作可点击原型" : "确认开始实施", "继续讨论", "只要计划"].map((label) => ({ label }));
  return { items: [{
    id: "implementation",
    question: "是否按以下范围开始？",
    detail: [prompt, selections(state), "验收条件", ...criteria.map((c) => "• " + c)].filter(Boolean).join("\n"),
    options
  }], proposal: { prompt, criteria, clickable } };
}
function matchesQuestionOption(options, choice) {
  if (typeof choice !== "string" || !choice.trim()) return false;
  if (options.some((o) => o.label === choice)) return true;
  const suffix = /\s*(?:\((?:recommended|推荐)\)|（(?:recommended|推荐)）)\s*$/i;
  return options.filter((o) => o.label.replace(suffix, "") === choice).length === 1;
}
function interviewAnswer(items, result, confirmation) {
  if (!isRecord(result) || !Array.isArray(result.answers) || result.answers.length !== items.length) return;
  const values = {};
  for (const row of result.answers) {
    if (!isRecord(row) || typeof row.id !== "string" || Object.hasOwn(values, row.id) || !Array.isArray(row.selected)) return;
    const item = items.find((q) => q.id === row.id);
    if (!item || row.custom != null && typeof row.custom !== "string") return;
    const custom = row.custom?.trim();
    const [choice] = row.selected;
    if (custom && !confirmation && !row.selected.length) values[row.id] = field(custom, 1600);
    else if (!custom && row.selected.length === 1 && (confirmation ? item.options.some((o) => o.label === choice) : matchesQuestionOption(item.options, choice)))
      values[row.id] = choice;
    else return;
  }
  return JSON.stringify(values);
}
function applyInterview(goal, task, approval, answer) {
  const state = task.requirements;
  if (!state || !discussing(task) || !approval.interview) throw new Error("Stale requirements");
  const values = JSON.parse(answer);
  const { proposal, items } = approval.interview;
  if (!proposal) {
    Object.assign(state.answers, values);
    if (values.purpose || values.product_direction) {
      const choice = values.product_direction || values.purpose || "";
      state.needsDirection = unsure.test(choice);
      if (!state.needsDirection) state.answers.purpose = choice;
    }
    if (Object.entries(values).some(([key, v]) => !["purpose", "platform", "product_direction"].includes(key) && planOnly.test(v))) state.stage = "plan";
    return;
  }
  if (values.implementation === "只要计划") state.stage = "plan";
  if (values.implementation !== items[0]?.options[0]?.label) return;
  if (state.stage !== "discussion" || !goal.analysis || state.needsDirection) throw new Error("Implementation not authorized");
  state.stage = "technical";
  state.approved = approval.id;
  const selected = selections(state);
  goal.objective = [proposal.prompt, selected].filter(Boolean).join("\n");
  goal.criteria = proposal.criteria;
  goal.originalConstraints ??= [...goal.constraints];
  goal.constraints.push("用户确认的需求范围：" + proposal.prompt);
  if (selected) goal.constraints.push("用户选择：" + selected);
  if (proposal.clickable) {
    goal.deliverable = "clickable-prototype";
    goal.analysis.mode = "single";
    goal.constraints.push("只交付可点击原型。允许模拟数据，不做市场实验，不上线。");
    goal.criteria = ["主要页面符合用户选择，可按说明打开原型。" + selected, "关键控件可点击，跳转和反馈正确。", "核心流程可走通，有验证记录和复现步骤。", ...proposal.criteria];
  }
  task.prompt = goal.objective;
  task.criteria = goal.criteria;
}
export {
  applyInterview,
  clarificationSchema,
  discussing,
  interview,
  interviewAnswer,
  matchesQuestionOption,
  productProtocol,
  reopenRequirements,
  requirementsProtocol
};
