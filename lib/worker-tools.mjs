// Generated from src/host by npm run build.
import { CheckRejection } from "./worker-checks.mjs";
import { postKinds } from "../shared/board.mjs";
import { issueTypes } from "./workspace-repair.mjs";
import { clarificationSchema } from "./requirements.mjs";
import { registerPublicTool } from "./tool-surface.mjs";
import { checkNotice, suiteNames } from "./workspace-checks.mjs";
import { acceptanceLevels, workerRoutes } from "./workspace-goals.mjs";
import { resourcePoolsSchema } from "./workspace-resources.mjs";
import { isAgent } from "./workspace-state.mjs";
const text = { type: "string", minLength: 1 };
const strings = { type: "array", items: text };
function registerWorkerTools({ tools, assignment, worker, clarify, selectWorkflow }) {
  if (typeof tools()?.register !== "function") return;
  const register = (name, description, properties, required, execute, schema = {}) => registerPublicTool(tools(), {
    name,
    description,
    parameters: { type: "object", additionalProperties: false, properties, required, ...schema },
    output: { schema: { type: "object", additionalProperties: true }, render: (_args, value) => [{ type: "text", text: JSON.stringify(name === "pstack_check" ? checkNotice(value) : value) }] },
    async execute(args, exec) {
      try {
        return await execute(args, exec);
      } catch (error) {
        if (!(error instanceof CheckRejection)) throw error;
        return { accepted: false, recoverable: true, code: error.code, reason: error.message, source: "precondition" };
      }
    }
  }, (agent) => {
    const job = isAgent(agent) && assignment(agent.session);
    if (!job || !job.goalId || job.nativeLite) return false;
    if (job.routing) return name === "pstack_route";
    return name !== "pstack_route" && name === "pstack_clarify" === !!job.clarifying;
  });
  register(
    "pstack_route",
    "Optional. For self-contained requests reply directly without tools. Route by the final deliverable, even when the first step is reading. Choose research only for read-only file questions, calculations and static reports. Only explore for temporary reads if unsure, then choose a workflow. Use assessment for project analysis, diagnosis/test/review for executable checks. Use direct for edits, fixes and features including tests, even across files. Direct and research request file reads. Only single/parallel for separate analysis then implementation. For loopback websites use test and pstack_check runtime with curl. discussion/product for clarification, plan for plan only. Omit optional fields including acceptanceLevel unless explicitly requested.",
    {
      action: { type: "string", enum: ["explore", ...workerRoutes] },
      criteria: strings,
      constraints: strings,
      acceptanceLevel: { type: "string", enum: acceptanceLevels },
      requiredCapabilities: { type: "array", items: { type: "string", enum: ["isolatedShell", "remoteInventory"] } }
    },
    ["action"],
    selectWorkflow
  );
  register(
    "pstack_clarify",
    "Use context for project references, ask for missing decisions, confirm for prototype or implementation, deliver for advice only. Only context continues the turn.",
    clarificationSchema,
    ["action"],
    clarify
  );
  register(
    "pstack_work",
    'checkpoint: save unfinished work with evidence and stop. hold=true retains granted files until resume, release or cancel. register: declare relative writeScopes before changing existing files. Reads, isolated checks and new write destinations need no registration. Loads granted write tools. Never register in acceptance. capabilities: request a group via capability. skills: ask parent by capability, follow within permissions. permission: isolatedShell in ask mode only. Stop after permission, question or upgrade. context: policy and log. details: task or delivery by taskId. evidence: query=reads, or replay evidenceId with offset or line. Recheck changed files. Research inventory: query after inventory check. report: verdict, nonempty evidence string, coverage {C1:["proof"]}. ISSUES needs owner taskId.',
    {
      action: { type: "string", enum: ["post", "inbox", "wait-message", "checkpoint", "register", "upgrade", "question", "conflict", "report", "details", "context", "skills", "capabilities", "inventory", "evidence", "permission"] },
      to: strings,
      revision: { type: "integer" },
      key: text,
      message: { ...text, maxLength: 512 },
      kind: { type: "string", enum: postKinds },
      replyTo: { type: "integer" },
      checkId: text,
      issueType: { type: "string", enum: issueTypes, description: "Acceptance ISSUES only. Classify who can resolve it." },
      hold: { type: "boolean" },
      query: { type: "string", enum: ["top", "tests", "fixtures", "helpers", "files", "extensions", "reads", "namedTests"] },
      scope: text,
      summaryOnly: { type: "boolean" },
      evidenceId: text,
      line: { type: "integer", minimum: 1 },
      offset: { type: "integer", minimum: 0 },
      capability: { ...text, maxLength: 160, description: "Short capability, category or exact skill name" },
      plan: text,
      writeScopes: strings,
      dependencies: strings,
      readFiles: strings,
      interfaces: strings,
      resourcePools: resourcePoolsSchema,
      alternatives: { type: "array", maxItems: 2, items: {
        type: "object",
        additionalProperties: false,
        required: ["choice", "find", "replace"],
        properties: { choice: text, find: text, replace: { type: "string", maxLength: 512 } }
      } },
      question: text,
      choices: strings,
      verdict: { type: "string", enum: ["PASS", "ISSUES", "BLOCKED", "PARTIAL"] },
      stages: {
        type: "array",
        minItems: 1,
        maxItems: 24,
        description: "Optional. Omit for single results. All PASS or PARTIAL. Each PASS or ISSUES requires a pstack_check result id. Include blocked reasons.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "verdict", "evidence"],
          properties: { name: text, verdict: { type: "string", enum: ["PASS", "ISSUES", "BLOCKED"] }, checkId: text, evidenceIds: strings, evidence: text }
        }
      },
      evidence: text,
      coverage: { anyOf: [strings, { type: "object", additionalProperties: {
        anyOf: [text, { type: "array", items: { anyOf: [text, { type: "integer", minimum: 1 }] } }]
      } }] },
      taskId: text
    },
    ["action"],
    worker
  );
  register(
    "pstack_check",
    'Development: use read/glob for discovery, register before edits, then named suites WITHOUT script. Node runs owned tests in writeScopes or matching tests in readFiles. Use custom for isolated assertions. Only explicit full-suite requirements need project checks. Only for read-only file research: exactly {"suite":"inventory"} counts files, lib extensions and tests. Verify content separately. No deployment. artifact + packagePath + target checks manifest against HEAD. Otherwise use named suites or inspect/artifact/build/runtime/custom + script. Isolated bash -eu -o pipefail, project timeout (default 120s), no external network. Only runtime curl -fsS USER_URL can read an exact user-provided loopback URL. No binding ports or accessing devices. Use a declared, leased resource tool for exclusive operations. build starts in a disposable source copy with private Gradle home. Read-only sessions cannot write, including temp files. Otherwise write only in $PSTACK_TASK_TMP. Use explicit assertions. Host authorization applies.',
    {
      checkScope: { type: "string", enum: ["task", "project"], description: "node only. task requires attributable declared tests." },
      criterionId: { ...text, pattern: "^(task-[1-9][0-9]*/)?C[1-9][0-9]*$", description: "custom only. Use C1 or an exact assigned prior ID such as task-2/C1. Omit for diagnostics." },
      suite: { type: "string", enum: [...suiteNames, "inventory", "prepare"] },
      packagePath: { ...text, description: "artifact only" },
      target: { ...text, description: "artifact only" },
      reuse: { type: "boolean", description: "Reuse a passing named suite on unchanged inputs in this read-only worker plan only" },
      script: { ...text, maxLength: 8192, description: "Only for inspect, artifact, build, runtime or custom. Omit for named suites such as node." }
    },
    ["suite"],
    (args, exec) => worker({ action: "check", checkScope: args.checkScope, criterionId: args.criterionId, packagePath: args.packagePath, target: args.target, suite: args.suite, script: args.script, reuse: args.reuse }, exec),
    { if: { properties: { suite: { const: "inventory" } } }, then: { maxProperties: 1 } }
  );
}
export {
  registerWorkerTools
};
