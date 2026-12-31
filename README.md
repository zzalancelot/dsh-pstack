# DSH pstack

<p align="center">
  <strong>English</strong> · <a href="README.zh.md">中文</a>
</p>

<p align="center">
  <a href="docs/README.md"><img src="https://img.shields.io/badge/Documentation-1677BA?logo=googledocs&amp;logoColor=white" alt="Documentation"></a>
  <a href="docs/GUIDE.md"><img src="https://img.shields.io/badge/User%20Guide-536DFE?logo=readthedocs&amp;logoColor=white" alt="User Guide"></a>
  <a href="https://github.com/zzalancelot/dsh-pstack/issues"><img src="https://img.shields.io/badge/Issues-23845B?logo=github&amp;logoColor=white" alt="Issues"></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/ds-harness-pstack"><img src="https://img.shields.io/npm/v/ds-harness-pstack?logo=npm&amp;logoColor=white&amp;color=CB3837" alt="Latest npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-1677BA" alt="MIT license"></a>
  <a href="https://github.com/zzalancelot/dsh-pstack/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/zzalancelot/dsh-pstack/ci.yml?branch=main&amp;label=CI&amp;logo=githubactions&amp;logoColor=white" alt="CI status"></a>
  <a href="https://www.npmjs.com/package/ds-harness-pstack"><img src="https://img.shields.io/npm/dm/ds-harness-pstack?color=20A77B&amp;label=Downloads/month" alt="Monthly npm downloads"></a>
</p>

DSH pstack brings [Lauren Tan’s pstack workflow](NOTICE) to DeepSeek Harness. Use `/pstack` to investigate a bug, compare proposals and review a fix in one conversation. For work across modules, dispatch tasks to separate sessions and keep taking requests in the parent conversation.

[Install](#install) · [Choose a mode](#choose-a-mode) · [Parallel development across sessions](#parallel-development-across-sessions) · [Concurrency and approvals](#concurrency-and-approvals) · [Run ledger](#run-ledger) · [Project actions](#project-actions)

## Install

In DeepSeek Harness, open **Plugins → Add plugin** and enter the npm package name and version.

```text
ds-harness-pstack@0.90.0
```

Enable the plugin and restart if prompted. Configure models under **Plugins → DSH pstack**. Independent review can use a configured model, Codex CLI or Cursor CLI. See the [installation guide](docs/GUIDE.md#install) for CLI installation and updates.

The npm package includes ready-to-load JavaScript. Features in this checkout may be ahead of the published package. To try the source version, see [Documentation and development](#documentation-and-development).

## Choose a mode

| Mode | How to enter | What happens |
| --- | --- | --- |
| **Standard** | Enter `/pstack` with multi-session mode off | Run the workflow in this conversation. Agents can investigate, implement or review a change in stages. |
| **Full** | In the parent, enter `/pstack`, then enable **Multi-session task mode** (多会话任务模式) in the status menu beside the composer | The parent dispatches work to separate sessions in the same workspace. Risk and evidence coverage determine the [acceptance level](docs/GUIDE.md#full-acceptance-levels). |
| **Lite** | Submit `/pstack` or a configured alias, then `/pstack-off` in the same session | Temporarily leave Standard or Full. Your current agent handles simple tasks directly in the same workspace without starting a multi-agent workflow. |

**Lite applies only to the foreground session you interact with.** When you leave Full, concurrent background tasks keep running and existing file locks remain in effect. Submit `/pstack` again to restore Standard or Full according to the session settings.

Sessions that never entered pStack or received only `/pstack-off` stay unlabeled. Automatic workflow injection and automatic exit after a task do not trigger Lite.

### Start a task

```text
/pstack Reproduce the export bug, delegate the fix to the coding role and run the regression tests.
```

Assign models and reasoning effort to five roles, choose from strong, medium and weak model pools, or use `inherit` to follow the session model. Preflight checks route availability. Role settings guide delegation but do not start agents on their own. Research agents work read-only.

## Parallel development across sessions

**Start your next request while the first one is still in progress.**

Enable [Full mode](docs/GUIDE.md#multi-session-task-mode) and ask the parent session to coordinate orders and inventory.

```text
Assign orders and inventory to separate sessions. Run each module’s unit tests.
Check that placing an order reduces stock exactly once and that a failed order
leaves it unchanged. Run the integration tests and report any gaps.
```

Once the parent confirms dispatch, ask it to improve the login page in the same conversation. You can track each request separately in the task center. In this example, the login page passes verification first.

```mermaid
sequenceDiagram
    actor U as User
    participant P as Parent
    participant S as Scheduler
    participant A as Orders
    participant B as Inventory
    participant C as Login
    participant V as Verifier

    U->>+P: ① Orders and inventory
    P->>S: Split and dispatch
    P-->>-U: Ready for more
    S->>+A: Build orders
    S->>+B: Build inventory

    U->>+P: ② Improve login
    P->>S: Dispatch login task
    P-->>-U: Ready for more
    S->>+C: Improve login
    Note over A,C: Three sessions work in parallel
    C-->>-S: Login passes verification
    S-->>U: ② Login finishes first

    A-->>-S: Order tests pass
    B-->>-S: Inventory tests pass
    S->>V: Test orders and inventory together
    V-->>S: Stock drops twice per order
    S->>B: Fix the double deduction
    B-->>S: Fix ready
    S->>V: Rerun integration tests
    V-->>S: Verification passes
    S-->>U: ① Orders and inventory complete
```

Workers plan their assignments and register file access and interfaces before editing. Conflicting file access queues automatically. The parent resolves incompatible interface contracts. Workers acquire [exclusive resources](docs/GUIDE.md#exclusive-resources) only when needed.

Once both modules pass their own tests, a separate Standard session checks the combined result against the original request and any revisions. If the root `package.json` defines `test:integration` or `test:e2e`, each declared suite must pass. Defects traced to a specific task get up to two automatic repair rounds. The task center shows “阻塞 · 待审批” while approval is pending and “执行失败” if acceptance still fails after the repair limit.

**Is work still running?** The parent can be idle while workers are active. Open **Task and approval center** (任务与审批中心) in the same status menu. Expand a task to see its mode, write scope, blockers and test results. The DSH subagent count alone cannot tell you how many independent sessions are running.

## Concurrency and approvals

Under **Plugins → DSH pstack → 多 Agent 协作**, the two limits apply at different levels.

| Setting | What it controls | Default |
| --- | --- | --- |
| Parallel work sessions (并行工作会话上限) | Active work sessions per Full parent. Set `taskConcurrency` to 1–8 or 0 for no plugin cap. | Unlimited, subject to host capacity and resource conflicts |
| Participants per stage (每阶段人数上限) | Participants in one Standard collaboration stage. Set `discussionAgents` to 1–5. | 3 for work, 1 for review |

Upgrades preserve saved limits. With **3 sessions** and **2 participants**, a fourth session queues when all three slots are busy. Each Standard session can use up to two participants per stage. Ordinary workers cannot delegate.

- **StopAll** sits beside Send. Confirm to pause the current tasks. When only paused work remains, the button stays disabled. Resume each task in the task center.
- **Full workers.** For a single ordinary assignment, a worker can use authorized tools and Bash directly and reply without a pStack report. [Managed workflows](docs/GUIDE.md#multi-session-task-mode) remain available when required.
- **Worker upgrades.** A development or repair worker can request Standard when needed. Only you can approve the upgrade on the native DSH card. A Standard worker can delegate one level. Workers cannot enter Full or create more sessions.
- **Questions and proposals.** Worker questions go to you by default. You can delegate one question or future questions for the same request to the parent. **选定方案后继续** separately pauses a discussion until you pick a proposal.
- **Workflow activation.** **启用方式** controls whether `/pstack` stays active after entry (default), applies to one task or starts automatically. Choose Standard or Full for new sessions under 新会话默认模式. Saved session modes take precedence.
- **Model authorization.** Automatic authorization is on by default. On supported hosts it enables child-model selection and adds validated native models to the DSH allowlist for all sessions. Turning it off leaves existing grants in place. [Authorization details](docs/GUIDE.md#entry-authorization)

### Worker permissions and optimization

- **[Full worker permissions](docs/GUIDE.md#full-worker-permissions)** inherit authorized capabilities by default. You can choose strict isolation or require approval per task for isolated commands. All three modes preserve host approvals, read-only restrictions and write scopes.
- **[Child session optimization](docs/GUIDE.md#child-session-optimization)** is optional. Standard subagents start with a tool-free model request. Full workers on managed engineering tasks can also start this way. Full removes unrelated instructions by default. Clicking **子对话优化** uses model tokens to run one agent from the saved strong pool and create an additional trimming policy for new workers.

## Run ledger

Open **运行账本** beside the mode name in the conversation header to see usage across all local workspaces. The ledger automatically tracks tasks started through `/pstack` or an alias and their descendants. Ordinary conversations are excluded.

- **By session (按会话)** rolls child usage into the parent session. Select a session to inspect individual runs.
- **By model (按模型)** ranks models by token usage and shows their shares and call counts. An incomplete total includes only observed usage.

**清除账本** in plugin settings clears ledger records across all local workspaces. Conversations, tasks and exported copies are preserved.

## Benchmark question bank

The third-round benchmark questions used for the R17–R19 results are not stored in this repository. They are packaged and attached to the GitHub Release as [`task-benchmark-v3.zip`](https://github.com/zzalancelot/dsh-pstack/releases/latest/download/task-benchmark-v3.zip): 110 tasks with an offline preview, per-task review copy, `cases.json`, the benchmark runner and a local shop fixture.

## Project actions

Use `/pill workspace Tests Run the project unit tests` to create a shortcut above the composer. Use `global` instead of `workspace` to share it across projects.

<details>
<summary>Configure commands, prompts and remote builds in JSON</summary>

Create `pstack.actions.json` in the workspace root or use the fallback `.pstack/actions.json`. Each file holds up to 8 actions. Omit `confirm` in a hand-written entry to require confirmation. Shortcuts created by `/pill` default to one click.

```json
{
  "actions": [
    {
      "id": "build",
      "label": "Build",
      "description": "Build the project",
      "command": "npm run build",
      "confirm": false
    },
    {
      "id": "push",
      "label": "Push",
      "command": "git push",
      "confirm": true
    },
    {
      "id": "package",
      "label": "Package",
      "prompt": "Use the project's package skill and report the result.",
      "confirm": false
    }
  ]
}
```

Each action needs an `id` and a `label`. Optional fields include `description`, `cwd`, `timeoutMs` (1000–600000) and `confirm`.

- `command` runs a shell command in the session’s working directory under its sandbox policy. Results appear in the output panel.
- `prompt` sends a message to the current session through the composer. Choose either `command` or `prompt`.
- `remote-package` builds, downloads and deploys on the host through the DSH remote plugin. Results appear in the output panel. Supply `bundleCommand`, `bundleName` (supports `{sha8}`), `buildMessage`, `deployCommand` (supports `{localPath}`) and a `remote` object with `backend`, `hostId`, `workspaceId` and `sessionId`. Optional `waitMs` accepts 10000–1200000 and defaults to 600000.

Refresh after editing. Invalid entries are skipped. The row stays hidden when no actions are available.

**Project skills.** The plugin discovers user-invocable skills in `.dsh/skills` first, then `.agents/skills`. It supports `<name>/SKILL.md` and `<name>.md`. Buttons use the frontmatter `name` and `description` and the first level-one heading. Clicking a button submits `/<name>` through the composer.

**Shortcut scope.** `/pill [scope] <label> <intended effect>` defaults to the workspace (`workspace` or `工作区`). It prefers a local command that uses no model tokens and falls back to a prompt when no safe command fits. It updates the existing file or creates the root file if neither path exists.

Choose `global` or `全局` to save to `$DSH_HOME/pstack/actions.json`, which defaults to `~/.dsh/pstack/actions.json`. Global shortcuts are shown before workspace actions. A local action or discovered skill takes precedence over a global shortcut with the same ID, label, command or prompt.

</details>

## Documentation and development

For local development, use Node.js 20 or later. Edit the TypeScript and TSX in `src/`, run the following commands from the repository root, then follow the [local installation guide](docs/GUIDE.md#updates-and-local-development). After further edits, rebuild, reinstall from the same path and restart DSH if prompted.

```sh
npm ci
npm run build
```

- [User guide](docs/GUIDE.md) covers settings, collaboration and delivery. Missing or stale required review evidence yields `NOT_VERIFIED`.
- [Compatibility](docs/COMPATIBILITY.md) covers DSH 0.3 and 0.4, with historical notes on 0.2.
- [Acceptance](docs/ACCEPTANCE.md) describes repeatable host and browser checks.
- The [architecture](docs/ARCHITECTURE.md) and [migration guide](docs/MIGRATION.md) describe the TypeScript sources and ready-to-load JavaScript package.
- Before committing, run `npm run ci:local` with the npm CLI and `package-lock.json`. It checks generated files, prompts, tests, benchmarks, packaging, upgrades and rollback in a temporary clone on your Node version. GitHub runs the matrix on Node 20, 22 and 24.
- After building, use `npm run check:prompts` to see baseline changes. Run `npm run update:prompts` only for intended changes and review the diff. See [Development](docs/DEVELOPMENT.md).

## License

[MIT](LICENSE). Upstream pstack is copyright Lauren Tan. See [NOTICE](NOTICE) for attribution.
