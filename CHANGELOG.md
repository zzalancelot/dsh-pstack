## v0.83.2

**One pStack package for DeepSeek Harness 0.3 and the 0.4 development build.**

**同一个 pStack 安装包，兼容 DeepSeek Harness 0.3 系列和 0.4 开发版。**

### Workspace sessions / 工作区会话

On DSH 0.3, pStack uses the workspace path to attach a Worker to its parent’s project. On DSH 0.4, it uses the default environment’s main directory. If pStack cannot confirm the directory, it leaves the Worker unattached to avoid linking it to the wrong project.

在 DSH 0.3 上，pStack 根据工作区路径将 Worker 会话归入父会话所在的项目。在 DSH 0.4 上，pStack 改用默认环境的主目录。无法确认目录时，Worker 会话不会自动挂入项目，避免归错工作区。

### Worker connection failures / Worker 连接故障处理

pStack now handles both the 0.3 `agent/request-error` event and the 0.4 `agent/request-finish` event. Both versions use the same permission checks before switching to a backup model. User cancellations and permission denials do not trigger a switch.

pStack 同时适配 0.3 的 `agent/request-error` 和 0.4 的 `agent/request-finish` 事件。连接中断时，两个版本都会在切换备用模型前检查授权。用户主动取消或权限被拒绝时，不会触发切换。

### Compatibility checks / 兼容性验证

Native integration tests ran against DSH `0.3.0-rc.1` and `0.4.0-alpha.1`. For `0.3.0-alpha.1` and `0.3.0-rc.2` through `rc.5`, verification covered the host’s plugin version check only.

已使用 DSH `0.3.0-rc.1` 和 `0.4.0-alpha.1` 的原生模块完成集成测试。`0.3.0-alpha.1` 和 `0.3.0-rc.2` 至 `rc.5` 通过了宿主的插件版本检查，未逐版运行集成测试。

Install / 安装：`npm install ds-harness-pstack@0.83.2`

[Full changelog](https://github.com/zzalancelot/dsh-pstack/compare/v0.83.1...v0.83.2)

## v0.83.1

**Workers can run in parallel, hand off files, and pick up interrupted work.**

**多个 Worker 并行开工，同一文件排队交接，中断后可以接着做。**

> Re-issued as v0.83.1 with identical code. GitHub's immutable-release policy permanently retires a tag once its release is deleted, so v0.83.0 could not be restored under the same tag.
>
> 以 v0.83.1 重新发布，代码与 v0.83.0 完全相同。GitHub 的不可变 Release 策略会在 Release 被删除后永久停用该标签，因此 v0.83.0 无法用原标签恢复。

**第三轮测试题已打包附在本版本的 GitHub Release 附件中：`task-benchmark-v3.zip`。**

**The third-round benchmark question bank is packaged and attached to this version's GitHub Release as `task-benchmark-v3.zip`.**

### Parallel dispatch and file handoffs / 并行派单与文件交接

In Full mode, ask pStack to fix a bug, update the docs, and audit the changes in parallel. The parent can dispatch a batch with explicit dependencies. A worker can save a checkpoint and free its execution slot while keeping write access to a file. When it releases the file, the next writer in line can take over. Explicitly paused tasks still need a resume command.

在 Full 模式下，你可以让 pStack 同时修复缺陷、更新文档、核查改动。父会话可以批量派单，指定哪些任务需要等待前置任务成功。Worker 保存检查点后可以让出执行槽，同时保留文件写权。写权释放后，排队的下一个 Worker 自动接手。主动暂停的任务仍需明确恢复。

### Team messages and recovery / 团队消息与中断恢复

Workers can exchange findings and check IDs on a shared board. Messages stay tied to the current revision. If a failed task is retried, pending dependents follow the new attempt. Interrupted workers can resume in the same session, and the parent can retry a truncated dispatch when no output or tool call has been made.

Worker 可以在协作看板上交换结论和检查编号，消息按任务版本隔离。失败任务重派后，尚未启动的下游任务会跟随新的尝试。符合恢复条件的 Worker 可以回到原会话继续工作。父会话在调度时遇到输出截断，如果尚未输出内容或调用工具，也可以重试一次。

### Execution evidence and independent review / 执行记录与独立验收

Task Center shows who holds a file and why a task is waiting. The host records overlapping tool activity separately from time spent in execution slots. Reviewers can trace file changes and compare fingerprints across workers. For isolated Git worktrees, integration checks the approved diff and the repository baseline, then runs the specified verification command.

在任务中心可以查看谁持有文件、哪些任务正在等待，以及等待原因。宿主分别记录执行槽占用时间和不同 Worker 实际操作重叠的时间。验收者可以追踪文件改动、跨会话核对文件指纹。集成独立 Git 工作树的改动时，pStack 会核对已批准的差异和仓库基线，再运行指定的验证命令。

### Benchmark / 实测

**第三轮测试题已打包附在 Release 附件 `task-benchmark-v3.zip` 中**：110 道题，含离线预览、逐题评审稿、`cases.json`、基准运行器与本地 shop 样例。题库不放入源码仓库，请从 Release 附件下载。

The third-round benchmark questions are attached to the release as **`task-benchmark-v3.zip`**: 110 tasks with an offline preview, per-task review copy, `cases.json`, the benchmark runner and a local shop fixture. The question bank is not kept in the source tree; download it from the release assets.

**Model access / 模型调用方式**

Both DeepSeek runs used DeepSeek V4.1 Flash 1017 through a third-party API relay (`deeptime/deepseek-v4.1-flash-1017`). “Native” refers to the default Agent-SubAgent mode in DeepSeek Harness.

两组 DeepSeek 测试均通过**第三方 API 中转站**调用 DeepSeek V4.1 Flash 1017（`deeptime/deepseek-v4.1-flash-1017`）。表中的“DeepSeek 原生”指 DeepSeek Harness 自带的 Agent-SubAgent 模式。

With the same DeepSeek V4.1 Flash 1017 model, pStack Full R19 passed **23 of 30 engineering tasks**, up from 13 with native Agent-SubAgent. On feature changes and bug fixes, DeepSeek went from **12/20 to 19/20**, one task behind GPT-6.3 Astra Ultra in native Codex. The largest remaining engineering gap was multi-module development, where R19 passed 4/10 and Codex passed 10/10.

同样使用 DeepSeek V4.1 Flash 1017，接入 pStack Full R19 后，工程题从 **13/30 提高到 23/30**。其中，增量开发和缺陷修复从 **12/20 提高到 19/20**，比原生 Codex 上的 GPT-6.3 Astra Ultra 少通过 1 题。工程题剩余的 7 题差距中，有 6 题来自多模块开发。

**V3 results / 第三批实测成绩**

Each task must pass every turn. The main set includes 70 general tasks and 30 engineering tasks. The 10 parallel tasks are scored separately. The last column compares the two DeepSeek runs.

每题所有轮次都通过才计分。主榜含 70 道普通题和 30 道工程题，另有 10 道并发专项。末列只比较两组 DeepSeek 的通过题数。

| 测试范围 | DeepSeek 原生 | DeepSeek + pStack R19 | GPT-6.3 Astra Ultra | DeepSeek 通过题数变化 |
| --- | ---: | ---: | ---: | ---: |
| **主榜 / Main** | **66/100** | **74/100** | **96/100** | **+8** |
| 普通任务 / General | 53/70 | 51/70 | 66/70 | −2 |
| **工程任务 / Engineering** | **13/30** | **23/30** | **30/30** | **+10** |
| ↳ 增量开发 / Feature changes | 6/10 | 9/10 | 10/10 | +3 |
| ↳ 缺陷修复 / Bug fixes | 6/10 | 10/10 | 10/10 | +4 |
| ↳ 多模块开发 / Multi-module | 1/10 | 4/10 | 10/10 | +3 |
| **并发专项 / Parallel tasks** | **3/10** | **6/10** | **9/10** | **+3** |

GPT is a separate reference run. Hosts, output limits and concurrency evidence differed. Codex used subprocesses for eight parallel tasks and agent sessions for two. We kept the original answer key for all runs. Correcting a billing error in math-08 would raise GPT to 97/100 and leave both DeepSeek scores unchanged.

GPT 作为独立参照。不同宿主的输出上限和并发取证方式有差异，Codex 有 8 题通过子进程验证并发，另 2 题通过子代理会话验证。表中统一沿用原答案。若修正 math-08 的计费答案，GPT 主榜为 97/100，表中两组 DeepSeek 分数不变。

**Parallel tasks / 并发专项**

Across three runs of the same build, all 10 tasks showed overlapping worker activity in the first turn. End-to-end results varied from 6 to 8 passes. The task review allows requested pauses and intentional failures. Requiring every additional acceptance check to pass gives the stricter score below.

同一版本连续跑了三次并发专项，每次 10 道题都在首轮观测到真实并发，最终完整交付 6～8 题。按题意复核时，允许任务按要求暂停或故意触发失败。严格验收还要求所有附加验收任务通过。

| 批次 | 首轮有效并发 | 按题意整题通过 | 严格验收通过 |
| --- | ---: | ---: | ---: |
| R17 | 10/10 | 8/10 | 5/10 |
| R18 | 10/10 | 7/10 | 3/10 |
| R19 | 10/10 | 6/10 | 5/10 |

The original workflow scorer counted only 1/10 in R19 because it also treated requested stops as failures. Test copies relaxed some project limits. Batch concurrency differed, and token totals include cached reads and retries.

原工作流评分器也会把题目要求的部分停顿和失败判为未通过，R19 按此口径为 1/10。测试副本放宽了部分项目限制，各批次并行度不同，Token 包含缓存读取和重试，不能直接换算为费用。

**Usage and timing / 用量与耗时**

Across 110 tasks, R19 recorded 7.6% fewer tokens than native DeepSeek and took 48.1% longer per task. The savings came from parallel tasks. On the main 100 alone, R19 used 48.5% more tokens. Token counts across providers do not translate directly into costs.

全部 110 题中，R19 比 DeepSeek 原生少用 7.6% 的 Token，平均每题耗时增加 48.1%。用量下降来自并发专项，单看主榜 100 题，R19 的 Token 增加了 48.5%。不同模型的分词和缓存计价方式不同，不能直接用 Token 总量比较费用。

**Token 消耗趋势（110 题）**

| 版本 | 主榜 Token | 并发 Token | 总 Token | 趋势 |
| --- | ---: | ---: | ---: | :--- |
| DeepSeek 原生 | 45.62M | 56.83M | 102,441,184 | `█████████████████` |
| DeepSeek + pStack R19 | 67.73M | 26.91M | 94,637,899 | `███████████████` |
| GPT-6.3 Astra Ultra | 66.43M | 56.34M | 122,772,962 | `████████████████████` |

**平均执行耗时（110 题）**

| 版本 | 平均每题耗时 | 趋势 |
| --- | ---: | :--- |
| DeepSeek 原生 | 244.1 s | `████████████` |
| DeepSeek + pStack R19 | 361.6 s | `██████████████████` |
| GPT-6.3 Astra Ultra | 393.0 s | `████████████████████` |

Install / 安装：`npm install ds-harness-pstack@0.83.1`

[Full changelog](https://github.com/zzalancelot/dsh-pstack/compare/v0.82.0...v0.83.1)

## v0.82.0

**Fewer tokens, more reuse, and a parent that stays in control.**

**更省 Token，更会复用，父会话专注派单与控制。**

### Worker sessions take follow-ups / 子会话直接承接追问

Requests can now be routed into a worker session, so follow-up questions and bounded corrections for read-only reports land in the worker that already holds the context. The parent stays on dispatch and control, and worker pause and blocker states are visible while the work runs. Idle workers are reused for related requests, and the coordinator can reference a prior goal; session ownership and availability are checked before handoff, while grants and evidence stay scoped to each task.

现在可以把请求路由进 worker 会话：追问和对只读报告的有界修正直接交给已掌握上下文的 worker。父会话专注派单与控制，任务运行中可以查看暂停与阻塞状态。空闲 worker 会按关联复用，协调者也可以引用之前的目标；交接前会检查会话归属与可用性，授权和证据仍按任务隔离。

### Settings and model routing / 设置与模型路由

Settings can manage model pools, channel availability and CLI model selection: native models are classified against the account's Flash models, provider and CLI switches are enforced, and each pool can pick its own Codex or Cursor model. Requested and CLI-reported review models are recorded separately, and review reuse is tied to the selected model.

设置页现在可以管理模型池、渠道可用性与命令行模型选择：原生模型按账号的 Flash 模型归类，渠道与 CLI 开关得到强制执行，每个模型池可以单独选择 Codex 或 Cursor 模型。请求的评审模型和 CLI 实际报告的模型分开记录，评审复用也绑定到所选模型。

### Verification and sandboxed checks / 验收与沙箱检查

macOS Seatbelt restrictions are composed with the host policy so local checks run under both. File discovery is kept separate from test evidence, and workers get guidance for recoverable report and capability errors. Acceptance closeout is bound to the verified report version, direct answers are preserved, and the L2 verification path and worker context got leaner.

macOS 的 Seatbelt 限制现在会与宿主策略叠加，本地检查同时受两者约束。文件发现与测试证据分开，worker 遇到可恢复的报告或能力错误时会得到纠正指引。验收收尾绑定到已被核验的报告版本，直接回答会被保留；L2 验收路径和 worker 上下文也更精简。

### Benchmark / 实测

On the 100-task benchmark (three rounds each, 110 independent parent sessions per run), R12 answered 92% of tasks correctly in all three rounds versus 89% for native Agent-SubAgent, used 14.5% fewer tokens (16,536,735 vs 19,342,255) and averaged 108.9 s per task versus 65.8 s. Native was allowed to delegate but created no sub-sessions in its archived run; the two runs used different concurrency, and cost depends on how cached and uncached tokens are priced.

在 100 题三轮实测（每批 110 个独立父会话）中，R12 的三轮全对率为 92%，原生 Agent-SubAgent 为 89%；总 Token 为 16,536,735，比原生的 19,342,255 低 14.5%；平均每题耗时 108.9 s，原生为 65.8 s。原生允许委派但该批归档记录中实际未创建子会话，两组并发条件不同，实际费用取决于缓存与非缓存 Token 的计价方式。

测试结果

| 版本 | 三轮全对率 | 总 Token | 平均耗时 |
| --- | ---: | ---: | ---: |
| Agent-SubAgent | 89% | 19,342,255 | 65.8 s |
| R12 | 92% | 16,536,735 | 108.9 s |

**Token 消耗趋势**

| 版本 | 总 Token | 趋势 |
| --- | ---: | :--- |
| 原生 | 19.34M | `███████████████████` |
| R12 | 16.54M | `████████████████` |

**平均执行耗时**

| 版本 | 平均耗时 | 趋势 |
| --- | ---: | :--- |
| 原生 | 65.8s | `█████████████` |
| R12 | 108.9s | `██████████████████████` |

Install / 安装：`npm install ds-harness-pstack@0.82.0`

[Full changelog](https://github.com/zzalancelot/dsh-pstack/compare/v0.81.0...v0.82.0)

## v0.81.0

**Workers stay where they belong, and the parent stays a coordinator.**

**子会话归位，父会话只做协调。**

### Nested sessions / 分层会话

Worker sessions now nest under their parent row in the sidebar and collapse with it, so a long run reads as one thread instead of a flat list. New workers stay in the parent workspace instead of inheriting the last active directory, and spacing is tighter for dense runs.

子会话现在嵌在父会话下面，随父行一起折叠，长任务读起来是一条线而不是一串散点。新派出的 worker 会留在父会话所在工作区，不再继承上一次的目录；密集并行时的间距也收紧了。

### Parent as coordinator / 父会话只做协调

The parent keeps clarification, dispatch and task management, and loses the ad-hoc work tools it used to carry. Complex goals are handed from the read-only analyst to dependency-aware workers, clarification and scope changes go back to the same persistent goal analyst, and DSH answers with stripped recommendation labels are still accepted. Product selection stays in the parent before any clickable prototype is dispatched.

父会话保留澄清、派单与任务管理，不再携带那些零散的执行工具。复杂目标由只读分析会话交接给带依赖关系的 worker；澄清与范围变更回到同一个常驻目标分析师；DSH 剥掉推荐标签的回答也能正常识别。产品选型仍由父会话确认，之后才派发可点击原型。

### Context cost / 上下文成本

Idle worker tool groups are reclaimed and recoverable results are compacted, so a stalled capability stops charging every following request. In settings, the per-category loading and idle controls now sit behind a collapsed disclosure that opens only when idle recycling is on, and the whole section disables itself when recycling is switched off. Dispatch tracking follows delivery instead of repeating evidence reads, and internal pstack result prompts no longer appear in live or replayed conversations.

空闲的 worker 工具组会被回收，可恢复的结果会被压缩，卡住的能力不再给之后每一次请求计费。设置页里按类别的加载策略与空闲轮数收进折叠区，只在开启空闲回收后展开，关闭回收时整段控件一并失效。派单追踪只跟到实际送达，不再重复读取证据；内部 pstack 结果提示不再出现在实时对话和回放里。

### Reliability / 可靠性

Worker sessions are archived together with their coordinator, archived sessions no longer count toward history or usage totals, run usage is restored across restarts, and accepted work requires an explicit delivery intent. Tests and scripts are now TypeScript with the generated JavaScript marked, so the build output stays reviewable.

worker 会话会随协调者一起归档，归档会话不再计入历史与用量统计，重启后运行用量可以恢复，通过的交付必须具备明确的送达意图。测试与脚本改用 TypeScript，生成的 JavaScript 标注来源，构建产物依然可审阅。

Install / 安装：`npm install ds-harness-pstack@0.81.0`

[Full changelog](https://github.com/zzalancelot/dsh-pstack/compare/v0.80.0...v0.81.0)

## v0.80.0

**Less context noise, tighter permissions, stronger verification.**

**更少的上下文噪音，更可控的权限，更扎实的验收。**

### Smarter worker context / 更聪明的子会话上下文

Worker prompts now keep only what the task needs. Generic identities, desktop instructions and guidance for unavailable tools are trimmed by default; `dsh-purge` prompt sections stay hidden unless a request explicitly opts in with “Enable dsh-purge”. Workers start with a tool-free first request, declare their needed capability groups in JSON, and receive only protocol tools plus authorized groups on the next request. More capabilities can be requested later through `pstack_work(action="capabilities")`; file reads, file changes, browser, mobile and remote inspection each have on-demand, automatic-after-authorization and hidden modes. A settings panel lets you scan local tools, MCP entries, skills and prompt sections without calling a model; optional strong-pool optimization only classifies unmatched tools and never grants permissions.

子会话提示词现在只保留任务真正需要的内容：默认移除通用身份、桌面操作和不可用工具的说明，`dsh-purge` 提示段只有在请求中明确说“启用 dsh-purge”时才会加载。子会话首轮不携带工具，先用 JSON 声明所需能力组，下一轮只获得协议工具和已授权的能力组；之后可以随时通过 `pstack_work(action="capabilities")` 追加申请。文件读取、文件修改、浏览器、移动端和远程只读分别支持按需申请、授权后自动加载或隐藏。设置页的「子会话能力管理」可以在不调用模型的情况下扫描本机工具、MCP、技能与提示段；可选的强池优化只会给未知工具分类，不会赋予任何权限。

Skills use the same on-demand model: a worker can ask its parent coordinator via `pstack_work(action="skills")` and receives only matching skill instructions. Instructions already in context are referenced by name and reloaded after compaction or skill changes. Unlike before, the full skill catalog is no longer injected into every worker prompt.

技能同样按需加载：子会话可以通过 `pstack_work(action="skills")` 向父协调者请求，只返回匹配的技能说明；已在上下文中的说明会按名称复用，在压缩或技能变更后重新完整加载。完整技能目录不再注入每个子会话的提示词。

Compared with native Agent-SubAgent and the first pstack release, the latest pstack consumes fewer tokens and finishes faster:

与原生 Agent-SubAgent 和第一版 pstack 相比，最新 pstack 的 Token 消耗和执行耗时都更低：

```text
Token consumption trend / Token 消耗趋势
Native Agent-SubAgent / 原生 Agent-SubAgent
██████████████████████████████  1,418,258
First pstack release / 第一版 pstack
███████████████████               893,409
Latest pstack / 最新 pstack
██████████                        492,133

Execution time comparison / 执行效率对比
Native Agent-SubAgent / 原生 Agent-SubAgent
███████████████████          133.7 s
First pstack release / 第一版 pstack
██████████████████           124.3 s
Latest pstack / 最新 pstack
██████████████               103.4 s
```

### Worker permissions and default mode / 子会话权限与默认模式

Full tasks now support three worker permission modes: `inherit` (default, uses available permissions within the parent and host limits), `strict` (read-only research is limited to scoped reads and inventory) and `ask` (isolated shell checks require explicit user approval per task). No mode enables raw Bash or bypasses host approvals, and write scopes and exclusive resource leases still apply. You can also choose Standard or Full as the default mode for new sessions.

Full 任务支持三种子会话权限模式：`inherit`（默认，在父会话与宿主限制内使用已授权能力）、`strict`（只读研究仅限授权的读取和清单查询）以及 `ask`（隔离 shell 检查需要用户逐次批准）。任何模式都不会开放原始 Bash 或绕过宿主审批，写入范围与独占资源租约仍然生效。新会话还可以设置默认进入 Standard 或 Full。

### Acceptance levels and evidence / 分级验收与证据

Acceptance now scales to risk and evidence coverage. L1 handles explicitly read-only Lite research with inventory checks; L2 is the standard independent review; L3 requires fresh independent verification for every criterion and cannot pass without a configured reviewer. `acceptanceLevel: auto` is the default and escalates when proof is missing. Stage budgets limit acceptance rounds, model calls, tool calls, consecutive failures and report revisions. Reports are checked against actual retrieved file ranges and evidence IDs, with gap filling and remapping for incomplete reports. If independent review fails, acceptance reopens in read-only mode with the old report archived, so corrections are preserved and rechecked rather than silently lost.

验收现在会按风险和证据完整度分级。L1 面向显式只读的 Lite 研究任务，配合文件清单核验；L2 是标准独立验收；L3 要求每个验收项都经过配置好的评审模型或 CLI 做最新独立复核，没有配置评审就无法通过。默认 `acceptanceLevel: auto`，证据不足时会自动升级。阶段预算限制验收轮次、模型调用、工具调用、连续失败次数和报告修订次数。验收报告会对照实际读取过的文件行范围和证据 ID 检查，不完整的报告可以补齐缺口或重新映射。独立评审未通过时，验收会恢复只读状态并归档旧报告，修正不会被悄悄丢掉，而是重新复核。

### Session reuse and long results / 会话复用与长结果

For a single worker, execution, acceptance, repair and rechecking can share one session while each stage keeps its own task ID, fresh evidence and fresh grants; parallel workers still use separate sessions and a combined review. Old assignments are archived rather than deleted, and long read/glob/grep results are paged through `pstack_work` instead of flooding the context. Research workers also gain a fingerprinted `inventory` check covering files, tests, helpers, fixtures and extensions without scanning the whole tree.

单条工作线的执行、验收、修复和复验现在可以复用同一个会话，但每个阶段仍有独立任务 ID，并要求重新取证与授权；并行 worker 仍使用独立会话和合并验收。旧任务分配会被归档而不是删除，冗长的 read/glob/grep 结果会通过 `pstack_work` 分页读取，避免一次灌满上下文。研究型 worker 还获得了带指纹的 `inventory` 清单查询，可统计文件、测试、测试辅助、fixture 和扩展名，不必扫描整棵目录树。

### Task center and reliability / 任务中心与可靠性

Task center now separates blocked, failed and reported-issues states, and shows each task's effective acceptance level, capabilities, detected entry points, check outcomes, elapsed time, retries and blockers. StopAll stays visible while paused work remains. Settings preserve legacy aliases and model pools during partial saves, and independent review can use a configured DSH model, Codex CLI or Cursor CLI. Resource leases now coordinate across parent sessions, persisted records reject malformed task, collaboration and history entries, and the run ledger aggregates global runs by parent session and model with child deduplication.

任务中心现在区分阻塞、执行失败和发现问题三种状态，并展示任务的实际验收等级、能力、检测到的入口点、检查结果、耗时、重试和阻塞原因。只要还有暂停中的任务，StopAll 就会保持可见。设置页在部分保存时会保留旧别名与模型池；独立评审可以使用已配置的 DSH 模型、Codex CLI 或 Cursor CLI。资源租约支持跨父会话协调，持久化记录会拒绝损坏的任务、协作与历史条目，运行账本则按父会话和模型汇总全局运行，并对子会话去重。

Install / 安装：`npm install ds-harness-pstack@0.80.0`

## v0.70.3

- fix: wake peer coordinators when a worker releases its grant (1a74c6c)
- chore: update 2026-12-18 (c4f7cc6)
- feat: add anti-starvation writer barrier to Full scheduler (86497b2)
- chore: update 2026-12-18 (5739851)
- test: isolate Git config and review cache key dir in tests (461c1c3)
- chore: update 2026-12-18 (d5645da)
- chore: update 2026-12-18 (59efe4e)
- chore: update 2026-12-17 (04acfe3)

Install / 安装  `ds-harness-pstack@0.70.3`

[Full changelog](https://github.com/zzalancelot/dsh-pstack/compare/v0.70.2...v0.70.3)

## v0.70.2

**Keep submitting requests while your AI agents work in parallel.**

DSH pstack brings [Lauren Tan’s pstack](https://github.com/cursor/plugins/tree/main/pstack) to DeepSeek Harness. This first GitHub release introduces the workflow available in the published npm package.

### Highlights

- **Async development.** Hand off a request in Full mode and keep working in the parent chat. Track goals, pause workers, revise tasks and review approvals in the task center.
- **Model routing.** Assign models to five roles or choose from three model pools. Compare proposals and approve a Lite worker’s upgrade to Standard.
- **Shared workspaces.** Workers register their plans and file scopes before editing. Conflicting writes queue up. Workers can lease shared devices and test environments.
- **Independent acceptance.** A separate session checks the integrated result against the original requirements and runs automated checks. Defects with a known owner can go back for up to two repair rounds.
- **Project shortcuts.** Global Pills now appear before workspace Pills. Workspace actions take precedence on conflicts.

### Getting started

In DeepSeek Harness, open **Plugins → Add Plugin** and enter `ds-harness-pstack@0.70.2`. Enable it and restart if prompted.

Try `/pstack` for a single-session workflow. Turn on **Multi-session Task Mode** in the status menu for Full mode. For example, try this request.

> Split order handling and inventory into two sessions. Verify that a successful order deducts stock once and a failed order leaves it unchanged.

### 中文介绍

**同一个对话里连续提需求，多个会话并行开发，最后独立验收。**

- **持续接单**　父会话派单后就能接收下一条需求。在任务中心查看进度、暂停任务、修改需求或处理审批。
- **多模型协作**　配置五个角色和三档模型池，比较不同方案。Lite 工作会话经用户批准可以升级到 Standard。
- **资源协调**　先登记方案和文件范围，再申请写入权限。冲突的写入排队执行，设备和测试环境可按需轮换。
- **整体验收**　独立会话对照原始需求运行自动化检查。能定位到责任任务的问题，最多自动派回修复两轮。
- **快捷按钮**　全局 Pill 排在工作区 Pill 前面。同名时优先使用工作区配置。

在 DeepSeek Harness 打开 **插件 → 添加插件**，输入 `ds-harness-pstack@0.70.2`。启用后按提示重启。输入 `/pstack` 进入 Standard，在状态菜单开启 **多会话任务模式** 即可使用 Full。

[English guide](https://github.com/zzalancelot/dsh-pstack/blob/v0.70.2/docs/GUIDE.md) · [中文指南](https://github.com/zzalancelot/dsh-pstack/blob/v0.70.2/docs/GUIDE.zh.md) · [npm](https://www.npmjs.com/package/ds-harness-pstack/v/0.70.2)

Thanks to [Lauren Tan (@poteto)](https://x.com/poteto) for creating pstack and inspiring this project.
