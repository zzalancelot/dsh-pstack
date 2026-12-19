# 重构计划与基线

起点为 main 的 3caa38b168d6368bad89ee2506d377fc384fe9a8，0.70.3。未跟踪的 TEXT_TARGET 与 docs/REFACTORING-BRIEF.zh.md 属于原工作区，保留原样。Darwin arm64，Node 24.22.3，PATH 中 npm 为 pnpm 11.28.5 包装器，另有 npm CLI 11.6.2 用于锁文件及真实安装。初始无生产和开发依赖。

## 迁移顺序与风险

0. 保存测试清单、压缩包、性能和已知失败。原测试发现模式 scripts/*.test.mjs。
1. 保持公开根、client、native-delegate、research-policy、locale、icon、Cordis 子路径。采用 src/host/*.mts → lib/*.mjs、薄 index.js → lib/bootstrap.mjs 和浏览器独立构建，保留相对路径和 import.meta.url，减少打包、镜像重命名、测试及热加载风险。生成物随源码提交以支持直接链接。开发依赖只用于编译和类型。迁移期间旧 JS 可导入，按领域替换。
2. 共享工作模式、请求与错误，保持旧线格式。边界拒绝非法输入，不推断授权。
3. 宿主定位、Schema、注册、技能加载、原生委派和只读预设。可选服务缺失时保留降级。
4. 配置与路由、模型池、CLI、健康检查与授权。保留旧键、草稿与并发保存。
5. 模式跟踪、退出、会话事件、协作与历史。测试重放、晚到事件与会话隔离。
6. Full 派发、调度、工作区、能力、资源、暂停、恢复。锁内落盘，锁外启动；防止写入时释放和跨协调器重复授权。
7. 原生审批、指纹评审、分级验收、修复与交付。防止凭证串用或将执行失败判为通过。
8. 客户端组件、设置、输入栏、任务中心、会话用量和项目动作。保持注入 React 和原生弹窗。任务书与旧验收对仅暂停时 StopAll 可见性有冲突，以任务书为目标，单列交互变更。
9. 配置、任务历史、账本和用量兼容。禁止隐式重写用户数据。
10. CI、包安装、升级回滚和测试发现。保留权限与发布检查。
11. 独立评审、宿主集成和前后测量，未实测项单列。

按上述依赖集成，互不重叠的工作区、模型及客户端在临时目录并行准备。各阶段只提交已审查的文件。回滚时按提交逆序 git revert 并从对应锁文件 npm ci、npm run build、npm run check。禁止推送、发布和改版本。

## 起点实测

npm run check 收集 642，625 通过、17 跳过、0 失败（38.75 s）。历史决策证据路径警告不致失败。npm run check:pack 通过，784 文件、4764607 字节、81 项 Full 测试，62 个技能。node scripts/measure-prompts.mjs --samples 复现“宿主不支持子会话首步工具隔离”，旧模拟 agent 未提供 scoped tools，先单独修复测量夹具再固定输入。原始日志及压缩包在本地 artifacts/refactor。

## 阶段记录

Phase 0 b2bd951，夹具修复 dd147c0。Phase 1 引入 TS 5.9、esbuild 0.27、Node 20 和 React 19 类型，仅限开发。npm run build、typecheck、check（625/642、跳过 17）、check:pack（81/81）通过。独立评审提醒空目录在 checkout 不存在，构建兼容尚未引入 shared 的阶段，发布前先检查并构建。

Phase 1 d51734a。Phase 2 共享身份、会话模式、HTTP 请求响应和冲突错误，原 task-mode 路由复用同一校验。build、typecheck、check 627/644，跳过 17。新增两项边界回归，保留原 35 个文件。

Phase 2 7be49ff，独立检查确认会话校验不变，CLI 解析仅用于格式识别。Phase 3 提取 bootstrap、schema、provider 和原生工具适配。build、typecheck、check 627/644，跳过 17，17 份提示逐字节相同。独立评审确认入口、资源和守卫契约。旧 Schema 对 Object.fromEntries 传入无效的额外参数，保留实际生效字段，旧配置仍由 normalizeConfig 处理。

Phase 3 227c7e4。Phase 4 模型、配置、授权、CLI、能力池及设置路由。提前迁移 settings-persistence 以在保存边界直接检查 ConfigEditor 接口，Schema 默认值引用 DEFAULTS。build、typecheck、check 627/644，跳过 17，原始提示无差异。两处迁移中的 JS 数组补充 JSDoc，避免空数组被推断为 never[]。
独立评审确认原生授权及配置兼容，发现阶段预算局部更新可能丢失现有值，另行修复。项目快捷动作非 portal 回退问题由回归重现后独立修复 2dd8daf。

Phase 4 2a0ba7f，独立修复 b42c554。新回归在旧版复现 revisions 从 7 被改回 2，改用锁内当前值并保留未来的预算字段。Phase 5 第一批包含指令、模式生命周期、历史、待办和项目动作服务。拆出动作解析、远程、执行及存储，写入事务保持在同一模块。build、typecheck、静态检查及 check 627/644，跳过 17，提示未变化。
独立评审确认退出、历史恢复、动作写入与远端过滤无阻断回归。

Phase 5 第一批 9fc52e5。Phase 6 提取任务状态集合、策略、任务说明并消除 lifecycle、goals、scheduler 之间运行时循环。工作区审批与任务持久化随使用方提前合入，独立验证、账本与完整会话运行时在接口就绪后合并，避免相互引用过渡声明。build、typecheck、静态检查、check 627/644，跳过 17，提示未变化。工作区单跑 271/271。Full 与任务服务仍各约千行，闭包共同持有协调锁和会话树，后续拆出服务时需要重新验证锁粒度。
独立复核通过锁顺序、派发回执、审批和恢复路径。发现历史状态解析及通用池跨树互斥需进一步验证。

Phase 6 bfde7fd。Phase 7 独立评审适配、受限执行器、证据、签名缓存、写入归因和覆盖检查。build、typecheck、静态检查、check 627/644，跳过 17，提示未变化。独立复核未发现阻断回归，尤其核对旧凭证结构、异常输入、取消和进程清理。审批及整体任务证明的直接使用方已随 Phase 6 合入。

Phase 7 1b77f31，任务状态恢复单独修复 9485ef6。Phase 5/6 第二批与 Phase 9 一起接入。先集成协作、委派、子会话优化、账本和使用量，供运行时与 TSX 共同使用。build、typecheck、静态检查、check 628/645，跳过 17，提示未变化。独立复核未发现有效记录的统计、名额和委托权限回归，畸形历史协作与账本记录校验单独修补。

Phase 9 首批 e30adc5，历史协作和账本修复 7df64c3。Phase 5/7 收尾将 preflight、closeout 和模型上下文与会话事件分离，取消宿主 JS 混编。独立复核促成修复重复 replay、空操作、缺失工作日志回退和非法 scope 误耗修订轮次。首轮发现 L3 成功路径错误依赖修复服务，移至失败分支。build、typecheck、lint、check 633/650，跳过 17，提示未变化。已安装 Desktop 的 Electron 原生测试子集 154/159，5 项旧 API 跳过。各阶段按下游到上游逆序 revert，重新构建和验证。

Phase 5/7 收尾 cd90361。Phase 8 保留浏览器入口和全部槽位，拆分 TSX、宿主注入、HTTP 和设置编辑器。共享阶段预算默认值，头像在编译后嵌入，镜像兼容旧源码及 esbuild 引号。typecheck、lint、build、check 633/650，17 跳过。独立评审核对槽位、审批、StopAll，提出超时兼容、畸形响应、草稿竞态及配置持久化问题，单独处理。先保留原交互，再按任务书第 7 节更新暂停状态。

Phase 8 665455c。StopAll 行为独立提交。新增暂停、恢复、清理和取消断言。typecheck、build、check:client、普通包及镜像分别 81 项安装测试和 62 个技能，隔离实际 DSH Web 验收通过（2026-12-19T08-27-36.236Z）。仅暂停时按钮保留禁用，全部结束后隐藏。

Phase 8 暂停显示 0982aa5。设置保存 62dee72 和调用 ID bd04509 均先在原实现复现。Phase 6 复查补齐同目录的资源单元互斥，原实现跨树同时获批，冷恢复还会漏掉未列出的持有者。6 条新用例，包括独立评审提出的旧重复授权、恢复前直接调工具和跨目录场景。持有旧租约时加载前核验，其余按目录首次申请时核验。授权在持久化后可见。复审无上述阻断项，build、typecheck、lint、check 640/657，17 跳过。

Phase 6 补丁 c51b5d3。Phase 9 再审发现缺省值遮蔽旧别名和模型池，修复 8708f6a，设置与模式专项 12/12。Phase 8 再审修复 WebView 取消兼容、面板深层数据校验、迟到的推荐覆盖草稿、重复推理等级请求和历史 calls 缺失。新夹具在旧版触发 gaps.map 异常，修复后 check:client 通过，完整 check 641/658、17 跳过（含旧别名用例）。新增 125% CSS 缩放验收暴露换行，单独修复。

Phase 8 防护 b32b22e。缩放回归先在真实宿主复现换行及客户端夹具宽度超限，按本地 CSS 像素计算后通过 build、typecheck、check:client 和 DSH Web 21 项验收（2026-12-19T11-47-12.978Z）。未修改宿主按钮或容器样式。

Phase 8 缩放 355bad2。Phase 10 增加静态检查、固定提示快照、派发测量、升级回滚及真实 Desktop 检查，接入 CI 和发布前校验。独立复核发现缺少 DSH 时无法静态导入原生委派，改为先在无宿主环境加载插件，再用单独的最小宿主夹具验证该适配器。实际 Desktop 与 Web 另行通过。macOS 本地 20/22/24 的 ci、typecheck、lint、build、check（642/659）、test:decisions（13/13）、test:integration（357/359）、test:performance 均通过。包与镜像 81/81，三个安装阶段均通过。未触发远程任务。

Phase 10 1a7d776。Phase 11 以实际公开入口为约束，保留手写单行 index.js 和按源文件生成的 ESM，避免变更公开地址。独立终审、双宿主、压缩包及性能证据见[验收报告](REFACTORING-REPORT.md)。未实测的真实模型、远端 CI 与长期负载仍保留为开放项。Phase 11 提交可通过 git log -1 -- docs/REFACTORING-REPORT.md 查询。
