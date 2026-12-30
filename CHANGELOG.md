## v0.90.0

**From v0.83.2 to v0.90.0 in just over four days, we decided to let Full do a little less thinking.**

**从 v0.83.2 到 v0.90.0，我们花了四天多，终于决定让 Full 少思考一点。**

### The question that started it / 一开始，我只是嫌一个会话太慢

One pStack took a long time to finish a task. Opening several sessions helped until two of them edited the same file. I wanted to be able to change my mind halfway through a job, ask someone to take an urgent fix, and let everyone else keep working.

一个 pStack 做一件事太慢了。多开几个会话，速度上来了，两个会话又可能同时改同一个文件。更麻烦的是，我很少能在开工前就把需求一次想完。A 写到一半，我可能想起一个边界条件，也可能突然需要 B 先修一个线上问题。难道每想到一件事，都要等这一轮结束，再把整个项目讲一遍？

That changed what I wanted to measure. A slower individual task was acceptable if the team could keep delivering working changes while new requests came in.

后来我发现，单个 pStack 慢一点，其实可以接受。我在意的是，当我不断提出新想法时，这支团队能不能一边接单，一边把已经答应的东西交到我手上。

### How we hit a dead end / 我们是怎么走进死胡同的

We tried shared files, private Git worktrees, independent reviewers and increasingly detailed handoff rules. Each addressed a real failure. Then we put two development runs side by side.

我们试过让大家直接在同一个目录里工作，也试过给每个成员一份独立的 Git 工作区。改动互相覆盖，就加文件锁。上游改版，就让旧结果失效。自测通过、合起来却跑不通，就增加独立验收。每一步都有理由。直到我们把两次研发实测放在了一起。

| Development run / 研发轮次 | R22 | R30 |
| --- | ---: | ---: |
| Internal tasks completed / 内部任务完成数 | 13 | 18 |
| Tool errors / 工具错误次数 | 64 | 33 |
| Unconfirmed writes / 未确认写入 | 7 | 3 |
| Recorded tokens / 记录用量 | 18.83M | 13.36M |
| Final snapshot checks / 末次快照通过项 | 5/16 | 3/16 |

The original scorer flagged R22 as invalid. These snapshots helped us debug the system. They cannot establish a performance trend. One concrete finding was hard to ignore. Of seven files we inspected in R22, six lacked the named export the project expected. A Worker could finish a module that the application could never call.

R22 被原评分器标为无效，表中保留末次快照供排障，不能据此判断版本性能升降。但有个问题很具体。我们回头检查 R22 的七个文件，其中六个缺少项目约定的具名导出。Worker 可以写完一个模块，主程序却根本调不到它。

Early on, I asked whether we had ever built the team I had in mind. By R30, we could explain failures in detail and still had features missing. We kept the early shared workspace as a reference and started asking which decisions really needed an Agent.

开发过程中，我问过一句话。

> 我想知道我们在开发这套架构的时候，有没有一瞬间曾经达到过我们最初的构想？

到了 R30，我又问起进度。那时我们已经能把一个任务为什么失败记录得很详细，可我想要的功能还是没交出来。我们带着早期共享工作区的对照结果，开始逐项追问，哪些事情真的需要 Agent 来管？

### The second dead end / 做减法的时候，我们又绕了回来

We tried to let a Worker declare its work ready and leave the mechanics to the runtime. Then an unrelated passing test exposed a gap. To close it, we asked the Worker to document evidence for every condition. The paperwork we had removed was back.

R46 想让 Worker 专心写代码，做好以后说一声“可以验收了”。接着我们发现，只要跑了一个能通过的测试，哪怕它和需求无关，也可能过关。到了 R46.7，为了堵住这个漏洞，我们又要求 Worker 逐条声明验收条件、测试文件和对应证据。刚刚省下来的工作，换了个地方又交还给了它。

In R47, one pStack could dispatch work to another and wait for it. As soon as we asked who should handle a failed child task, the hierarchy started growing again.

R47 又碰到一个更熟悉的问题。假设 1P 把任务交给 2P，2P 失败了，谁来判断要不要重做？如果让 1P 等待、验收、再派单，那 2P 也可以照样管理 3P。讨论到这里我才意识到，我们又把 pStack 一层一层套回去了。

### The decision / 最后，我们把 Full 画回了一块待办板

In the R48 experiment, each public Todo belongs to one pStack. Tasks can depend on each other. The pStacks remain peers. Full records requests and shows progress. The runtime decides who may write, when to wait and when a file must be read again. The pStack responsible for the task decides whether the work meets the request.

我翻回去看了看自己最初对 Full 的描述。

> 其实我的设想主要还是，Full负责协调Agent和Agent之间的抢占资源、和Human进行交互、以及任务的派发和记录，有点像是Todo记录板的样子。

决定谁先改文件、谁应该等一等，为什么还要问一次模型？于是我们决定，先把这块板做好。

- **Full** 面向人。接收需求和变更，展示谁在做、谁在等、谁被什么问题卡住。工作进度主动报上来，用户不用一遍遍追问。
- **Runtime** 管资源。谁先写、谁等待、文件变了谁得重读，这些有明确规则的事交给程序处理。一个任务遇到普通错误，其他无关任务可以继续。
- **pStack** 对一项完整的交付负责。任务之间可以有依赖，各个 pStack 保持平级。具体怎么实现、结果是否符合需求，由负责这项工作的 pStack 判断，并接受独立核验。

We tested this split with a model-free Full scheduler in R48. Ordinary Full keeps its existing behavior. Persistent teams are opt-in.

这是 R48 对调度架构的实验。普通 Full 保留原有行为，本版常驻团队需要手动开启。

### Four submissions and a library notice / 四项都提交了，图书馆的借阅提示却写错了

In a live R48.9 trial using DeepSeek V4.1 Flash 1017 through a third-party relay, four pStacks worked in one small synthetic project. The Workers made 22 model requests. Full made none. All four submitted their work.

R48.9 用第三方中转站的 DeepSeek V4.1 Flash 1017 做了一次真实调用。四个 pStack 在同一个小型模拟工程里工作。工作会话共发出 22 次模型请求，Full 调度层调用了 0 次，四项任务全部提交。

| Live trial / 真实模型实验 | R48.7 | R48.8 | R48.9 |
| --- | ---: | ---: | ---: |
| Valid submissions / 有效提交 | 2/4 | 0/4 | **4/4** |
| Model requests / 模型请求 | 18 | 9 | 22 |
| Full model requests / Full 模型调用 | 0 | 0 | **0** |
| Global stop / 全局停止 | Yes / 有 | Yes / 有 | No / 无 |
| Metering audit / 计量审计 | Failed / 未通过 | Passed / 通过 | Passed / 通过 |

Two Workers opened the same file. The first wrote its section. The runtime rejected the second Worker’s stale edit, so it read the file again and appended its own section. Both contributions survived. Then we read what the second Worker had written.

两个 Worker 同时读了一个文件。第一个写完后，第二个仍拿着旧版本准备修改。Runtime 拦下了这次编辑。第二个 Worker 重新读取，保留第一段，再补上自己的内容。两个人的工作都留住了。

然后我们打开文件，读了一遍。

The library needed a reminder about borrowing books. The second Worker wrote about English borrowing words from other languages. The label and length checks both passed.

图书馆要的是一条借书提示，第二个 Worker 写的却是英语如何从其他语言里借词。标签对了，长度也够，验收器给了通过。另一条提前闭馆通知还写成了办公室提前下班。

**Four submissions proved that the handoff worked. We still owed the library a borrowing notice.**

**四项任务都提交了。可我们还欠图书馆一条借书提示。**

That is the next question for us. How can an independent reviewer catch that mistake without making every Worker fill out another form?

这是我们下一步想解决的问题。怎样让独立验收发现这样的错误，同时让写代码的成员少填一张表？

---

### What you can try in v0.90.0 / 本版可以试用什么

#### A team for follow-up work / 让熟悉项目的成员接着做

Ask A to fix a checkout bug and B to update the docs. While A is working, queue a regression test for A and move it ahead of other pending work. The current write finishes without interruption. Task Center shows the owner, queue position, revision and delivery history.

让 A 修复结算缺陷，让 B 同步更新文档。A 还在工作时，你可以继续给它派一项回归测试，并把这项任务调到待办队列前面。正在进行的写入不会被打断。打开任务中心，就能看到负责人、排队位置、需求修订和交付历史。

Within the same project and parent session, pStack can reuse an idle member’s session when ownership and permissions match. Each new task gets its own write scope and Standard approval when required.

在同一项目、同一父会话内，pStack 会核对成员归属和权限，再复用符合条件的空闲会话。新任务需要重新登记写入范围，需要 Standard 时逐单申请授权。

#### Shared queues and resource limits / 共享队列与并发控制

Keep a task with a named owner or let an idle member claim it. In Standard team mode, optional elastic scheduling activates members as demand grows and puts idle sessions to sleep. Separate limits control concurrent model steps, writers and checks.

任务可以指定负责人，也可以交给空闲成员领取。常驻团队的 Standard 模式可选开启弹性调度，积压时逐步增加成员，空闲后休眠。模型调用、文件写入和检查可分别设置并发上限。

#### Handoffs that follow the files / 交接时核对文件版本

A checkpoint can reserve an execution slot independently of file write access. Resume paused tasks in order, continue with a previous Worker or retry in a fresh session. If an upstream file changes while a merge waits, pStack blocks the stale handoff and requires fresh verification.

保存检查点时，可以分别决定是否保留执行槽和文件写权。暂停的任务可以按指定顺序恢复，后续工作可以交回原 Worker，失败后也可以换新会话重试。如果等待合并期间上游文件发生变化，pStack 会拦下旧版本的交付，要求重新核验。

#### Acceptance after integration / 合并后按需求验收

With isolated Git worktrees and business checks enabled, each Worker develops in its own copy. The team runs the specified Node tests against the integrated candidate. For new behavior without an existing test, an optional workflow assigns separate members to write and review acceptance tests from your examples.

开启 Git 独立工作区和业务验收后，各成员在自己的工作副本里开发，再对合并后的候选版本运行指定的 Node 测试。如果新功能还没有测试，可以选择让独立成员根据你给出的正反例编写和审核验收用例。

For example, if a refund must restore inventory exactly once, test both the first callback and a duplicate. When a check fails, pStack uses the changed files and dependencies to identify the responsible task. Ambiguous failures stay open for investigation.

例如，退款后库存只能回补一次，验收就要同时覆盖首次回调和重复回调。检查失败后，pStack 根据实际改动和依赖关系定位需要返工的任务。无法确定归属时，问题会保留为待分析项。

#### Getting started / 如何试用

Persistent teams are experimental and off by default. To try one, add the following settings under the existing `skill-pstack` config, reload the plugin and run `/pstack`. Set `persistentTeam` back to `off` to return to ordinary Full.

常驻团队为实验功能，默认关闭。要试用，请在现有 `skill-pstack` 的 `config` 下加入以下配置，重载插件后运行 `/pstack`。将 `persistentTeam` 改回 `off` 并重载即可恢复普通 Full。

```yaml
defaultTaskMode: full
persistentTeam: lite
taskConcurrency: 3
```

[Team setup and rollback / 常驻团队配置与回退](https://github.com/zzalancelot/dsh-pstack/blob/v0.90.0/docs/PERSISTENT-TEAM-USAGE.zh.md)

Install / 安装：`npm install ds-harness-pstack@0.90.0`

[Full changelog](https://github.com/zzalancelot/dsh-pstack/compare/v0.83.2...v0.90.0)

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
