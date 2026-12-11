# User guide

[中文](GUIDE.zh.md) · [Documentation](README.md) · [Project](../README.md)

DSH pstack is a task workflow and multi-model collaboration plugin for DeepSeek Harness. It adapts Lauren Tan's pstack methods into on-demand skills that help agents break down tasks, coordinate implementation and review, and check results and verification evidence before delivery.

Read in order: [install](#install) → [enter and exit](#entry-consent-and-exit) → [settings](#settings) → [discussion](#collaboration-and-delivery) → [verification](#delivery-and-verification).

## Install

### Install from GitHub

Open **Plugins → Add plugin** in Harness and enter:

```text
github:zzalancelot/dsh-pstack#main
```

Confirm installation, enable the plugin and restart if prompted. Configure models and workflow options on the **Plugins → DSH pstack** detail page. Installation does not configure model credentials.

The address above is the default project repository. The npm package named `dsh-pstack` points to another repository; use this GitHub source. CI produces `.tgz` artifacts without publishing to npm.

### CLI installation

Use the official `dsh` launcher supplied by the intended Desktop installation:

```sh
dsh plugin --profile desktop add -w github:zzalancelot/dsh-pstack#main
```

For a standalone Web Host, use its own `dsh`, `DSH_HOME` and profile, replacing `desktop` with the actual name (usually `web`). A separate global CLI cannot manage Desktop's reserved `desktop` profile in place of its launcher.

### Local development and updates

Install a local checkout using the same launcher:

```sh
dsh plugin --profile desktop add -w /absolute/path/to/dsh-pstack
```

You can also pass a built `.tgz` file. See [development](DEVELOPMENT.md#npm-packaging-and-ci) for building and validating archives.

To update a GitHub installation, rerun the GitHub installation command. After local edits, reinstall the local path and restart if prompted; refreshing the page alone may not load new code. Adding a plugin row by hand does not install the package.

## Entry, consent and exit

### Enter the workflow

Type `/pstack <task>` or a configured alias. Entry is confirmed by a committed skill-instruction message. Previews, skill discovery and restored history do not authorize models.

### Entry authorization

**Committing the entry also consents to authorizing the configured native child routes.** If this top-level session has no policy, the plugin collects roles, preserved extra bindings and every pool entry, removes effort suffixes, deduplicates and verifies each route against the host catalogue. It writes one host model-selection policy containing the verified routes. No second command, new session or restart is required for that authorization.

The entry reply should state the actual outcome in one line, supplied by `entryAuthorization` in preflight. An existing policy is retained without another write or expansion; changing settings does not broaden an old policy. CLI routes and unavailable models are excluded. Empty results and write failures remain visible while mode entry succeeds. Without a policy, explicit child selection remains limited to the parent route. Child sessions cannot broaden their permissions.

Authorization does not prove execution or adapter support for explicit model selection. Preflight still checks those capabilities; runtime events identify actual participants.

### Exit the workflow

`/pstack-off` is a native command without arguments. It waits for idle, records exit and attempts one native compaction when history exceeds `exitCompactMinTokens` (8000 tokens by default). Short histories skip compaction. Missing host services or failures are reported while exit still succeeds. Follow-up work uses the same agent. Exiting does not revoke the recorded model policy.

## Settings

The page groups model roles, pools, collaboration and independent review. Local CLI paths are collapsed by default. Apply changes with “保存设置” (Save settings).

### Health checks

“健康度检查” probes the currently selected roles, extra bindings, pools and verification CLI without saving the form. It shows green “都可用” or a red list of unavailable routes/CLIs. Each unique model gets a small live test request; CLIs must successfully start with `--version`. Unselected CLIs and inherited session routes are skipped. Changing selections clears the old result. This checks neither per-session child authorization nor CLI login status.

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

## Collaboration and delivery

### Participants and user confirmation

Configure 1–5 concurrent discussion participants in the plugin card (default 3). The workflow requests distinct agents with independent proposals and checks the observed count at finish. Native subagent/subagent_fork admission reserves seats before startup, so a three-seat round refuses a fourth task even while the first three are still starting. Nested tool delegation shares the same budget; completed participants retain their seats for the round. Failed unpublished startups release reservations, and a separate round must be explicitly opened after the current round ends. “选定方案后继续” defaults off. When enabled, finish waits for a user preference and blocks further parent tool execution. Completed proposals get an “我更倾向这个方案” button at the bottom of each column. A choice queues one follow-up to the original agent; duplicate choices are rejected. Failed proposals are not eligible, and failed delivery keeps the round pending. Hosts without agent input support disable the buttons and report the limitation. Choosing a proposal does not satisfy code verification.

### Reading the discussion

The main agent frames work in ordinary text and opens `pstack_collaboration` before spawning real participants. An independent “多 Agent 讨论” title in the transcript folds the horizontal participant columns and defaults open; it sits outside the tool-call group. Columns show public progress, model identities, tool activity and conclusions, with bounded progress/conclusion areas. The main agent explains selection in text and supplies the summary below, which stays visible when discussion is folded. Narrow panels scroll horizontally; older hosts fall back to the tool panel and unsupported hosts use attributed text. Hidden reasoning, tool arguments and raw results are excluded. Panels and audit state are memory-only and do not replay after plugin reload.

## Delivery and verification

Call `pstack_preflight` with a role key or `pool:strong` before delegation. Failed explicit selection must not silently become inherited execution. A deliberate alternative needs a public `fallbackReason`.

Pass the returned `invocation` verbatim to native `subagent`: explicit selection requires `provider` and `model` together, plus `reasoning_effort` when specified. Incomplete selections are usage errors, not authorization failures. Role configuration does not automatically launch workers: delegate an implementation brief permitting scoped writes and review its diff. A read-only review does not fulfill a coding role. `spawnVerified` records observed child output in this session during the current plugin lifetime, with its first observation time; closeout separately requires current-task source-write evidence for the coding route or an explicit fallback. Concurrent or unobservable writes cannot establish reliable attribution. Report provider refusals as failed branches without automatic rephrasing or retry.

With a verification CLI configured, `pstack_verify` runs independent review. The current read-only adapter supports Codex; other CLI adapters report unsupported. `pstack_closeout` checks reviewer identity, report, decision row and current source fingerprint. Missing, failed or stale evidence is `NOT_VERIFIED`, and degradation remains visible. Unchanged read-only tasks need no paid code review.

## Maintenance and limitations

Run `npm run check` before shipping. See [development](DEVELOPMENT.md) for commands and [compatibility](COMPATIBILITY.md) for tested host contracts. Preserved upstream resources do not imply every upstream automation works on DSH; see the [primitive mapping](../assets/references/dsh-mapping.md).
