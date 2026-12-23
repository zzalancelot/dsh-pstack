# 架构与边界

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

1. **接单时**，`workspace-full` 从父会话取得原文。缺少关联编号时，`refersToLast` 识别对上一轮回答的明确引用，跳过换话题的请求。`worker-continuity.selectFollowUp` 只在本父会话的任务树里查找关联目标。`coordinator-messages` 用通知编号匹配已验证的公开答复，保留至多两轮相关问答供回退使用。
2. **分配时**，`workspace-lifecycle` 调用 `worker-continuity.planContinuation`。它区分跨 Goal 的追问和同一 Goal 的阶段续用。实际占用检查在锁外执行，提交前回到父会话锁内复核归属和释放状态。[状态与恢复](STATE-MACHINES.md#工作会话交接)列出了两种路径的失败处理。
3. **执行时**，`worker-assignment` 核对工作目录，按本轮任务设置权限、可用工具和协议。`workspace-brief` 与历史隔离逻辑都依据 `resumedFrom` 判断交接是否发生。直接续聊时使用原会话历史，避免向模型重复发送旧问答。执行或验收结束后再追问，若已匹配到相关公开问答，宿主通过 DSH 的历史压缩接口将已完成的工具交互移出模型上下文，并在接单时附上最近两轮相关公开问答。原始事件按序号保留，仍可核对先前任务的用量和交付。
4. **L2 验收时**，`workspace-brief` 提供交付范围、待核对的简短结论和可复跑的内置套件名称。执行者报告不作为验收证据。验收者只读核查并提交报告。通过后只保留复核与收尾工具，报告重开时恢复验收工具。
5. **交付时**，`workspace-state` 定义每个任务的事件区间。交付、证据回放与 `workspace-usage` 共用区间边界，`coordinator-messages` 生成父会话收到的结果。

## 并发与维护

父会话只等待回执持久化。资源池按同一实例、同一目录和单元 ID 协调，等待者不会占用部分资源。持久化失败保留旧租约可见性。未知持有者不得按空闲处理。审批、进程取消和写入回收的顺序见[状态与恢复](STATE-MACHINES.md)。

host 的 workspace-tasks、workspace-full 和 session-runtime 仍较长。它们分别持有协调器事务、Full 报告与修订事务、注册和撤销钩子。拆分事务需保留同一把锁、同一任务对象及失败回滚顺序。部分 TSX 文件聚合关联显示、样式和 hooks，尤其 usage、ledger、tasks 与 collaboration。行数、函数参数和嵌套目标尚有例外，后续可优先拆纯展示组件和响应校验。避免为每个展示组件增加一份订阅。

## Full 消息板

并行任务通过 `pstack_work` 的 `post`、`inbox`、`wait-message` 交换简短协作信息。以当前 revision 和任务 ID 寻址，显示名仅供识别。post 的 to 为一个或多个任务 ID，或 ["*"]。组成员在发送时确定。每个发送者在同一版本内按 key 去重，每个 Goal 最多保存 128 条，每条最多 512 字符。多人发送间隔至少 5 秒。只发送可公开的接口、结论与检查编号，禁止密钥和原始工具输出。敏感模式拦截无法识别所有机密。

inbox 每次读取最多 8 条定向消息并保存游标。wait-message 有未读时直接返回，否则指定发送者并结束本回合。写入或持有独占资源前等待。指定成员全部退出、修订变化或收到目标消息后，由宿主重新评估原任务。消息不改变审批、用户暂停或验收结果。
