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

backlog 按任务状态变更积分排队和阻塞时长。recovery.autoQueued 要求同一成员上单结束前下单已排队且切换期间没有父输入；sameSession 包括没有预先排队的延续。archive 折叠原生消息、尝试与流式用量，标记未闭合轮和缺失样本。路径诊断只覆盖可解析工具参数，不能证明操作系统隔离。缺口不由脚本自动签核。

每轮结束使用原版 benchmark.mjs score 和 compare.mjs。按 V5 审计要求单独核验实际轨迹、隔离、用量、交接、迟到结果、恢复及审计文件。缺证据时不填写 review.json 通过标志，保留 null 和 blockers。实验脚本不修改题目、答案、评分或控制器时间。
