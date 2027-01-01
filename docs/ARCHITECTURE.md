# 架构与边界

## 会话状态

Lite 表示用户在同一会话中先提交过 `/pstack`（或入口别名），随后又提交了 `/pstack-off`。这时工作流已关闭，由当前 DSH Agent 继续处理。再次进入时，按已有多会话设置恢复 Standard 或 Full。只输入退出命令、仅当前任务结束时自动退出、Full 注入的工作指令都不会产生 Lite。

`mode-state` 依据本会话已提交的命令更新状态。恢复时读取原始事件，排除其他会话继承的记录和压缩后的替换消息。Lite 只用于用户直接操作的会话。它保留普通工具与上下文精简，关闭前台派单、方法论和收尾门槛。

Full 暂退时，`visible` 关闭前台协调工具，`canRun` 根据已启用的工作区继续调度。后台任务、队列、用户审批卡、验收和锁均按原规则推进。需要协调器处理的通知等到前台重入后再投递。

### 文件锁

同一工作目录的协调会话共享一个 `FileLockManager`。Full 的 `writeScopes` 和 `readFiles` 一起申请，按目录边界检查读写冲突。已授予的范围和排队顺序随任务保存。单次工具调用的请求只保存在内存中。管理器用同一套优先级和登记顺序比较两类请求，互不冲突的路径可以并行执行。

新计划用 `writeScopes` 声明文件和目录。`pstack_resource` 用于设备等非文件资源。旧任务的 `preemptiveFiles` 通过兼容接口加入同一个文件队列。旧租约与同批申请的其他资源一起提交，持久化成功后才对其他请求公布授予或释放。

Lite 的单文件 `write`、`edit` 及对应的 `*_file` 工具，在执行前按路径登记等待顺序。已有持有者保留写权。等待中的 Lite 请求优先于新授予的后台写入范围和独占文件租约，同一文件的 Lite 请求按登记顺序执行。Bash 和补丁按整个工作区检查冲突，不加入单文件等待队列。

等待者每 100 毫秒异步复查一次，复查间隙释放目录互斥锁。`/mode` 的 `liteWait` 提供文件路径与等待秒数。只有拿到锁后才执行一次原生工具。写入结束、失败或取消时，移除登记并唤醒同目录的任务与文件租约队列。等待记录保存在内存中，重启后不会重放写入。

### 任务文件快照

`workspace-snapshots` 按工作目录、协调会话、任务 ID 和创建时间划分存储。工作会话复用或更换不会改变归属。共享目录中的 Full 任务取得写权后，先保存原始文件或不存在标记，再发布写入意图。相同内容按任务内的 SHA-256 去重。回执使用 `project-checks` 的文件指纹算法，覆盖权限和字节。已有的验证指纹与写入证据沿用自己的生命周期，原文只存放在本地私有目录中。

每次开始写入都换一个确认编号。任务中心的快照操作校验用户身份、目标修订、任务归属和确认编号。普通取消和成功完成在任务状态持久化后回收内容。申请回滚时先记下意图，停止工作会话，等最后一次写入完成。取消被拒绝时允许重新选择。失败和暂停保留原始内容。

回滚复用目录互斥锁和 `FileLockManager`。操作前检查整批路径、工作目录身份、原文摘要和最新回执，逐个发布文件前再检查一次。部分恢复时记录进度，重启后可以跳过已恢复的文件。缺失回执、后续改写或锁冲突会保留快照并提示。多个文件的恢复不具备整体原子性，外部进程也不受 pStack 写锁约束。

## Full 的工作会话

默认权限策略下，Full 通过 `pstack_task_create({})` 把单独任务交给普通 Worker。它不激活 `/pstack`，不加载方法论、角色协议或报告模板。前台的 Lite 标识不参与派单。

- `worker-assignment` 继承宿主预设和权限上限。`worker-optimizer` 保留项目规则、用户原文、必要的对话历史及沙箱限制，精简重复提示。
- `capability-pool` 和 `workspace-full` 共用工具权限判断。首轮直接提供获准的读取、搜索、写入、编辑和 `bash`。这些基础工具无需申请，直接执行的 Worker 不持有 `pstack_*` 工具。只读任务隐藏写入和 Bash，禁用文件读或写时也不开放 Bash。
- 普通 Worker 在调用单文件编辑工具时自动申请目标路径，调用返回或抛错后释放。排队期间不持有协调器互斥锁，取得写权后再次核对会话、任务和路径。Bash 无法预先确定写入范围，执行前申请整个工作区，冲突时拒绝执行。已有工作区授权覆盖后续编辑，持续到任务结束或暂停。
- `workspace-answer` 只接收当前任务正常结束时的公开回复，检查工具调用和结果是否配对。非零退出码允许如实交付。父会话收到 `ANSWERED`，Goal 状态为 `answered`，任务中心显示 L0。不会生成 `PASS`、放行需要验证的依赖或自动追加模型验收。

显式要求结构化工作流时可传 `managed: true`。指定验收等级、风险要求触发验收下限、使用 `ask` 或 `strict` 权限策略以及并行协作时，Full 保留受管流程和证据规则。受管任务沿用原有的 Standard 升级审批。Standard 的方法论和验证流程保持原样。

## 加载路径

DSH 按 `cordis.patch.yml` 和 `dsh-plugin.json` 加载插件。根入口 `index.js` 只转出 `Config`、`name`、`inject`、`apply`。宿主名为 `skill-pstack`，npm 和浏览器模块名为 `ds-harness-pstack`。保留 `./native-delegate`、`./research-policy`、`./client`、`./icon`、`./locale/*.json`、`./cordis.patch.yml`、`./package.json`。

`src/host/*.mts` 和 `src/shared/*.mts` 分别生成对应的 `lib/*.mjs`、`shared/*.mjs`。宿主模块按文件输出，保持 ESM 单例、相对动态导入及静态资源 URL。浏览器从 `src/client/index.ts` 打包为 `client.js`，通过 `window.__ModuleLoader__.load` 返回 slots 插件。React、React DOM 和 DSH UI primitives 由宿主注入。缺少 portal 时保留内联显示。注册表、覆盖清单和头像由构建脚本生成。

## 改动应落在哪里

| 责任 | 源码入口 | 边界 |
| --- | --- | --- |
| 注册、宿主适配 | host/bootstrap、schema、provider、native-delegate、research-policy、各领域 services.d.mts | 仅声明消费的服务子集，按能力检测可选服务 |
| 模式与会话 | mode-state、entry-authorization、exit-mode、session-runtime、preflight、closeout | 从已提交事件判定权限，区分预检、执行和交付 |
| 配置与模型 | settings、settings-route、settings-save、settings-persistence、model-catalog、host-authorization | 草稿在浏览器，写入和授权在宿主，保存时锁内比较 revision |
| Full | workspace-tasks、workspace-scheduler、workspace-lifecycle、workspace-full、workspace-goals | 原子保存接单回执，后台派发、回收和推进整体验收 |
| Full 工作会话 | worker-continuity、worker-assignment | 选择可复用的会话，核对归属，按当前任务重建权限和工具限制 |
| Full 消息 | coordinator-intake、coordinator-messages、workspace-brief | 父会话接单和回传结果，工作会话接收本轮要求 |
| 资源与审批 | workspace-resources、workspace-leases、workspace-approvals、capability-pool | 先锁协调会话，再锁工作目录，执行和等待期间释放调度锁 |
| 协作与优化 | collaboration、delegation、standard-workers、worker-* | 限制子会话能力、处理历史、证据定位和派发 |
| 独立验证 | verification、review-*、project-checks、report-coverage | 只读评审、指纹、凭证、复用和失效 |
| 统计 | run-ledger、ledger-events、session-usage、workspace-usage | 合并事件、异步写入账本，缺数据时保留不完整标记 |
| 用户界面 | client/settings、composer、tasks、approval、actions、collaboration、ledger、usage、todo | 组件只处理显示、草稿、操作意图和请求生命周期 |
| 共享定义 | shared/contracts、models、ledger、usage | 不导入浏览器、Node 或 DSH 的实现 |

表内宿主文件省略 `src/host/`。静态检查遍历实际导入和再导出，禁止跨前后端依赖与运行时循环。仅类型依赖在编译时擦除。宿主与客户端通过[通信契约](CONTRACTS.md)交互，客户端的显示状态不参与授权。

## Full 多人并行开发分工

按要改变的行为分配文件。下表中的模块均在 `src/host/`，扩展名为 `.mts`。只改一项职责时，通常只需修改对应行的模块。

| 要改的行为 | 首选模块 | 与其他任务的边界 |
| --- | --- | --- |
| 父会话识别本轮意图、限定可见工具 | coordinator-intake、coordinator-phases | 前者定义阶段策略，后者管理会话状态、预览和清理。可见性不授予执行权限 |
| Worker 工具名称、参数和提示 | worker-tools | 负责注册和分发。改变参数时同步核对 workspace-services.d.mts 中的 WorkerInput |
| 识别工作区能力、定位远程产物 | worker-discovery | 只做探测。实际 Shell 授权和沙箱可用性由执行路径复核 |
| 执行检查、缓存、保存证据 | worker-checks、workspace-checks | 前者负责每次检查的生命周期，后者负责套件和沙箱。锁内登记，锁外执行，回写时重新核对任务和检查编号 |
| 写入范围、精确文件和安全路径 | workspace-scopes | 声明时规范化路径，使用时再次检查文件系统。资源授予和排队归 workspace-resources、workspace-scheduler |
| 保存状态、校验磁盘数据 | workspace-store | 只负责格式和临时文件写入、替换。锁、恢复、切换模式前的复核归 workspace-tasks |

跨模块修改时，先明确输入、输出和失败时的状态，再分配实现。`workspace-tasks` 和 `workspace-full` 是共享入口，涉及同一入口的接线由一位集成人统一处理。并行开发时各自修改源码，集成时统一生成 `lib/`，避免多个构建覆盖彼此的产物。

可用 `npm run typecheck` 和 `npm run lint` 检查类型和依赖方向。运行宿主测试前先执行 `npm run build`，再用 `node --test scripts/workspace-tasks.test.mjs` 检查任务流程。涉及工具说明或可见性时，另用 `node scripts/measure-prompts.mjs` 核对提示开销。

## Full 并发诊断、修复和补交

| 入口 | 输入与输出 | 权限边界 |
|---|---|---|
| parallel-work、workspace-dependencies | 解析检查点与 FIFO 队列。hostEvents.pairs 给出不同会话间实际工具活动重叠的任务对及毫秒数，同一会话的重叠工具只计一次 | 无时间记录时不能从占槽推断执行重叠。历史仍按原任务记录保留 |
| workspace-progress | 任务中心的并行 Goal 提供 monitor 状态、等待原因与 blockers。仅检查当前修订，外部阻塞者可能属于其他协调者 | 无轮询。静默本身不触发抢锁、恢复、取消或模型请求 |
| workspace-repair | 验收 ISSUES 可附 issueType。implementation 走修复校验，state、resource、approval、evidence 分别指向协调、调度、审批、复核。拒派时记录 repairBlock | 分类只收紧自动修复。跨 Goal、旧版本或未完成的 taskId 均不能作为修复负责人 |
| delivery-dependencies、project-checks | 完整检查结束时封存工程摘要和相关文件版本。跨轮复用时在内存中比对可归属的变化，启动和提交分别核验 | 仅允许有回执的变化进入复验。发布者对过期的绑定专项使用来源任务 ID 和验收项编号补验，写入后核对最终专项和全量检查。独立验收复核原标准，不自动重放历史命令 |
| check-identity、worker-checks | 按套件和可选的自定义验收项编号记录最后启动的检查。回执提示、恢复和提交共用这一顺序。提交和结束时用 `passEvidence` 分别核对当时的工程版本 | 其他编号或未标号的成功检查无法覆盖已绑定的失败项 |
| worker-delivery | deliveryRecovery 记录当前检查编号与待补套件。父会话用宿主汇总请求 ID 匹配未完成的回复 | 不从部分文本推断通过。保留阶段预算、原有只读限制、最终指纹校验及独立验收 |

## Full 如何把追问交回原 Worker

每轮新派单有自己的 Goal 和 Task。Session 保存对话，可以先后承接多个 Task。父会话只需识别关联的 Goal，无须选择 Session ID 或决定执行方案。

| 交互 | 父会话传给 `pstack_task_create` 的参数 | 用户请求对应的 Goal | 工作会话 |
| --- | --- | --- | --- |
| 给展览起名 | `{}` | G-1 | A |
| 根据展名写邀请函 | `{"followUpOf":"last"}` | G-2 | A |
| 计算另一笔费用 | `{}` | G-3 | B |
| 回到展览，缩短邀请函 | `{"followUpOf":"G-1"}` | G-4 | A，接续 G-2 |

上表假设每次追问时原会话都可用。代码按以下顺序处理。

1. **接单时**，`workspace-full` 从父会话取得原文。缺少关联编号时，`refersToLast` 识别对上一轮回答的明确引用，跳过换话题的请求。`worker-continuity.selectFollowUp` 只在本父会话的任务树里查找关联目标。`coordinator-messages` 用通知编号匹配已回答或已验证的公开答复，保留至多两轮相关问答供回退使用。
2. **分配时**，`workspace-lifecycle` 调用 `worker-continuity.planContinuation`。它区分跨 Goal 的追问和同一 Goal 的阶段续用。实际占用检查在锁外执行，提交前回到父会话锁内复核归属和释放状态。[状态与恢复](STATE-MACHINES.md#工作会话交接)列出了两种路径的失败处理。
3. **执行时**，`worker-assignment` 核对工作目录，按本轮任务设置权限、可用工具和协议。`workspace-brief` 与历史隔离逻辑都依据 `resumedFrom` 判断交接是否发生。直接续聊时使用原会话历史，避免向模型重复发送旧问答。执行或验收结束后再追问，若已匹配到相关公开问答，宿主通过 DSH 的历史压缩接口将已完成的工具交互移出模型上下文，并在接单时附上最近两轮相关公开问答。原始事件按序号保留，仍可核对先前任务的用量和交付。
4. **L2 验收时**，`workspace-brief` 提供交付范围、待核对的简短结论和可复跑的内置套件名称。执行者报告不作为验收证据。验收者只读核查并提交报告。未配置外部评审时，支持结束回合的宿主在报告持久化并释放协调锁后直接运行只读收尾，回执绑定验收任务和报告版本。收尾失败、需独立评审或宿主不支持时保留显式工具路径。报告重开时恢复验收工具。
5. **交付时**，`workspace-state` 定义每个任务的事件区间。交付、证据回放与 `workspace-usage` 共用区间边界，`coordinator-messages` 生成父会话收到的结果。

## 并发与维护

父会话只等待回执持久化。资源池按同一实例、同一目录和单元 ID 协调，等待者不会占用部分资源。持久化失败保留旧租约可见性。未知持有者不得按空闲处理。审批、进程取消和写入回收的顺序见[状态与恢复](STATE-MACHINES.md)。

host 的 workspace-tasks、workspace-full 和 session-runtime 仍较长。它们分别持有协调器事务、Full 报告与修订事务、注册和撤销钩子。拆分事务需保留同一把锁、同一任务对象及失败回滚顺序。部分 TSX 文件聚合关联显示、样式和 hooks，尤其 usage、ledger、tasks 与 collaboration。行数、函数参数和嵌套目标尚有例外，后续可优先拆纯展示组件和响应校验。避免为每个展示组件增加一份订阅。

## Full 消息板

并行任务通过 `pstack_work` 的 `post`、`inbox`、`wait-message` 交换简短协作信息。以当前 revision 和任务 ID 寻址，显示名仅供识别。post 的 to 为一个或多个任务 ID，或 ["*"]。组成员在发送时确定。每个发送者在同一版本内按 key 去重，每个 Goal 最多保存 128 条，每条最多 512 字符。多人发送间隔至少 5 秒。只发送可公开的接口、结论与检查编号，禁止密钥和原始工具输出。敏感模式拦截无法识别所有机密。

inbox 每次读取最多 8 条定向消息并保存游标。wait-message 有未读时直接返回，否则指定发送者并结束本回合。写入或持有独占资源前等待。指定成员全部退出、修订变化或收到目标消息后，由宿主重新评估原任务。消息不改变审批、用户暂停或验收结果。

## 原生 Trace v1

评测进程设置 `PSTACK_TRACE_DIR` 为工作区外的私有绝对目录。未设置时不启动记录器。每个插件实例生成一份 `<traceId>.json`。固定流程按一题一个隔离的 DSH 进程、一个插件实例使用，多个 Turn 和 Worker 共享该文件。四个诊断通道具有进程级作用域，同一进程内的多个实例不能据此隔离题目。题号、输入原文、环境版本、最终产物和评分留在外部 Runtime，按 traceId 对应。

回放完整记录使用 `node scripts/trace-replay.mjs /path/to/trace.json`，在文件名后加事件编号可查看截至该事件的时间线和每个会话最近的工作区、上下文切片。回放只读 JSON，不连接 DSH。校验覆盖整份记录，包括截取点之后的数据。校验和用于检测损坏，不能认证来源。

| 字段 | v1 语义 |
| --- | --- |
| manifest | traceId、结构版本、pStack 和 Node 版本、配置摘要及观测边界 |
| events | 观察顺序排列。id 从 1 递增，at 为 Unix 毫秒，elapsedMs 为进程内单调相对时间。并发因果只采用有证据的 causedBy 和业务引用 |
| scope | 每个事件继承文件的 traceId。宿主事件通过 sessionId 和 evidence.hostEventSeq 定位。工具调用按会话和 callId 配对，子代理按会话和 runId 配对，派发按会话、目标和 callId 配对 |
| snapshot | pstack.persist 保存提交时的目标与任务投影。context.filtered 保存插件过滤前后的段名、长度、摘要和宿主声明的工具。后续宿主组装可能继续变化 |
| evidence | 宿主序号、可用的文本或参数摘要、可归因文件的前后指纹。回放不恢复原文，也不重做工具操作 |
| integrity | closed 表示插件已关闭记录器。issues 和 dropped 说明缺口。业务完成情况单独查看 turn/end、验收和交付事实 |

事件来自宿主会话、子代理、运行时审计、文件归因、上下文过滤和已有的 dispatch、receipt、persist、capacity 通道。助手尝试、最终消息和压缩用量分别保留，不能直接累加为账单。文件可能包含相对路径、会话标识和工具名，按本地诊断资料保管。

记录器先提取事件当时的数据，约每 1.5 秒异步原子替换有变化的 JSON，关闭时再写一次。异常退出可能只留下上一份未封存快照，首次写入前退出可能没有文件。序列化事件缓存达到 32 MiB 后记录缺口并停止收集新事件，Agent 继续执行。未封存、缺失或有相关观测缺口时，评测器不能把缺少事件解释成行为未发生。

### Full worker resource declarations and verification

A plan declares resources. Reading and running isolated checks do not require a worker registration. The scheduler resolves retries and pins completed prerequisite versions, including readFiles. A check cannot acquire dormant write scopes or exclusive pools. Permission, role, approval, dependency, sandbox and budget gates still apply.

A writable worker can use native write for a new relative destination. An assigned output or existing write domain still bounds the request. The host serializes reservations across coordinators and records create-only paths separately from explicit modification authority. The DSH fs/write-intent waterfall preserves the host policy and requires createIfAbsent. Report and completion check the native receipt and current file version. An unconfirmed operation, a changed file or another worker winning publication cannot establish delivery. Re-read and register before modifying an existing file. Raw shell, patch, deletion and rename remain unavailable in Full. Dedicated device operations require a declared pool and a live lease.

Checks execute inside the OS sandbox regardless of suite name. Only private scratch is writable where the parent policy permits. On macOS, runtime can issue a fixed curl GET for an exact loopback URL with an explicit port in the original user request. Other shell commands receive no network exception. The Linux bwrap backend declines that exception. No check may bind a host port. Unsupported isolation fails closed.

Failure accounting consumes original host events within one assignment. Calls and tokens retain their full cost. Precondition receipts are recoverable. Sibling failures with the same source, turn, step and cause count once. Check output and both exit codes distinguish executed failures. A terminal nonzero check remains visible to the model without an appended protocol reminder. Fresh passing checks on final bytes remain mandatory.

DSH owns read, glob and grep results and handles context compaction. Workers use native path and line ranges to read current files. Tool groups still load on demand and expire after idle steps. Expiration removes their declarations and associated system hints while preserving tool results. The evidence index retains the original observations, including previously archived continuations. Recheck changed files before using old evidence.

### Prompt policy, check limits and recovery

The same assembly decision runs for parent and worker sections and contexts. Lifecycle entries, explicit purge choices, role boundaries and the live declaration set take precedence over optional local omissions. The worker profile is scoped to an assignment. Reuse rechecks permissions and active tools. A local trace records name, action and reason for each decision. Manual optimization uses the additional allowlist and anonymous capability features.

Full records model requests and tool calls for usage reporting only. Admission and recovery ignore retired call limits, including values pinned by older revisions. Execution token budgets, acceptance rounds and consecutive failure limits remain configurable. Check records store the entire combined stdout and stderr supplied by DSH and hash that same text. DSH controls output capture and history compaction.

Shell checks resolve the project default, suite override, original request cap and DSH shell ceiling. The timer aborts the native request before the host can promote a job. A promoted job requires owner-scoped termination and settlement. The runner awaits completion before removing scratch. Evidence distinguishes a terminal test failure from a missing terminal result. Fresh checks invalidate earlier evidence before dispatch.

Recovery decisions consume assignment-local host events. An attempt owned by DSH never starts a plugin retry. Duplicate event sequence numbers within a session and assignment are counted once. Unknown mutations require verification. Permission and resource waits retain the existing approval and lease paths. Only quiet, authorized work can resume from truncation within its existing continuation allowance. An aborted worker does not requeue itself.
