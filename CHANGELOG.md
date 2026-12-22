## v0.82.1

**Benchmark charts that stay aligned in every font.**

**实测图表在任何字体下都保持对齐。**

The two bar charts in the release notes are now Markdown tables instead of a monospaced code block. Each bar starts in the same table column and each figure is right-aligned, so fallback fonts that do not draw CJK characters exactly two cells wide can no longer shift the 原生 rows away from R12. Code is identical to v0.82.0.

Release 说明里的两张柱状图从等宽代码块改为 Markdown 表格：条形都在同一列起跑，数值右对齐；即使回退字体没有把中文字符画成恰好两格宽，原生 行也不会再相对 R12 错位。代码与 v0.82.0 完全相同。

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

Install / 安装：`npm install ds-harness-pstack@0.82.1`

[Full changelog](https://github.com/zzalancelot/dsh-pstack/compare/v0.82.0...v0.82.1)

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
