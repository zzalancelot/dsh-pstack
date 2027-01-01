// Generated from src/host by npm run build.
import { changedDelivery, priorCriteria } from "./delivery-dependencies.mjs";
import { checkKey, isCriterionId } from "./check-identity.mjs";
import { verificationFingerprint, selectNodeTests, missingNodeEvidence, requiresProject } from "./task-verification.mjs";
import { CheckInterrupted, checkTimeout } from "./check-timeout.mjs";
import { bytes, digest, gitProvider } from "./team-workspace.mjs";
import { dataRequest, baseVersion, regress } from "./team-business.mjs";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { errorMessage } from "../shared/contracts.mjs";
import { discoverArtifacts } from "./worker-discovery.mjs";
import { inventory } from "./worker-results.mjs";
import { checkStatus, artifactScript, checkScript, probeSandbox, projectScripts, suiteNames, runCheck } from "./workspace-checks.mjs";
import { grant, dependency, changedInput } from "./workspace-goals.mjs";
import { allowsInventory, lookup, reportOnly } from "./workspace-policy.mjs";
import { RUNNING } from "./workspace-state.mjs";
class CheckRejection extends Error {
  constructor(code, reason) {
    super(reason);
    this.code = code;
  }
}
function createWorkerChecks({
  ctx,
  tools,
  pool,
  assignment,
  locked,
  save,
  wake,
  updateWorker,
  withCwdLock,
  open,
  peerTasks
}) {
  const discoveries = /* @__PURE__ */ new Map();
  function shellGate(task, job) {
    if (task.role === "analyst") return "Analysis uses inventory and scoped reads only";
    if (task.permissionMode === "strict" && task.taskType === "research" && (reportOnly(task) || task.reportsOnly))
      return "Strict research: use inventory and scoped reads only";
    if (task.permissionMode === "ask" && task.shellApproved !== true)
      return task.shellApproved === false || job.context?.policy?.noEscalation ? "Shell authorization prohibited. Use scoped reads or report BLOCKED." : "Use inventory if possible. Otherwise pstack_work action=permission capability=isolatedShell with question, then stop.";
    return void 0;
  }
  async function shellReady(task, exec) {
    const available = await probeSandbox(tools(), exec, task, ctx.get("sandbox"));
    exec.signal?.throwIfAborted();
    if (assignment(exec.agent.session)?.taskId !== task.id || !RUNNING.has(task.status) || task.park || task.paused)
      throw new Error("Stale sandbox probe");
    task.capabilities = { ...task.capabilities, isolatedShell: available, sandboxProbedAt: Date.now() };
    return available;
  }
  async function check(args, exec, job, active) {
    const id = job.coordinatorSessionId;
    if (args.suite === "prepare" && args.script === "node --version") delete args.script;
    const suite = args.suite;
    if (!suite) throw new Error("Unknown suite");
    if (args.checkScope !== void 0 && (suite !== "node" || !["task", "project"].includes(args.checkScope)))
      throw new CheckRejection("PSTACK_ARGUMENTS", "checkScope is task or project for node only");
    const criterionId = args.criterionId;
    if (criterionId !== void 0 && (suite !== "custom" || args.reuse))
      throw new CheckRejection("PSTACK_ARGUMENTS", "Use criterionId with a fresh custom check only.");
    let testFiles;
    const listing = args.suite === "inventory";
    if (listing && [args.script, args.packagePath, args.target, args.reuse].some((v) => v !== void 0))
      throw new Error('Inventory accepts no script, paths, target or reuse. Run exactly pstack_check({"suite":"inventory"}) in the assigned workspace.');
    if (args.packagePath !== void 0 || args.target !== void 0) {
      if (args.suite !== "artifact" || args.script !== void 0) throw new Error("Artifact identity checks do not accept scripts");
      args.script = artifactScript(args.packagePath, args.target);
    }
    if (listing) {
      if (!pool.canRead(exec.agent))
        throw new Error('Inventory requires filesystem.read and accepts no script. Request pstack_work(action="capabilities", capability="filesystem.read").');
      pool.noteUse(exec.agent, "read");
      const tree2 = await open(id), task2 = active(tree2);
      if (!allowsInventory(task2) && !task2.report && (task2.taskType === "development" || task2.role === "acceptance")) {
        const listing2 = await inventory(job.cwd, task2, exec.signal);
        if (active(tree2) !== task2 || !pool.canRead(exec.agent)) throw new Error("Stale inventory request");
        return {
          discoveryOnly: true,
          counts: JSON.parse(listing2.output),
          next: "Use glob/read for files. This listing is not test evidence. Use pstack_check for actual tests or runtime HTTP checks."
        };
      }
    } else if (suite !== "prepare") {
      try {
        checkScript(suite, args.script);
      } catch (error) {
        if (errorMessage(error).startsWith("[PSTACK_DEPLOY_DENIED]")) throw error;
        throw new CheckRejection("PSTACK_ARGUMENTS", errorMessage(error));
      }
    }
    const tree = await open(id);
    if (!listing) {
      const candidate = active(tree);
      const gate = shellGate(candidate, job);
      if (candidate.report) throw new Error("Already reported");
      if (gate) throw new Error(gate);
      if (["custom", "inspect"].includes(suite) && allowsInventory(candidate) && !candidate.mandatorySuites?.length && !candidate.checks?.some((c) => c.suite === args.suite) && !await shellReady(candidate, exec)) {
        await locked(id, () => save(tree));
        throw new Error("Sandbox unavailable. Use inventory and scoped reads, or report BLOCKED for missing proof.");
      }
    }
    const owner = active(tree), contract = lookup(tree, owner.goalId);
    const execute = (worker, name, script, file, callId) => runCheck(
      tools(),
      callId ? { ...exec, callId, agent: exec.agent, signal: exec.signal } : exec,
      job.cwd,
      worker,
      name,
      script,
      ctx.get("sandbox"),
      file,
      contract.original,
      ctx.get("shell"),
      tree.cwd,
      ctx.get("jobs"),
      file ? void 0 : testFiles
    );
    if (suite === "prepare") {
      const examples = contract.business?.items.filter((c) => c.self && !c.carried && c.author === owner.id && c.task === owner.id) ?? [];
      const space = owner.space;
      if (contract.deliveryPolicy?.version !== 2 || !examples.length || !space || !owner.granted || owner.paused || owner.approvalId || owner.revision !== contract.revision || args.script !== void 0) throw Error("Use prepare without script after owner registration");
      const revision = contract.revision;
      const manifest = () => examples.map((c) => {
        const file = c.file, body = bytes(job.cwd, file);
        if (!body || !body.toString().includes("node:test") || !body.toString().includes("node:assert") || !owner.writeScopes.includes(file))
          throw Error("Write the assigned example first: " + file);
        return { file, hash: digest(body), revision, base: space.base };
      });
      const files = manifest();
      if (owner.selfTests) {
        if (owner.selfTests.length !== files.length || files.some((f) => !owner.selfTests?.some((s) => s.file === f.file && s.hash === f.hash && s.base === f.base && s.revision === revision)))
          throw Error("Stale baseline example");
        return { prepared: true, reused: true };
      }
      const clean = () => !gitProvider.diff(space).some((p) => !files.some((f) => f.file === p));
      if (!clean()) throw Error("Prepare examples before implementation");
      const captured = [];
      for (const file of files) {
        if (active(tree) !== owner || shellGate(owner, job)) throw Error("Stale authority");
        const check2 = randomUUID();
        const r = await execute(owner, "node", void 0, file.file, check2);
        if (!r.terminal || r.exitCode !== 1 || !r.outputHash || !/^# fail [1-9]\d*$/m.test(r.output) || !["skipped", "cancelled", "todo"].every((k) => r.output.includes("# " + k + " 0"))) throw Error("Expected failing named case. Confirm already satisfied behavior with Human.");
        captured.push({ ...file, outputHash: r.outputHash, check: check2 });
      }
      const evidence = captured;
      return locked(id, async () => {
        if (active(tree) !== owner || contract.revision !== revision || owner.paused || owner.approvalId || !owner.granted || owner.selfTests || !clean() || JSON.stringify(files) !== JSON.stringify(manifest())) throw Error("Stale preparation");
        owner.selfTests = evidence;
        await save(tree);
        return { prepared: true, next: "Implement and run suite=node" };
      });
    }
    if (["npm", "check", "integration", "e2e"].includes(suite) && !existsSync(resolve(job.cwd, "package.json")))
      throw new CheckRejection("PSTACK_NO_MANIFEST", "[PSTACK_NO_MANIFEST] No package.json. Use inspect or the project build script.");
    if (suite === "check" && !(await projectScripts(job.cwd)).check)
      throw new CheckRejection("PSTACK_NO_SCRIPT", "[PSTACK_NO_SCRIPT] No npm check script. Use node for node --test, npm for npm test or custom for assertions.");
    const attempt = { id: randomUUID(), suite, ...criterionId ? { criterionId } : {}, at: Date.now(), passed: false, output: "No terminal result" };
    const admission = await locked(id, async () => {
      const t = active(tree);
      const prior = t.role === "worker" ? priorCriteria(tree, t) : [];
      if (criterionId !== void 0 && !isCriterionId(criterionId, t.criteria) && !prior.some((c) => c.criterionId === criterionId))
        throw new CheckRejection("PSTACK_ARGUMENTS", "Expected a criterionId assigned to this task.");
      if (t.report) throw new Error("Already reported");
      if (listing && !allowsInventory(t))
        throw new Error("Inventory only supports read-only research without required shell checks");
      const waiting = t.dependencies?.find((key2) => dependency(tree, key2).status !== "completed");
      const reason = waiting ? "Wait for prerequisite " + waiting : (!t.granted || t.carried?.length || t.continuesTaskId) && await changedInput(tree, t, true, "use");
      if (reason) throw new CheckRejection("PSTACK_DEPENDENCY", "[PSTACK_DEPENDENCY] " + reason);
      if (!t.granted && t.role !== "acceptance") {
        if (t.replan || t.approvalId || t.writeScopes.length || t.resourcePools?.length)
          throw new CheckRejection("PSTACK_RESOURCE_REQUIRED", "[PSTACK_RESOURCE_REQUIRED] Wait for approval or register the required resources.");
        if (t.readFiles?.length) t.plan ??= "Stable inputs";
        await withCwdLock(tree.cwd, () => grant(tree, t, peerTasks(tree)));
        await updateWorker(tree, t);
        if (!t.granted) {
          await save(tree);
          wake(id);
          exec.concludeTurn?.();
          throw new Error("Task parked");
        }
      }
      if (contract.taskOnly && !t.parallelId && t.role === "worker") t.scopedEvidence = true;
      if (prior.length || contract.taskOnly && requiresProject(t, contract)) t.nodeScope = "project";
      if (suite === "node" && (t.parallelId || contract.taskOnly) && t.role === "worker" && !t.memberId && !t.space && !contract.business) {
        try {
          testFiles = selectNodeTests(job.cwd, t, contract, args.checkScope);
        } catch (error) {
          throw new CheckRejection("PSTACK_ARGUMENTS", errorMessage(error));
        }
        if (!testFiles && args.checkScope === "task")
          throw new CheckRejection("PSTACK_ARGUMENTS", "No attributable test or project verification required. Use checkScope=project.");
        t.nodeScope = testFiles ? "task" : "project";
      } else if (args.checkScope === "task") throw new CheckRejection("PSTACK_ARGUMENTS", "Task scope unavailable here.");
      t.checks ??= [];
      const last = t.checks.filter((c) => checkKey(c) === checkKey(attempt)).slice(-2);
      if (args.suite === "node" && last.length === 2 && last.every((c) => !c.passed && /\b(?:tests 0|0 tests)\b/i.test(c.output)) && last.every((c) => c.fingerprint === last[0]?.fingerprint) && last[0]?.fingerprint === await verificationFingerprint(job.cwd, t))
        throw new CheckRejection("PSTACK_EMPTY_SUITE", "[PSTACK_EMPTY_SUITE] Repeated empty node suite. Inspect project tests or change plan.");
      if (!listing && args.reuse && !exec.signal?.aborted && !t.writeScopes?.length && t.role !== "acceptance" && !args.script && last.at(-1)?.passed && last.at(-1)?.timeoutMs === await checkTimeout(tree.cwd, suite, suiteNames, contract.original, ctx.get("shell")).catch(() => -1) && last.at(-1)?.fingerprint === await verificationFingerprint(job.cwd, t))
        return { cached: JSON.parse(JSON.stringify(last.at(-1))) };
      if (t.role === "acceptance" && suite === "node") delete t.businessProof;
      if (t.contractTask?.kind === "reviewer") delete t.redTest;
      const inputs2 = { ...t };
      if (criterionId) t.boundCriteria = [.../* @__PURE__ */ new Set([...t.boundCriteria ?? [], criterionId])];
      t.checks.push(attempt);
      await save(tree);
      return { task: t, inputs: inputs2 };
    });
    if ("cached" in admission) return { ...admission.cached, reused: true };
    const { task, inputs } = admission;
    const key = exec.agent.session.id;
    if (!listing && !task.remoteDiscovery && !discoveries.has(key)) {
      discoveries.set(key, discoverArtifacts(tools(), exec, task, lookup(tree, task.goalId)));
    }
    const remote = listing ? void 0 : task.remoteDiscovery ?? await discoveries.get(key);
    let dataProof;
    let selfTests, localProof;
    let red;
    let proof;
    let result, failure;
    try {
      if (remote && !task.remoteDiscovery) await locked(id, async () => {
        const t = active(tree);
        if (!t.checks?.some((c) => c.id === attempt.id)) throw new Error("Task plan changed during discovery");
        t.remoteDiscovery = remote;
        await save(tree);
      });
      const record = listing ? await inventory(job.cwd, task, exec.signal) : await execute(inputs, suite, args.script);
      result = { ...record, id: attempt.id, ...criterionId ? { criterionId } : {} };
      const goal = lookup(tree, task.goalId);
      const trusted = suite === "node" && result.passed && result.terminal && dataRequest(tree, goal, task);
      if (trusted && task.businessBase === baseVersion(tree.cwd) && active(tree) === task && !shellGate(task, job)) {
        const r = await execute(task, "node", void 0, trusted.file, randomUUID());
        if (r.terminal && r.passed && r.fingerprint && r.outputHash && r.commandHash && r.fingerprint === result.fingerprint && /^# pass [1-9]\d*$/m.test(r.output) && ["fail", "skipped", "cancelled", "todo"].every((k) => r.output.includes("# " + k + " 0")))
          dataProof = { version: r.fingerprint, check: attempt.id, root: task.businessBase, hash: trusted.hash, output: r.outputHash };
      }
      const examples = goal.business?.items.filter((c) => c.self && !c.carried && c.author === task.id) ?? [];
      if (examples.length && task.space && result.terminal && (suite === "node" || goal.deliveryPolicy?.version !== 2 && suite === "custom" && result.passed && !task.selfTests)) {
        const baseline = suite === "custom";
        if (baseline && gitProvider.diff(task.space).some((p) => !examples.some((c) => c.file === p))) throw Error("Capture examples before implementation");
        const captured = [];
        for (const c of examples) {
          const file = c.file;
          const body = bytes(job.cwd, file);
          if (!body || !body.toString().includes("node:test") || !body.toString().includes("node:assert") || !task.writeScopes.includes(file) || active(tree) !== task || task.paused || shellGate(task, job)) throw Error("Missing authorized owner case");
          const hash = digest(body);
          if (!baseline && !task.selfTests?.some((x) => x.hash === hash && x.file === file)) throw Error("Missing or changed baseline example. Run suite=prepare before implementation");
          const r = await execute(task, "node", void 0, file, randomUUID());
          if (!r.terminal || r.fingerprint !== result.fingerprint || !r.outputHash || !/^# tests [1-9]\d*$/m.test(r.output) || !["skipped", "cancelled", "todo"].every((k) => r.output.includes("# " + k + " 0")) || (baseline ? r.exitCode !== 1 || !/^# fail [1-9]\d*$/m.test(r.output) : !r.passed || r.exitCode !== 0))
            throw Error(baseline ? "Expected a real failing baseline. Ask Human if already satisfied." : "Local example failed: " + c.id + " " + r.output.slice(-800));
          captured.push({ file, hash, revision: goal.revision, base: task.space.base, outputHash: r.outputHash, check: attempt.id });
        }
        if (baseline) selfTests = captured;
        else if (result.exitCode === 0 && result.fingerprint && (result.passed || /^(?:#|ℹ) tests 0$/m.test(result.output))) {
          result.passed = true;
          localProof = { check: attempt.id, version: result.fingerprint, keys: examples.map((c) => c.id) };
        }
      }
      if (task.contractTask?.kind === "reviewer" && result.passed && result.terminal && !listing) {
        const file = task.contractTask.file;
        const body = bytes(job.cwd, file);
        if (!body || !body.toString().includes("node:test") || !body.toString().includes("node:assert")) throw Error("Expected Node test assertions");
        if (active(tree) !== task || shellGate(task, job)) throw Error("Stale test assignment");
        const attemptResult = await execute(task, "node", void 0, file, randomUUID());
        if (!attemptResult.terminal || attemptResult.exitCode !== 1 || !/^# fail [1-9]\d*$/m.test(attemptResult.output) || !attemptResult.outputHash || !result.fingerprint || attemptResult.fingerprint !== result.fingerprint)
          throw Error("Expected a failing named baseline case. Ask Human if the requirement is already satisfied.");
        red = { check: attempt.id, hash: digest(body), outputHash: attemptResult.outputHash, version: result.fingerprint };
      }
      if (goal.business && task.role === "acceptance" && suite === "node") {
        proof = await regress(tree, goal, task, attempt.id, async (file) => {
          exec.signal.throwIfAborted();
          if (active(tree) !== task || shellGate(task, job) || task.paused || task.approvalId) throw Error("Stale business execution");
          return { ...await execute(task, "node", void 0, file, randomUUID()), id: attempt.id };
        });
        if (proof.status === "passed" && proof.checks.length && result.terminal && result.exitCode === 0 && /^(?:#|ℹ) tests 0$/m.test(result.output) && result.fingerprint === proof.candidate) result.passed = true;
      }
    } catch (error) {
      failure = error;
    } finally {
      if (!listing) discoveries.delete(key);
    }
    return locked(id, async () => {
      const t = active(tree);
      const record = t.checks?.find((item) => item.id === attempt.id);
      if (!record) throw new Error("Task plan changed during test");
      if (!listing && (result?.terminal || /no sandbox backend|sandbox.*unavailable|no supported read-only test sandbox/i.test(errorMessage(failure))))
        t.capabilities = { ...t.capabilities, isolatedShell: !!result?.terminal, sandboxProbedAt: Date.now() };
      if (exec.signal?.aborted) failure = new CheckInterrupted("cancelled", "Check cancelled.", failure instanceof CheckInterrupted ? failure.timeoutMs : result?.timeoutMs);
      if (failure) {
        result = void 0;
        record.terminal = false;
        record.outcome = failure instanceof CheckInterrupted ? failure.outcome : "incomplete";
        if (failure instanceof CheckInterrupted && failure.timeoutMs) record.timeoutMs = failure.timeoutMs;
      } else {
        if (dataProof) t.dataProof = dataProof;
        if (selfTests && !t.selfTests) t.selfTests = selfTests;
        if (localProof) t.localProof = localProof;
        if (red) t.redTest = red;
        if (proof && t.checks?.findLast((c) => c.suite === "node") === record) t.businessProof = proof;
      }
      if (failure) record.output = errorMessage(failure).slice(0, 600);
      else if (result) {
        const { listing: transient, ...evidence } = result;
        if (evidence.passed && evidence.terminal) result.outcome = evidence.outcome = "passed";
        Object.assign(record, evidence);
      }
      if (t.stopOnExit && result?.terminal && result.shellExitCode === t.stopOnExit && !result.passed && !/cannot create temp file for here-document|sandbox-exec:|bwrap:|operation not permitted|permission denied|command not found/i.test(record.output)) {
        const evidence = "Check " + record.id + " exited " + result.exitCode + ": " + record.output;
        t.report = { version: 1, verdict: "BLOCKED", evidence, at: Date.now() };
        t.phase = "reported";
        await updateWorker(tree, t);
        await save(tree);
        exec.concludeTurn?.();
        wake(id);
        return { ...result, stopped: true, reason: "Requested nonzero exit. No retry." };
      }
      await save(tree);
      if (failure && !listing && allowsInventory(t) && pool.canRead(exec.agent) && /no sandbox backend|sandbox.*unavailable/i.test(errorMessage(failure)))
        throw new Error(errorMessage(failure) + " Use pstack_check suite=inventory and targeted reads instead.");
      if (failure) throw failure;
      const receipt = proof ? { ...result, business: proof } : remote ? { ...result, remote } : result;
      if (proof && proof.status !== "passed") return { ...receipt, next: "Report BLOCKED with the business evidence. Do not edit checks, repeat attempts or claim product delivery." };
      if (t.delivery !== "fail" && result?.terminal && result.fingerprint) {
        const { latest, missing } = checkStatus(t.checks, result.fingerprint, t.boundCriteria);
        const pending = missing.filter((name) => !latest.has(name) || latest.get(name)?.fingerprint || latest.get(name)?.terminal === false);
        if (pending.length) {
          const hint = !result.passed && args.script ? " Fix genuine failures. For expected errors assert child status and streams in memory (e.g. spawnSync). No temp files. Nonzero exit/rc markers fail checks." : "";
          return { ...receipt, next: "PASS needs fresh passing checks for: " + pending.join(", ") + "." + hint };
        }
        if (t.delivery && result.passed) {
          if (missing.length) return { ...receipt, next: "Wait for the remaining checks before reporting." };
          if (t.outputFile && !t.createdFiles?.some((c) => c.file === t.outputFile) && priorCriteria(tree, t).length) {
            const issue = await changedDelivery(tree, t, "write");
            return { ...receipt, next: issue ?? "Write only your declared output. Then repeat prior assertions and full Node on the final tree." };
          }
          if (missingNodeEvidence(t, contract)) return { ...receipt, next: t.nodeScope === "task" ? "Run pstack_check suite=node before PASS." : "Run pstack_check suite=node checkScope=project before PASS." };
          if (t.carried?.length) {
            const issue = await changedDelivery(tree, t, "diagnose");
            if (issue) return { ...receipt, next: issue };
          }
        }
      }
      if (t.delivery && result?.passed) return { ...receipt, next: t.delivery === "hold" ? "If the current stage file was saved, checkpoint now with evidence and hold=true." : t.holdSlot ? "Call pstack_work checkpoint with hold=false and evidence now. Host retains the slot." : t.delivery === "fail" ? "Run the requested negative case with its actual exit status." : "If all assigned files and checks are complete, submit pstack_work report PASS with evidence now. No stages, duplicate checks or checkpoint." };
      if (!result?.passed || !exec.concludeTurn || t.role !== "acceptance" || t.acceptanceLevel !== "L2") return receipt;
      const outstanding = t.mandatorySuites?.filter((name) => !t.checks?.findLast((c) => c.suite === name)?.passed);
      return { ...receipt, next: outstanding?.length ? "Check required suites: " + outstanding.join(", ") : "Compare fresh evidence to criteria. If covered submit pstack_work report now. Otherwise check only missing claims. Do not register, replan or duplicate checks." };
    });
  }
  return { shellGate, shellReady, check };
}
export {
  CheckRejection,
  createWorkerChecks
};
