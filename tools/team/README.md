# Full 接入基线

起点 4327e05，独立工作树干净。准备 V5 隔离副本，先执行 node control/selftest.mjs。使用临时 1017 Full profile，其中 observer 的 name 指向 coord-observer.mjs 或 join-work.mjs。设置 TEAM_PROFILE 为该目录，TEAM_HOME 为不存在的私有绝对路径，TEAM_ARM=F。在副本运行 node benchmark.mjs init NAME，启动 node relay.mjs NAME node /绝对路径/tools/team/host.mjs，再运行 node benchmark.mjs run NAME。

inputs 中 at 是控制器秒数，received 是 relay 下游收到的毫秒时间。events 中 submit、accepted 是队列调用边界，input 是用户事件，request 是模型请求，dispatch 是派单，receipt 是持久化后回执，saved 包含开工、版本、审批、检查与验收。首轮经 stdin，无排队调用时间。父会话通知按 rpcId 区分。缺失时间不填零。原始事件仅供审计。勿发布 profile、日志或题目。

## 运行

先执行 `node --test tools/team/observer.test.mjs` 和隔离副本的 `node control/selftest.mjs`。付费阶段使用一次性、无明文密钥的 profile，provider 由宿主提供。需先取得本次运行范围及逐任务自动答复 Standard 升级的用户授权。程序只识别原生升级卡，不批准其他操作。模型须为 1017，真实调用会计费。不要把评测器安装到候选项目。每次运行使用新 NAME，保留中断和失败，避免重复计费。

```sh
export TEAM_PROFILE=/absolute/path/to/codex-pstack-a
export TEAM_LIVE=1017
node tools/team/run.mjs /absolute/path/to/v5-copy F F-01
node tools/team/run.mjs /absolute/path/to/v5-copy T T-01
node tools/team/run.mjs /absolute/path/to/v5-copy S S-01
node tools/team/report.mjs /absolute/path/to/v5-copy/runs/{F,T,S}-01
```

F 为默认 Full，T 启用常驻调度，S 另要求可写任务申请 Standard。插件与宿主需保持同一构建，记录运行顺序和并发服务竞争。复现历史对照时请固定该轮提交及配置。每组独立目录，控制器的真实时钟决定结束和快照。宿主以 workspace-write 运行，启动第一条加 /pstack，后续调用 sessionController.prompt 的 queue 模式。没有全局预授权。真实隔离能力须按本机宿主审计，目录分离本身不能证明完全隔离。

报告的 receiptMs 从 relay 下游接收算到持久化回执，含排队。queueMs 到宿主用户消息事件。仅列有派单的延迟分位数，状态提问、改版和取消等无派单输入单独算 missing。switches 是前单终止时已排队的下一单，未证明所有资源已就绪。early 只计交付时有另一个会话的成功工作步骤跨过该时点。observations 中的 delivery 是成员报告，不能代替业务通过。用量从 assistant/message 汇总，包括观察到的子会话；漏记、截断和外部调用须由原生账本复核。verifiedWithChecks 是内部已验证且至少有一项成员检查通过的目标数，不等于盲测有效需求数。

## 吞吐与审计

使用 Node 24 读取本机 DSH v4 压缩会话。report 按原评分器 marks 的检查名去重，后续失败撤销旧通过。confirmed 仅统计本快照实际通过的业务项，confirmedPerHour 按开始至观测时长折算。retained 仅表示历史最近一次通过且未见失败，缺测可能过期。completedAt 只有累计全部通过时才有值，精度限于快照时间。各快照覆盖面不同，不能把曲线斜率当作固定题量的生产率。tokenCost 仅在原评分有效且账本完整吻合时给出。

backlog 按任务状态变更积分排队和阻塞时长。blockedTaskMs 累计任务毫秒，wallByReason 按原因取时间区间并集，wallMs 为全部等待的并集。旧观测缺少具体归因时列为 unknown。M10 E+ 曾记录的约 125 分钟混合了依赖与工程资源等待，并行等待有重叠，无法视为可节省的墙钟时间。recovery.autoQueued 要求同一成员上单结束前下单已排队且切换期间没有父输入；sameSession 包括没有预先排队的延续。archive 折叠原生消息、尝试与流式用量，标记未闭合轮和缺失样本。路径诊断只覆盖可解析工具参数，不能证明操作系统隔离。缺口不由脚本自动签核。

## Linux 可选 ContextFS 实验

参考 [上游分支集成测试](https://github.com/thustorage/ContextFS/blob/5daff08f620cfcd04384e16f5fe34829a874bba9/tests/system/test_cas_multi_branch_merge.sh)。在独立 Linux 环境准备 agentvfs、agentvfs-ctl、FUSE3、Node、bash 和可写的 cgroup v2 委派目录。设置 TEAM_CGROUP 指向该目录。先运行 `node tools/team/contextfs.mjs`，缺少条件返回 77。条件齐备后使用 `node tools/team/contextfs.mjs --run`。脚本只在临时源树挂载，验证两个进程读到各自的同名文件，执行检查点、回滚、分支合并和卸载。清理失败会报错。不会自动提权或安装依赖。

仅为独立进程的后端适配实验。DSH 多个会话可能共享进程和 cgroup，在确认会话执行器隔离之前不能用此路由代替独立工作区。没有把 ContextFS 设成运行依赖。

## 四组串行对照

对照使用同一构建。TEAM_PROFILE 选择无明文凭据的临时配置，TEAM_LIVE=1017 仅在明确获得本轮付费及逐任务自动答复授权后设置。每组都运行原版控制器整整一小时。F 关闭常驻，S 保留固定身份 Standard，E 启用弹性，Eplus 增加预算。前三者的工程成员、模型步骤、写入、检查上限分别为 4、4、3、2，Eplus 为 8、8、6、4。宿主 taskConcurrency 另有较小限制时将影响结果。version.json 记录代码、工具和评分文件指纹。不要复用 NAME。

```sh
for arm in F E S Eplus; do
  TEAM_ORDER='F E S Eplus' node tools/team/run.mjs "$V5_COPY" "$arm" "$PREFIX-$arm" || exit 1
done
node tools/team/report.mjs "$V5_COPY"/runs/"$PREFIX"-{F,E,S,Eplus}
node tools/team/stress.mjs "$PRIVATE_NEW_DIRECTORY"
```

压力测试独立运行约 4 分钟，初始三单，随后每 12 秒再来一单直到总共六单。低预算为 2、2、1、1，观察器加载后约 12 秒将成员和模型降至 1，40 秒恢复到 2。每 30 秒通过受限 Node 子进程独立检验模块行为和测试文件存在性。该检查无法代替独立验收，且 Node 权限模式不能隔离恶意代码，仅适用于受控工程。所有原始观测和业务输出均留在私有目录。

每轮结束使用原版 benchmark.mjs score 和 compare.mjs。按 V5 审计要求单独核验实际轨迹、隔离、用量、交接、迟到结果、恢复及审计文件。缺证据时不填写 review.json 通过标志，保留 null 和 blockers。实验脚本不修改题目、答案、评分或控制器时间。

## 离线交付追踪

用 `node tools/team/lineage.mjs "$GIT_RUN" "$SHARED_RUN"` 读取本机可信运行目录。仅分析已保存的八轮评分、快照、交付事件与任务状态，不执行候选工程。按 session、task、revision 连接 PASS 与交付，重复或缺失则报错。主文件摘要包含文件模式，快照重写模式可能产生不匹配。交付时点和目标终态不同，表中未发布、后续覆盖和调研结果均应单列。输出含项目路径等信息，请保存在私有目录。

## Standard 三组对照

需取得新的逐轮费用和审批授权。仅在 macOS 本仓库独立私有 V5 副本使用，沿用上文 TEAM_PROFILE、TEAM_LIVE 和全新 PREFIX。

```sh
for trial in S G CI; do
  TEAM_ORDER='S G CI' TEAM_TRIAL="$trial" node tools/team/run.mjs "$V5_COPY" S "$PREFIX-$trial" || exit 1
done
node tools/team/report.mjs "$V5_COPY"/runs/"$PREFIX"-{S,G,CI}
```

三组固定预算，宿主统一 Standard。S 为共享，G 为独立 Git，CI 为独立 Git 加业务回归及独立测试生成。单轮顺序实验不能排除时间漂移。用 version.json 交叉核对源码、CLI、运行参数和评分器版本。实验 Seatbelt 策略限制检查进程读取同一开发父目录下的其他工程、控制器和私有状态。路径档案仍需人工核验。

product.priorFailures / priorChecks 表示实际执行过的历史标准中观察到的失败占比。没有完整真实缺陷清单时无法估计检出召回率。recoveryRate 只统计同一修订自动派修后实际发布且仍通过的比例。没有样本时保留 null。intervention 区分升级卡、业务提问及用户回答。失效按已验证目标修订和原评分同名检查从通过变失败分别统计。成本只在审计有效且用量核对完整时作为正式结果。不要以后台事件总量或失败占比代替业务得分。

可用 `node tools/team/trial-audit.mjs "$V5_COPY" "$PREFIX"` 对可信的本地原始八轮快照调用现有 probe 并复核已有结果。诊断值与正式分数分列，缺少正式报告不会补写分数。后续试验发送 work 前缓存 250 ms 以降低控制器批量读取时的时钟竞争。保留真实起止，窗口外迟到的记录不会计分。

## 固定预算工作区对照

须另行取得本轮模型用量及逐单升级许可。仅在隔离副本使用独立配置和下列命令，沿用上文 TEAM_PROFILE、TEAM_LIVE、V5_COPY 与全新 PREFIX。请为小样指定不存在的私有目录。小样区分恢复原目录与两单最终通过。

```sh
node tools/team/handoff.mjs "$PRIVATE_NEW_DIRECTORY"
for backend in shared git; do
  TEAM_ORDER='shared git' TEAM_WORKSPACE="$backend" node tools/team/run.mjs "$V5_COPY" S "$PREFIX-$backend" || exit 1
done
node tools/team/report.mjs "$V5_COPY"/runs/"$PREFIX"-{shared,git}
```

显式设置 TEAM_WORKSPACE 时，两组都在临时项目内为四个公开 starter 文件建立本地 Git 基线，配置相同的 4/4/3/2 上限，关闭弹性和推测。只分析 60 分钟内的事件。记录 version.json 和原始私有证据，不发布工作树或宿主配置。两次单样本无法分离时段和模型随机性。工作区统计中 repairs 统计有 repairOf 的任务，failures 只按终态错误归类，不能推断全部合并尝试或重试。对审计缺失的运行只报告诊断量。
