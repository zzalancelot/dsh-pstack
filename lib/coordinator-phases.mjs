// Generated from src/host by npm run build.
import { teamOn } from "./persistent-team.mjs";
import { intakePhase, coordinatorPhases } from "./coordinator-intake.mjs";
import { summaryPrefix } from "./coordinator-messages.mjs";
import { current } from "./workspace-policy.mjs";
import { unfinished } from "./workspace-state.mjs";
function createCoordinatorPhases({ ctx, settings, pool, runtime, assignment, visible, signal, trees, wake }) {
  const requests = /* @__PURE__ */ new Map();
  const phases = /* @__PURE__ */ new WeakMap();
  const commands = new Set(["pstack", ...settings.aliases ?? []].map((name) => "/" + name));
  const phaseMasks = /* @__PURE__ */ new Map();
  const inspections = /* @__PURE__ */ new WeakMap();
  function inspectOnce(session, key) {
    const seen = inspections.get(session) ?? /* @__PURE__ */ new Set();
    if (seen.has(key)) throw new Error("Status already provided for this turn. Do not poll. Use the snapshot or finish.");
    seen.add(key);
    inspections.set(session, seen);
  }
  const preview = /* @__PURE__ */ new WeakSet();
  function resetPhase(session) {
    phaseMasks.get(session)?.dispose();
    phaseMasks.delete(session);
    preview.delete(session);
    inspections.delete(session);
    phases.delete(session);
    requests.delete(session.id);
  }
  signal.addEventListener("abort", () => {
    for (const session of phaseMasks.keys()) resetPhase(session);
  }, { once: true });
  function phaseAllows(session, suffix) {
    const phase = phases.get(session);
    if (phase === "live" && suffix === "create" && teamOn(settings.persistentTeam)) return false;
    return phase === void 0 ? suffix !== "parallel" : coordinatorPhases[phase].tools.includes("pstack_task_" + suffix);
  }
  function setPhase(session, phase) {
    const previous = phases.get(session);
    phases.set(session, phase);
    const mask = phaseMasks.get(session);
    if (mask?.apply && (!previous || coordinatorPhases[previous].tools !== coordinatorPhases[phase].tools)) {
      mask.dispose();
      mask.dispose = mask.apply(phase);
    }
  }
  ctx.on?.("agent/inbox/claimed", ({ agent, message }) => {
    const session = agent.session;
    if (message?.source?.kind === "user") {
      resetPhase(session);
      if (assignment(session)) return;
      const original = message.content?.filter((p) => p.type === "text").map((p) => p.text).join("\n") ?? "";
      if (/^\s*\/pstack-off(?:\s|$)/.test(original)) return;
      intakeMode(session, original);
    } else {
      const source = message?.source;
      if (source?.kind !== "skill-invocation" || source.form !== "instructions") return;
      if (source.name === "pstack-off") return resetPhase(session);
      if (!source.name || !commands.has("/" + source.name) || phaseMasks.has(session) || assignment(session)) return;
      if (!phases.has(session)) intakeMode(session, "/" + source.name);
    }
    const phase = phases.get(session);
    if (!phase || session.header?.origin === "subagent") return;
    const full = visible(agent, true, preview.has(session));
    if (!full && (phase !== "summary" && phase !== "dispatch" || !runtime.standard?.(agent))) return;
    const scoped = agent.ctx !== ctx ? agent.ctx?.get?.("tools") : void 0;
    if (scoped?.restrict) {
      if (full) {
        const apply = (mode) => pool.mask(agent, new Set(coordinatorPhases[mode].tools), false, true);
        phaseMasks.set(session, { dispose: apply(phase), apply });
      } else {
        const allow = [
          "pstack_delegate",
          "pstack_subagent",
          "pstack_implement",
          "pstack_collaboration",
          "pstack_closeout",
          "pstack_verify",
          "list_agents",
          "wait_agent",
          "send_message",
          "read",
          "todo_write",
          "pstack_recall",
          "ask_user_question"
        ];
        phaseMasks.set(session, { dispose: scoped.restrict({ allow }) });
      }
    }
  });
  function intakeMode(session, original = "") {
    const command = original.trimStart().match(/^\/\S+/)?.[0];
    const entry = command && commands.has(command);
    if (entry && visible({ session }, true, true)) preview.add(session);
    if (original && !original.startsWith(summaryPrefix)) requests.set(session.id, original);
    const text = entry ? original.trimStart().slice(command.length) : original;
    const phase = original.startsWith(summaryPrefix) ? "summary" : intakePhase(text);
    const tree = trees.get(session.id);
    const latest = tree?.data.goals?.at(-1);
    const related = latest?.parallel && /继续|接着|再次|本轮|上轮|前一轮|复用|重算|重新|验收|复核|重派|重试|补位|排队|并行|并发|任务池|工作者|上一轮|交接|旁路任务|\b(?:retry|resume|queue|workers?)\b/i.test(text);
    const live = teamOn(settings.persistentTeam) || related || tree?.data.goals?.some((g) => current(tree, g).some((t) => unfinished(t) && (g.parallel || t.checkpoint)));
    setPhase(session, live && ["intake", "dispatch", "parallel", "control"].includes(phase) ? "live" : phase);
  }
  function observeIntake(session, event) {
    if (event.type === "user/message" && event.data?.source?.kind === "user" && visible({ session })) {
      const text = event.data.content?.filter((p) => p.type === "text").map((p) => p.text).join("\n");
      intakeMode(session, text);
    }
    if (event.type === "turn/end") {
      if (phases.get(session) === "summary" && trees.has(session.id)) wake(session.id);
      resetPhase(session);
    }
  }
  return {
    resetPhase,
    phaseAllows,
    inspectOnce,
    observeIntake,
    intakeMode,
    phaseOf: (session) => phases.get(session),
    requestFor: (id) => requests.get(id),
    isPreview: (session) => preview.has(session),
    isCommand: (command) => commands.has(command)
  };
}
export {
  createCoordinatorPhases
};
