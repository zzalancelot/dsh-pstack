# User guide

[中文](GUIDE.zh.md) · [Documentation](README.md) · [Project](../README.md)

DSH pstack is a task workflow and multi-model collaboration plugin for DeepSeek Harness. It adapts Lauren Tan's pstack methods into on-demand skills that help agents break down tasks, coordinate implementation and review, and check results and verification evidence before delivery.

Read in order: [install](#install) → [enter and exit](#entry-consent-and-exit) → [settings](#settings) → [discussion](#collaboration-and-delivery) → [verification](#delivery-and-verification).

## Install

### Install from npm

Open **Plugins → Add plugin** in Harness and enter the npm package name and version.

```text
ds-harness-pstack@0.90.0
```

Confirm installation, enable the plugin and restart if prompted. Configure models and workflow options on the **Plugins → DSH pstack** detail page. Installation does not configure model credentials.

The official npm package is [ds-harness-pstack](https://www.npmjs.com/package/ds-harness-pstack). The shorter name `dsh-pstack` belongs to a different package.

For GitHub Packages users, the alternative package is `@zzalancelot/ds-harness-pstack`. Configure the `@zzalancelot` scope for `https://npm.pkg.github.com` and follow [GitHub’s npm authentication instructions](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry). Install only one distribution per profile. Both register the same pstack tools. The npm installation above remains the default.

### CLI installation

Open Desktop once to initialize its profile, then fully quit the app. Use the `dsh` launcher supplied by that Desktop installation to add the npm package to the Desktop profile.

```sh
dsh plugin --profile desktop add -w ds-harness-pstack@0.90.0
```

For a standalone Web Host, use its own `dsh`, `DSH_HOME` and profile, replacing `desktop` with the actual name (usually `web`). A separate global CLI cannot manage Desktop's reserved `desktop` profile in place of its launcher.

### Updates and local development

To upgrade, repeat the installation in the same profile with the desired published version after `@`. Restart Harness if prompted.

For local development, use the same launcher with an absolute path to the checkout.

```sh
dsh plugin --profile desktop add -w /absolute/path/to/dsh-pstack
```

You can also pass a built `.tgz` file. See [development](DEVELOPMENT.md#npm-packaging-and-ci) for building and validating archives.

After local edits, reinstall the local path and restart if prompted. Refreshing the page alone may leave old code running.

## Entry, consent and exit

### Enter the workflow

Type `/pstack <task>` or a configured alias. Entry is confirmed by a committed skill-instruction message. Previews, skill discovery and restored history do not authorize models.

### Entry authorization

Since 0.62.0 automatic child-model authorization is enabled by default. Plugin activation, settings saves and committed entry use the host's settings API to enable selection and merge catalogue-validated native role/pool routes into its allowlist. Existing routes and the default child model remain intact. This host setting applies to all sessions; CLI routes are excluded. Disable automatic synchronization in pstack settings to stop future writes, without revoking existing grants. API, persistence or metadata failures remain visible rather than claiming authorization. With inherit-only settings and an empty host list, entry supplies the current parent route when available. Legacy hosts retain their first-policy protocol; new hosts never receive the removed legacy event.

The entry reply should state the actual outcome in one line, supplied by `entryAuthorization` in preflight. Existing legacy session policies are retained without expansion. CLI routes and unavailable models are excluded. Empty results and write failures remain visible while mode entry succeeds. Without authorization, explicit child selection remains limited to the parent route. Child sessions cannot broaden their permissions.

Authorization does not prove execution or adapter support for explicit model selection. Preflight still checks those capabilities; runtime events identify actual participants.

### Exit the workflow

**Lite** applies only to the foreground session you interact with. Once you have entered Standard or Full with `/pstack` or a configured alias, submit `/pstack-off` in that same session. The composer shows Lite. Your current agent handles new requests directly in the same workspace using ordinary DSH tools, without starting pStack’s multi-agent workflow.

Leaving Full keeps its background runtime active. Concurrent tasks continue and existing file locks remain in effect. For example, while workers run tests, you can fix a typo in an unlocked README. Submit `/pstack` again to restore Standard or Full according to the session settings.

Lite keeps context filtering and authorized host tools. When a file edit needs a lock, the composer shows the filename and elapsed wait. The current holder finishes first. If A holds the lock and B and C are waiting, the order becomes A → Lite → B → C. If B has already acquired the lock, Lite waits for B to release it. Lite edits to the same file run in arrival order.

Stop the current operation to cancel the wait. Other files can still be edited independently. Bash commands and patches have no reliable single target, so they still check the entire workspace and report conflicts immediately.

Sessions that never entered pStack or received only `/pstack-off` stay unlabeled. Automatic workflow injection and automatic exit after a single task do not trigger Lite.

`/pstack-off` is a native command without arguments. It waits for the foreground agent to become idle and records the exit. With billion-context enabled, it saves a one-time rule for the current agent to run `acp_status`, compress eligible consumed ranges with `compress`, and confirm the result before answering the next request. No eligible range means skip; unavailable or failing tools mean report and continue with retained history. Native compaction is not stacked with ACP. The command starts no extra model turn and does not claim compression already happened. Without billion-context, it attempts one native compaction when history exceeds `exitCompactMinTokens` (8000 tokens by default); short histories skip compaction. Missing host services or failures are reported while exit still succeeds. Follow-up work uses the same agent. Exiting does not revoke the recorded model policy.

## Settings

The settings page retains roles, pools, collaboration and CLI fields. Unsaved edits are kept as a browser-local draft for reload/navigation recovery; browsers may warn on refresh/close. Saves carry a revision checked under the host's configuration locks. A stale page cannot overwrite a newer save. Reloading server values requires confirmation before discarding a dirty draft.

The page lists model roles, pools, independent review, multi-agent collaboration and model settings. Apply changes with “保存设置” (Save settings).

Under “独立评审” (Independent review), choose a configured DSH model or a local CLI. Model review sends the task scope and bounded change evidence to the selected provider in a fresh request without tools or prior conversation history. Include test results in the scope because the model cannot inspect files or run commands. Model reviews always run fresh.

Under “模型配置” (Model settings), expand “CLI 配置” for executable paths or “模型替换” to replace a model across review, roles and pools. Each model or local CLI appears once with its uses. Select a provider and then a model, or choose a local CLI directly in the provider list. If a binding includes independent review, the target CLI must support read-only review. Click “替换” to update all matching uses in the draft. Compatible reasoning levels stay in place. A warning identifies levels that will reset or be removed when switching to a CLI. Identical pool entries merge. Inherited selections and CLI paths stay unchanged.

Expand “渠道管理” (Channels) below “模型替换”. Each DSH provider is enabled by default. Uncheck a provider and save to disable all of its models in pStack. Re-enable it to restore its existing bindings. DeepSeek Harness API (`deepseek-official`) and DeepSeek Harness Account (`deepseek-account`) have independent switches even for identically named models. The parent conversation and global DSH permissions are unaffected.

“本地 CLI” (Local CLIs) lists discovered and custom CLI IDs separately. Disabling an ID preserves paths and assignments. pStack skips it for startup checks, dispatch and worker optimization. A required review bound to that CLI stays blocked until you enable it or select another reviewer. The switch has no effect on commands outside pStack.

“CLI 配置” shows the local Codex and Cursor defaults when available. Set a model ID to pass `--model` during independent review and worker optimization. You can add the same CLI with different models to the strong, medium and weak pools, for example `cli:codex@model-a` and `cli:codex@model-b`. A pool entry takes precedence over the per-CLI setting. Leave both blank to let the CLI choose. CLI entries do not become native DSH subagents.

The run ledger distinguishes the requested review model from the model reported by the CLI and marks reused reviews. Local defaults are hints only. When the CLI omits model metadata, the ledger shows “未确认” (unconfirmed).

Pools, health checks and worker optimization skip disabled providers. If a role, mandatory reviewer, inherited route or Full worker default depends on a disabled provider, choose another provider or enable it again.

Click “推荐” (Recommend) beside “模型分工” to refresh the native model list. A single DeepSeek Harness Account Flash call (`deepseek-account/deepseek-flash`) assigns each available model to exactly one of the strong, medium and weak pools. This updates enabled routes in all three draft pools and preserves disabled bindings, role assignments, role reasoning levels and independent review settings. Click “保存设置” to apply the draft. The call consumes model tokens. If account Flash is unavailable or the classification omits or duplicates a model, the draft stays intact and an error appears.

### Health checks

“健康度检查” probes the currently selected roles, extra bindings, pools and the selected review model or CLI without saving the form. It shows green “都可用” or a red list of unavailable routes/CLIs. Each unique model gets a small live test request; CLIs must successfully start with `--version`. Unselected CLIs and inherited session routes are skipped. Changing selections clears the old result. This checks neither per-session child authorization nor CLI login status.

### Child session optimization

Click “子对话优化” to run one available agent from the saved strong pool. This consumes model tokens. The agent selects optional sections using pstack protocols, section descriptions, and names, lengths and topics from a sessionless host sample. Conflicting workflows yield to pstack. Task requirements and host permissions and safety rules remain in force. The last successful policy survives failures and is stored in `pstack/worker-optimization.json` under the DSH user directory.

“新会话默认模式” selects Standard (default) or Full for sessions without a saved mode. Standard native workers start without tools, then use `pstack_worker` to request capabilities or retrieve skills. Host presets still apply.

A Standard native pool delegation can switch once after a transport failure to another authorized native model in the same pool. Explicit routes, access denials and user cancellation do not trigger switching. Closeout distinguishes worker delivery, parent rechecks and independent verification. Full requires current check evidence for each passing stage and coverage of every criterion for a staged PASS.

Standard and Full filter new dsh-purge prompt sections for coordinators and workers by default. Start a request with “Enable dsh-purge,” to opt in for that task. Existing history and unrelated sessions remain unchanged.

Workers automatically omit generic identities, desktop instructions and guidance for unavailable tools. Host sandbox and approval policies stay in effect. Standard preflight runs in full and only sends warnings to workers. The strong pool can select additional omissions for new sessions. An ordinary worker on a direct assignment can use authorized file tools and Bash immediately. These basic tools stay available while permitted. Workers with preassigned managed engineering tasks can start with a tool-free request to select groups. The next request includes protocol tools and the authorized selection, with one short file lookup hint. Write instructions require a grant and browser guidance requires a resource lease. Workers omit generic delegation and presentation rules. Keywords in task titles, objectives and criteria determine whether to include DSH source or Web GUI guidance. The extra request means net savings depend on prompt content and model caching.

### Worker capabilities

Open “子会话能力管理” in settings to rescan and search local tools, MCP entries, skills and prompt sections. Discovery runs locally on startup and tool changes. Results reflect the available host scope. A listed tool may be unavailable to a worker.

Idle tool removal is enabled by default under “自动回收空闲工具”. The submenu starts collapsed. With the box checked, click the arrow or title to edit loading policies and idle limits. Clearing the checkbox collapses and disables the submenu while preserving saved values. Each on-demand group has its own limit, measured in model requests. File reads default to 8, file changes and native Bash to 5, and browser, mobile and remote reads to 3. Enter 1–100 and press Enter or leave the field to save. A call or renewed request resets the group. Paused tasks, tools awaiting authorization and calls in progress do not accrue idle steps. Core protocol tools, automatic groups and built-in Full checks stay available under their existing rules.

The next request omits expired declarations and their guidance. Request them again with the `capabilities` action on `pstack_work` or native `pstack_worker`. This never changes permissions, resource leases or global registrations. DSH retains control of tool results. Disabling idle removal does not restore tools already removed.

Each step filters both inherited and agent-local tools such as `cua_run_code`. The extra filter applies only during tool capture. Global registrations and execution guards remain intact. If isolation fails, pstack blocks the request and reports the remaining tool names. Rescan in “子会话能力管理” to see the latest additional filtering or failure for this plugin run.

- Preassigned workers can reply with `{"needs":["filesystem.read"]}` and request further groups through `pstack_work(action="capabilities", capability="filesystem.read")`. Invalid JSON adds no on-demand tools. Hosts with scoped restrictions but no message injection start with only `pstack_work`.
- Choose on-demand, automatic after authorization, or hidden for file reads, file changes, browser, mobile and remote inspection. A pending request requires a write scope or resource lease. Unavailable tools stay hidden. Each new task starts with a fresh selection even in a reused session.
- New MCP providers enter the inventory. Only tools supported by Full execution policy can be exposed. Explicit strong-pool optimization can classify up to 64 unmatched tools with recognizable features per run using indices and fixed vocabulary tags. Suggestions affect the inventory only.
- Under the DSH user directory, `pstack/capabilities.json` stores names, categories, lengths and fingerprints. `pstack/capability-overrides.json` stores local policy. The cache excludes raw prompts and schemas. Unchanged entries reuse classifications. Live grants and tool availability are checked separately.

### Read-only checks and delivery

Read-only restrictions apply to task actions. DSH and pstack still persist session logs and task state. Report observed tool actions without promising zero disk writes.

The sidebar lists pstack workers under their parent session, collapsed by default. Use the arrow beside the parent to toggle the list and select a child title to open it. New workers in the same directory join the parent's DSH workspace, so uninstalling the plugin leaves them alongside the parent in that folder. Existing sessions use the saved project assignments and keep their original workspace membership. Archiving the parent also archives its finished workers in DSH. Active workers follow when their tasks finish. On startup, pstack checks for workers missed by earlier archives. Workers keep their original entry if the parent or assignment is missing.

Full coordinators forward every new request to a worker. Once all work on a new goal ends in a reply, verification or failure, the plugin queues a summary when the parent is idle. This can use an additional model call. Verified L1 reports fit in one notification when the serialized result is within 12,288 characters. For truncated evidence, continue from `nextOffset` with `pstack_task_output`. Revising or retrying a legacy goal enables notifications. Dormant goals stay silent. If an ordinary worker’s PASS on a managed task fails validation, the plugin records the reason and ends the turn.

Research workers with directory listing access can use `pstack_check(suite="inventory")` for fingerprinted counts of regular files, top-level entries, lib extensions and common test paths. It skips .git, node_modules, .pstack and symlinks, with a limit of 20,000 entries. Read source files for implementation claims and run any required suites separately.

Inventory returns a summary. Use `pstack_work(action="inventory", query="top")` for the top level. Other queries include `tests`, `fixtures`, `helpers`, `files` and `extensions`. Select a relative directory with `scope`, use `summaryOnly` for counts and follow `nextOffset` for more rows. Test classification uses path and name heuristics. After reload, recovery requires matching listing and project fingerprints.

Use DSH read, glob and grep directly. For long files, select lines with read offset and limit. Recheck changed files before relying on historical evidence. Inventory has a separate cache.

The consecutive failure limit is off by default. Identical failures for the same source within one model step count once toward consecutive failures. Usage statistics still include every tool call. An ordinary worker with evidence from a managed research task can use one remaining step after repeated failures for a BLOCKED or substantiated PARTIAL report. No further work or PASS is allowed. Parent summaries include completed checks.

### Full worker permissions

Set `workerPermissions` for new tasks. At launch, explicit parent read-only and workspace-write ceilings constrain the worker. Task restrictions and host approvals still apply. The plugin does not request system elevation automatically.

- `inherit` (default) allows ordinary single assignments to use DSH Bash directly. Read-only tasks and configurations disabling either file reads or writes exclude Bash.
- `strict` limits read-only research to scoped reads and inventory. Report missing required command evidence as blocked.
- `ask` requires user approval for isolated checks via `pstack_work(action="permission", capability="isolatedShell", question="reason")`. Tasks forbidding escalation cannot make this request. Approval applies to this assignment only and does not replace host approval.

Direct development and file research workflows request read tools on entry, as do L2 reviews of those task types. Registering write scopes requests write tools once the worker receives an immediate grant. Disabled groups stay disabled. Use `capabilities` to request missing or idle tools. Binary presence alone is provisional. A restricted host probe or an actual check confirms sandbox availability. Probe results are cached for up to 30 seconds per task and host policy.

### Session reuse and compaction

On hosts with native pruning and token metering, a worker keeps the same session and original audit events across assignments. Archive markers replace old assignments and complete exchanges in model history. System instructions, host policies and unpaired calls remain intact. A changed protocol version, policy or role refreshes the worker instructions. Older hosts retain the original history.

DSH manages long worker results. Explicit dispatch exposes create and control, while automatic summary exposes status and output.

Capability requests are excluded from progress and delivery. Read-only research prefers inventory and authorized reads. A coordinator suggestion alone cannot require a shell. Explicit execution requirements and mandatory suites still apply. Omit acceptanceLevel by default. The legacy value standard maps to L2. Check failures count consecutively by cause. On stage limits the coordinator can retrieve the stop reason and UNVERIFIED read excerpts via pstack_task_output.

Read-only research re-evaluates inferred shell dependencies and preserves explicit execution requirements. Pass only `{"suite":"inventory"}`. Within one plugin process, matching fingerprints and directory metadata allow reuse of counts with a fresh evidence ID. Acceptance always recounts.

### Skills on demand

Full coordinators retain the skill catalog. Workers and acceptance sessions filter automatic catalog messages at every step, independently of the optimization button. Existing history is preserved.

When a worker needs guidance, it calls `pstack_work(action="skills", capability="web scraping")`. The parent coordinator selects a category from the live workspace pool and returns instructions and resource locations only to that worker. An exact skill name such as `moli-webfetch` loads one skill. For ambiguous requests, `choose` lists matching categories to request individually. Missing capabilities return `unavailable`.

Categories cover web search and fetching, browsers, desktop, mobile, office, visualization, review, Git, automation, DSH, authoring, SDKs, settings and sharing. New skills are classified by name, description and usage hints. Unclassified skills remain addressable by name.

Routing runs without a parent model turn or user prompt. Identical instructions still in context are referenced by name. After changes or compaction, the next request retrieves the full instructions again. Skills grant no additional tools, write access or resource leases.

### Five roles

- `feature-refactoring`: development and refactoring.
- `bug-fix`: reproduce, locate and fix defects.
- `perf-issue`: measure before optimizing.
- `hillclimb`: improve a metric iteratively.
- `judgment-and-prose`: review, decisions and writing.

### Model pools and local CLIs

Use `provider/model` for native routes and advertised reasoning levels. Pool entries may use `provider/model@high`. `inherit` deliberately follows the session model. Strong, medium and weak pools select the first eligible entry in order. Empty pools inherit; nonempty blocked pools report a restriction.

Pool rows show only the model name when unique, or the full `provider/model` when that model name occurs under different providers in the catalogue or configuration. Overflowing labels scroll back and forth and pause on hover; effort and delete controls remain fixed. The tooltip retains the full route, and stored values are unchanged.

Roles can also use `cli:<id>` with a discovered executable or explicit path override. A CLI runs separately and is not a native subagent model route. Catalogue visibility proves neither working credentials nor successful execution.

### Entry and verification options

`Aliases` is a comma-separated list; `Auto-invoke` defaults off. The `gated` collaboration setting applies after declaration, `per-task` limits the instructed discipline to the declared task, and `always` allows earlier collaboration. **Only an actual committed entry instruction triggers automatic authorization**, even with `always` enabled. Explicit exit ends the discipline until re-entry.

`Decision log` defaults to the append-only `decisions.tsv`; strict verification requires command output with completion claims.

### On-demand history

The plugin reuses identical mode instructions and settings only while they remain in the current context. Authorization and route checks still run. Full coordinators see the available scheduling and pill tools. Independent review still writes complete evidence files.

DSH manages Standard root history. pstack no longer replaces older tool calls and results with indexes.

Existing indexes remain readable. Only the original Standard root session can use `pstack_recall` to search and page through indexed tool arguments and text results while the index remains visible.

## Unified delegation and research

Use `pstack_subagent` for read-only research and review. Its isolated preset refuses writes, escalation and further delegation. Use `pstack_implement` for coding under the inherited permissions. Both take `binding`, `description` and `prompt`, with optional `name`, `route` and `fallbackReason`. They check routes automatically and dispatch through DSH native approvals. Missing native support fails visibly.

## Multi-session task mode

With pstack off, the host handles ordinary conversations. With `/pstack` active, Standard uses the configured workflow. Enable **Multi-session task mode** in the conversation status menu for Full. Existing explicit limits of 1–8 sessions are preserved. New configurations use `taskConcurrency=0` for unlimited admission subject to host capacity. The per-stage `discussionAgents` setting is independent.

In Full mode the parent receives requests, schedules work, relays questions and returns results. Each dispatch creates a separate goal. The parent calls `pstack_task_create({})` for a new topic. For related work it supplies `followUpOf` with `last` or an earlier goal ID in the same parent. If the coordinator omits the link, the host recognizes explicit references to the last reply, except when the user announces a new topic. The host forwards the original text and prefers the completed topic’s idle worker session. An idle worker can also address a rejected report. The earlier failure stands and findings need fresh verification. If the worker is busy, unavailable or the work involved parallel assignments, a fresh worker can receive up to two related public exchanges. A returning worker retains its chat history. After tool-based work, the host can archive completed tool exchanges and supply up to two matching public exchanges in the same session. Grants and evidence stay scoped to each task. Host permissions and required checks still apply.

For a single ordinary assignment, a worker can use authorized tools directly. It can edit a file, run `npm test` in Bash and reply directly without `pstack_route`, `pstack_check` or `pstack_work`. The runtime automatically queues a single-file edit and releases its lock when the tool returns or throws. Workers can edit different files concurrently. Bash requires an exclusive workspace grant and fails immediately on conflict. Once acquired, that grant lasts until the task pauses or ends.

L0 means the worker answered (`answered`). The parent relays the public reply from the completed turn. Each tool call needs a matching result. The worker can explain failed tests. A reply produces no PASS or reusable verification evidence. Explicit formatting checks such as JSON syntax still apply to replies without tools.

For an explicitly requested structured workflow, the parent can use `pstack_task_create({managed:true})`. A requested level from L1 to L3, a risk-based acceptance floor or a `strict` or `ask` permission policy selects managed execution automatically. Managed workers can choose their workflow with `pstack_route`. Parallel assignments retain scope and dependency checks.

In the managed workflow, “I want to build an app” prompts the analyst to ask about purpose, platform and deliverable through `pstack_clarify`. If you need help choosing an idea, it offers four options with tradeoffs and a recommendation. The analyst normally collects essentials in one or two rounds and proposes defaults for details like layout and sorting. After two rounds with the basics settled, each further question must identify a single blocker and explain why it matters.

If you select a clickable prototype or implementation, the analyst must ask you to confirm scope and acceptance criteria before technical analysis. A plan alone cannot complete that request. You can keep discussing or switch to a plan only. The parent forwards the original request and explicit constraints, skips the full skill catalog and cannot approve work for you.

During discussion the analyst has no general engineering tools. Unless you prohibit project access, it can use the `context` action of `pstack_clarify` to list supported files at the project root and request one by name. It can read the first 4 KiB of `APP_MVP.md`, `PRD.md`, `PRODUCT.md`, `REQUIREMENTS.md`, `README.zh.md` or `README.md`, or recognized framework names from `package.json`. You decide whether to adopt an existing proposal.

When a Full task resumes after a restart, the run ledger uses the saved record for the same workspace, parent session and dispatch to combine worker usage and the final summary. This requires the original record to still be available.

The run ledger and CLI `list` exclude archived sessions. Archiving a parent removes its runs from the totals. Archiving one worker excludes that worker and its subagents from session totals and model rankings. Unarchiving restores records that are still within the retention limit.

### Task file snapshots and rollback

Before a Full task first edits a regular file in the shared workspace with `write`, `edit`, `write_file` or `edit_file`, pStack saves its local bytes and permissions, including uncommitted changes. Repeated edits share one starting point. Successful completion releases the snapshot immediately, even while the goal remains open. Pausing, switching to Lite or closing the window preserves snapshots for unfinished tasks.

Expand the task in the task center to cancel and keep changes (the default) or confirm cancellation with rollback. Rollback waits for active writes, checks the current file versions, restores original files and removes files created by this task. For a failed task, choose whether to roll back or keep files and discard the snapshot. If another writer holds the lock, a version changed or a receipt is missing, inspect the conflict before retrying. Discarding a snapshot is permanent.

Snapshots are local to `$DSH_HOME/pstack/snapshots` (default `~/.dsh/pstack/snapshots`). Only explicit paths handled by the listed tools are covered. Bash, patches, external commands and foreground Standard or Lite edits do not create task snapshots. Use an isolated worktree for workspace-wide isolation.

### On-demand analysis and handoff

| Route | Example | Workflow |
| --- | --- | --- |
| Direct reply | Translation or calculation | L0 delivery without engineering review |
| `explore` | Inspect files before deciding | Request temporary file reads, then select the workflow |
| `research`, `assessment` | Static review or project analysis | Read-only inventory and file evidence |
| `diagnosis`, `test`, `review` | Executable checks | Gather evidence within the permitted environment |
| `discussion`, `product`, `plan` | Scope discussion, ideation or planning | The analyst clarifies the request and delivers advice or, after your approval, continues with read-only technical analysis |
| `direct` | Button color change | Workers inspect and implement |
| `single` | Module refactor requiring exploration | Read-only analysis followed by one worker |
| `parallel` | Cross-module change | Read-only analysis followed by 1–8 tasks, with independent tasks eligible to run concurrently |

For a repository analysis request alone, the analyst inspects the project in read-only mode and reports its findings. Clear engineering requests can go straight to workers. After technical analysis, the host schedules workers according to dependencies. Workers register their write scopes and send decisions back to the parent using the `question` action of `pstack_work`. One worker builds a clickable prototype. Independent review checks the screens, interactive feedback, core flow and reproduction steps.

To change a goal, say “Add family sharing to G-1” or send the change to the analyst from the task center. Updating the goal stops unfinished tasks in its old revision and preserves existing edits. The new revision reuses the analyst session and previous answers when available. Implementation requires fresh confirmation. For a change to an individual assignment, use the task’s revision action. A retry or revision keeps the same worker session while the goal still owns it. If a later goal has taken over the session, revising the earlier task starts a separate worker.

For explicit parallel work, the parent calls `pstack_task_parallel` with a local `id` and a `prompt` for each job. Titles and criteria are optional. Use `readOnly` for inspection, `outputFile` for a required file change, or `holdFile` to save a change and pause with the grant. The host compares the file to its state at grant time. A requested `stopOnExit` ends the job in failure only when a check returns that exact nonzero process exit code.

Use `dependencies` for prerequisites that must succeed. Pending dependents follow a retried prerequisite. A competing writer targeting an earlier `holdFile` joins the file queue after the save. Use `afterCheckpoint` to specify the earlier holder explicitly. Queued jobs proceed when granted. Use `resume` for paused workers. The parent can set `finish` on the last control to end its turn and receive a host notification.

The parent and the reviewer receive a host timeline in milliseconds. Slot statistics show the active set after each transition and elapsed time from first entry to last exit. Productive overlap counts successful tool steps across distinct worker sessions. Multiple tools on the same session count once. Queue time and paused grants are excluded.

A worker can call `pstack_work` with action `checkpoint` and evidence. A normal end of turn frees its execution slot by default. Setting `hold: true` keeps granted files reserved. The task center shows these files and the event history. Release frees the files while keeping the worker paused. It must register again on resume. Direct resume continues the same task and session. Cancellation releases the files and preserves saved edits. Checkpoints remain unfinished until final delivery or cancellation.

A worker may split a goal into several tasks after parallel analysis. The saved receipt ends the turn so the parent can take the next request. Watch the task center for the outcome. A normal intake stop leaves existing goals running. Cancel an individual task or goal in the task center. **StopAll** appears to the right of Send while this parent has tasks to pause, including queued tasks and tasks awaiting approval. Paused goals have their own count and do not count as active. StopAll opens a DSH warning dialog. Cancel or close it to leave work running. The red confirmation button pauses the remaining active or waiting tasks in the confirmed scope. Resume tasks individually in the task center. When only paused work remains, StopAll stays visible and disabled with a resume hint. It disappears when all work has ended. A pause interrupts the current worker and resumes it from its saved plan. It cannot undo previous edits. Existing 32-attempt batches remain accessible through `pstack_task_batch`.

The parent can inspect `pstack_task_status` for blocking task IDs in `blockers` and for `paused: true` on manually paused tasks. To give an urgent edit priority on the same file, ask to pause the current task and resume it after the urgent change passes acceptance. The resumed worker should reread the file and preserve intervening edits.

Development and repair workers can request a Standard upgrade when needed. Only the user can approve Standard via DSH’s native approval card. DSH presents ordinary questions in its question interface with options to answer or delegate one question or future questions on the goal. The native card takes the place of the composer until answered. Other workers continue. If delivery fails or the card is dismissed without an answer, the task remains pending and the task center can reopen the request. Technical conflicts go to the parent. Use the task center for approval history, retries, amendments, progress and test evidence. All workers are barred from creating sessions. Standard must open a `pstack_collaboration` stage before delegating one level under its configured participant limit. Subagents cannot delegate.

### Parallel checkpoints and handoffs

- Use `holdSlot: true` for an explicit capacity checkpoint, including read-only work. Use `holdFile` separately to keep write access. If a queued job must also retain capacity when it starts, apply `hold-slot` before resuming its predecessor. Slot occupancy and productive overlap are measured separately.
- Resume a paused job by its original task ID. For ordered completion, resume the first job and pass its ID as `afterTaskId` on the second resume. Release both file grants before exchanging files. Use `reuseTaskId` for a completed worker with the same name in the preceding related batch. Use `freshWorker: true` on retry for an independent replacement.
- Declare merge inputs with `dependencies` and identify producer files with `outputFile`. The host checks versions using mode and content digests. Validate in memory before replacing a single file with one native write. Multiple files have no transaction guarantee. Reviewers receive scheduling events for up to three linked earlier batches and still verify current deliverables independently.
- To reuse a completed delivery without dispatching another worker, specify `followUpOf` and reference the original task with `reuseTaskId` and `reuseDelivery: true`. If a sibling created files after the original project check, the host checks the dependency links and native creation receipts. A first-round worker can register exact paths before creating files with native `write`. The host checks the grant baseline, requires atomic creation and verifies the saved bytes. If another writer creates the file first, the worker gets no creation receipt, even if the bytes match.
- When these changes can be attributed, the publisher can create its declared output and rerun `pstack_check({"suite":"node","checkScope":"project"})`. It must pass the full check after its last write before reporting PASS. The host records the new check in `delivery-renewed` and preserves the original evidence. Changes to the original deliverables, tests, declared inputs or Git index require a separate review or replacement.
- For a previous full Node run with an owned regression test and criterion-bound custom checks, an authorized publisher can refresh expired assertions without redispatching the author. Register only the new `outputFile`. Use the criteria in `priorChecks` to write fresh read-only assertions with `suite: "custom"` and the exact `criterionId`, such as `task-2/C1`. Verify expired assertions before writing. After the last write, run the assertions and full Node on the final tree. The publisher’s own `C1` cannot replace `task-2/C1`. The host links final check IDs in `delivery-renewed`. Never replay old commands. Mandatory custom suites and custom stage evidence still require separate review.
- For distinct custom assertions, use the criterion IDs from `pstack_work({"action":"details"})`. For example, call `pstack_check({"suite":"custom","criterionId":"C1","script":"test -s summary.md && echo verified"})`. The last attempt started for each ID counts. A passing C2 or unlabelled diagnostic leaves a failed C1 unresolved. Recheck every bound ID after registering a new scope.

### Exclusive resources

Workers design with read tools and call `pstack_work` with action `register` and their plan, relative write paths, read dependencies, interfaces and optional `resourcePools`. Re-register additions before writing. Conflicting declared paths wait for release. Mismatched signatures declared as `name(parameters)` go to the parent for coordination and require a new plan. Use `pstack_resource` to acquire all needed pools at once, use only granted IDs and release immediately after operations stop. Parents sharing one plugin instance and workspace directory coordinate by resource ID. Other processes, directories and undeclared resources require separate isolation. Direct shell and opaque patches are disabled for managed workers. Use native write/edit within approved scopes.

### Full acceptance levels

Shared-workspace development normally ends after the workers pass their own pStack checks and closeout, and Full validates their dependencies. No separate project review runs by default. The task center labels this scope as task-level verification.

Node runs owned tests and matching declared tests. A worker's `checkScope=project` alone cannot broaden the scope. Declare matching tests or use isolated `custom` assertions when needed. Explicit full-suite requests, renewal of existing project evidence, independent reviews, high-risk work and persistent-team publication retain their requirements.

Ask for “L2 standard acceptance” or “L3 strict acceptance” when submitting a task. The `acceptanceLevel` field of the worker tool `pstack_route` accepts `auto` (default), `L1`, `L2` or `L3`. The requested level sets a minimum. The task center shows the effective level.

- **L1** applies to a single managed research assignment explicitly marked read-only and handled by an ordinary worker with inventory checks, PASS and coverage for each criterion. The plugin walks the directory again and compares the path digest, counts and project fingerprint. The worker checks prose and line references without an independent reviewer. Missing lightweight proof escalates to L2. Existing delivery gates still reject stale or failed evidence.
- **L2** focuses the acceptance stage on key claims, changes and missing evidence. Inspect the delivery index, run targeted checks and retain mandatory suites and configured review.
  When no reviewer model or CLI is configured and the host supports ending a turn from a tool, submitting a passing L2 report also runs read-only closeout. A successful receipt ends the turn. If closeout fails, follow the receipt before claiming completion.
- **L3** rechecks every criterion and requires fresh independent verification by the configured reviewer model or CLI. Without a configured reviewer it cannot pass. Automatic selection uses task wording and declared write paths to detect high risk such as core refactoring or permission changes. Explicitly request L3 for sensitive work.

#### Delivery and evidence

pStack owns the overall delivery. Internal agents supply findings and evidence. There is no report revision quota. Legacy `stageLimits.revisions` values have no effect. Invalid submissions never count as passes. A worker can submit the complete result directly without managing a draft ID. Independent reviews remain bound to the current delivery version.

Criterion IDs are stable within a task revision. Submit `coverage` by criterion, for example `{"C1":["ev-12","ev-18"],"C2":["Inventory counts checked"]}`. Stages can include `evidenceIds` alongside the required check ID. Positional arrays remain supported. Repeated rows tagged with the same ID, such as `C1:`, are grouped locally.

For L1 read-only tasks, put the full answer in `evidence` and map `coverage` to each criterion. Omit `stages` for a single calculation. Each passing stage must cite a valid `checkId`. Parents can page through rejected drafts marked UNVERIFIED using `pstack_task_output`. Older tasks require the original tool call log.

A single task inherits goal criteria and keeps additional requirements. Use `pstack_work(action="evidence", query="reads")` for merged line ranges. The index records paths, lines and evidence IDs. In legacy sessions only retrieved consecutive pages bound to the original tool result count. Missing pages, redactions and partial lines do not establish coverage. Search covers matched lines only.

Missing L1 evidence and escalation reasons appear in the task center. L2 uses the delivery task ID with `action="details"` to locate changes and gaps. Replay key text through `action="evidence"`, `evidenceId` and `line`. Mandatory suites and independent review still apply. Line coverage does not validate interpretation.

Known tool group names supplied as skills use the normal capability authorization path. Inventory separates `namedTests` matching `*.test.*` from test sources identified by naming rules, test support code in `helpers` and data in `fixtures`.

A failed independent review reopens read-only acceptance and archives the old report and findings. Resubmit corrections and obtain a fresh review. Product defects still go to the delivery owner through ISSUES.

#### Stage budgets

Full records model requests and tool calls without enforcing call count limits. Legacy `stageLimits.modelCalls` and `stageLimits.toolCalls` values in settings and saved tasks have no effect. Task details still show per-stage usage, including uncached input, cache reads and writes, and output. External CLI calls and missing DSH events may be excluded. Stop requests, permissions, resource controls and cost budgets remain in force.

Settings → Full 阶段预算与止损 supports execution token budgets, L2/L3 acceptance rounds and consecutive failure limits. Each defaults to unlimited. Enter a positive integer to enable a limit or zero to disable it. Repeated reads can prompt a reminder. Parallel named suites with the same disallowed script argument count as one failure per step. Each tool call is still counted. If an ordinary worker’s development turn is cut short after initial reads or a write grant but before the first edit, that worker can resume once if no operation or approval is pending and the budget permits it.

Each acceptance reply counts once. Parallel tools, attempts without a reply and compaction replacements add no rounds. Rechecks after repair share the count for the goal revision. With an explicit round limit, reminders appear at eight remaining rounds and during the last four. The final round can pass. Unfinished work stops before another request.

Each `pstack_check` record retains all stdout and stderr returned by DSH. The combined log matches `outputHash`. DSH output limits and native history compaction still apply.

For a single worker, execution, acceptance, repair and rechecking share a session ID. Each stage has a new task ID and requires fresh evidence and grants. Parallel workers use separate sessions and a separate combined review. For L2 and L3, read-only Standard acceptance checks the original request, revisions and integrated result. It runs `pstack_check` and reports evidence for each criterion. Acceptance requires any `test:integration` and `test:e2e` scripts declared in the root package.json, closeout and configured review. Test suites include Node, npm test/check/integration/e2e, pytest, Cargo and Go. The runner uses host Bash with a read-only sandbox on macOS or Linux with bubblewrap. Tests can write to a temporary directory. They have no external network access. The default timeout per suite is 120 seconds. Missing sandbox support, missing evidence, required device checks that cannot run and stale results block delivery. Acceptance reserves the declared read and write paths against conflicting writes. Concurrent changes elsewhere can still invalidate the whole-workspace fingerprint. An interrupted rerun invalidates the prior pass for that suite. A reported integration defect with a responsible task schedules up to two repair rounds. Check the task center for the final verdict. Token counts depend on host usage records and can be incomplete.

## Collaboration and delivery

### Participants and user confirmation

Configure a participant ceiling of 1–5 per stage (default 3). Work/proposal stages default to that count; review stages default to one. Set `phase=work|review` and optional `participants` within the configured ceiling. Finish a candidate container before opening a one-judge review container; the judge cannot be a fourth candidate. Partition wider work into bounded stages, with a smaller final stage if needed. Pending startups, nested delegation and completed participants occupy the stage's seats. Finish checks its exact expected count. Human confirmation remains optional: completed proposals get preference buttons, failed delivery retains the wait, and choosing a proposal does not satisfy code verification.

### Reading the discussion

The main agent frames work in ordinary text and opens `pstack_collaboration` before spawning real participants. An independent “多 Agent 讨论” title in the transcript folds the horizontal participant columns and defaults open; it sits outside the tool-call group. Columns show public progress, model identities, tool activity and conclusions, with bounded progress/conclusion areas. The main agent explains selection in text and supplies the summary below, which stays visible when discussion is folded. Narrow panels scroll horizontally; older hosts fall back to the tool panel and unsupported hosts use attributed text. Hidden reasoning, tool arguments and raw results are excluded. Panels and audit state are memory-only and do not replay after plugin reload.

## Delivery and verification

The model sees the review verdict, findings, timings and a count of diagnostic events in `diagnostics.eventsInEvidence` when a receipt is available. Open the JSON file at `evidence` to inspect the retained event sequence in `diagnostics.recentEvents`. The native tool value also keeps those events.

Independent CLI review defaults to a 600-second deadline, configurable from 30 to 1800 seconds. Evidence retains sanitized progress metadata and failure categories rather than raw CLI output. Timeouts remain unverified and do not trigger automatic paid retries. Codex gets a disposable writable scratch for test fixtures while the actual source remains read-only; tests that need source mutations may still be blocked. Cursor runs in read-only `--mode ask` with `--sandbox enabled` and a scratch `TMPDIR`, reading the source through `--workspace`; it has no Codex-style structured-output flag, so its single JSON envelope is parsed and the verdict schema is validated strictly in-process.

Parallel coders should prefer native file write/edit tools. Closeout writingEvidence binds changed files to observed actors/models and before/after hashes. Distinct-file writes can overlap; same-file conflicts, failed writes or concurrent opaque Shell writes remain unattributed.

Pass a role key or `pool:strong` as the binding. Failed explicit selection must not silently become inherited execution. A deliberate alternative needs a public `fallbackReason`.

The delegation tool passes the authorized route and configured effort to DSH. Role configuration does not automatically launch workers: delegate an implementation brief permitting scoped writes and review its diff. A read-only review does not fulfill a coding role. `spawnVerified` records observed child output in this session during the current plugin lifetime, with its first observation time; closeout separately requires current-task source-write evidence for the coding route or an explicit fallback. Conflicting same-file or unobservable writes cannot establish reliable attribution. Report provider refusals as failed branches without automatic rephrasing or retry.

When enabled, `pstack_verify` uses the selected model or CLI for independent review. The read-only adapters support Codex and Cursor; other CLI adapters report unsupported. Cursor results are accepted only from a successful JSON envelope whose `.result` text validates against the strict review schema; `is_error`, non-success envelopes, invalid JSON, nonzero exit, timeout, cancellation or a changed source fingerprint all remain BLOCKED. `pstack_closeout` checks reviewer identity, report, decision row and current source fingerprint. Missing, failed or stale evidence is `NOT_VERIFIED`, and degradation remains visible. Unchanged read-only tasks need no paid code review.

## Maintenance and limitations

Run `npm run check` before shipping. See [development](DEVELOPMENT.md) for commands and [compatibility](COMPATIBILITY.md) for tested host contracts. Preserved upstream resources do not imply every upstream automation works on DSH; see the [primitive mapping](../assets/references/dsh-mapping.md).

Task scope is enforced at runtime: `per-task` records an automatic native exit after the root task ends and retains pending workers or user confirmation. Subsequent ordinary requests receive no task preflight; `gated` persists after entry, while `always` permits pre-entry collaboration but explicit exit wins. Automatic task exit does not compact history. Use the shared [routing policy](../assets/references/models.md): choose eligible pool alternatives with `binding` and `route`, and record `fallbackReason` after a failed invocation.

Individual CLI checks only run a local `--version` startup probe, not model connectivity, login or quota checks. Results are reused across settings-page mounts and configuration reloads within the host process; reopening settings never starts a CLI probe. Changed executable identity or symlink target requires another check. The Check button always probes again; restarting the host resets the cache.

The pstack execution mark separates the coordinator from active workers and shows local model-family wordmarks (not official brand artwork) beside observed model names, including parallel workers and discussion columns. Pending workers remain unidentified until native request/output evidence arrives; completed workers disappear. Independent verification shows a CLI mark without guessing its internal model. A coding binding does not switch the parent model: use `pstack_implement` with the coding binding. When it differs from the parent, direct parent native file writes are denied, except decision-log writes. Matching/inherited models and recorded explicit fallbacks remain allowed. Shell/opaque changes still rely on attribution and closeout auditing; the routing check is not a sandbox.

While the pstack avatar is animated, hovering its small icon continuously for five seconds opens a floating preview of the full original GIF of up to 200px, using a separate uncropped source rather than upscaling the circular thumbnail. Leaving the icon closes it immediately; each re-entry starts a new five-second wait. Idle avatars do not open it. Task completion, mode exit, session changes and scrolling clear the preview.

The composer pstack status stays on one line. The avatar and execution state remain fixed while coordinator and worker details fill the remaining width and scroll only when they overflow. Hovering the text pauses scrolling. Only the plugin element is sized; surrounding controls are measured without changing host layout styles.

### Todo plans and execution status

The “待办计划” panel reads the host's `todo_write` projection; it is not a child-agent queue. When the agent is idle, it shows that the turn ended and how many plan items remain unfinished. Turn end, `pstack_closeout`, and `/pstack-off` return stale `in_progress` items to `pending`, preserving their content and completed items. The current host has no paused/cancelled todo enum.

Before delivery, reconcile the complete list with `todo_write`: mark only proven work completed, explain unfinished work, and disclose cancellations before removing them. An unfinished plan makes `pstack_closeout` return `NOT_VERIFIED`; updating the list and retrying clears that derived warning. The panel uses the public slot API without modifying the installed host.


### Check limits and recovery

Set optional `pstack.checks.json` in the project root. With `{"defaultMs":180000,"suites":{"node":30000,"integration":300000}}` Node runs for up to 30 seconds and integration for up to five minutes. Other shell suites use three minutes. Omit the file to use 120 seconds. Use positive integer milliseconds up to 2147483647. Unknown keys, unsupported suites and linked files block execution. The original request may tighten the limit with `pstack_check timeoutMs=15000`. A smaller host ceiling wins. Each check records the effective `timeoutMs` and `outcome`. Timeouts, cancellation and incomplete checks cannot establish a pass.

Standard and Full share one section filter. Manual optimization can additionally omit `harness:source` and `app:web-surface`. Explicit dsh-purge opt-in and required tool context take precedence. Inspect `context.filtered` under `snapshot.decisions` in a local trace for per-section reasons. Native retry takes precedence. Verify uncertain changes before continuing and reread files after a resource wait. User cancellation and budget exhaustion prevent continuation.
