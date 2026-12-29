# R 共享团队验收记录

**暂缓进入 main。** 2026-12-29，R1 三轮均未复现历史 M11-R 的 14/16。弹性单组最值得继续验证，但组合组只有 3/16。七轮评分器均标记无效，不能宣布正式业务验收通过。人工核验和签字待办。

## 实验边界

在 codex/pstack-delivery-runtime 上从 9636999 继续。R0 3b58a19 恢复 81259ef 和 8504c12 两个试验保护文件。R1 61d7209 固定串行运行。R2 7b7cad5 的历史对照见 [归因报告](R-ATTRIBUTION.zh.md)。R3 5060c82 加入 recovery，R4 5cddfbd 加入 elastic，R5 6471f71 加入 fresh 与 waits。R6 运行时 HEAD 为 6471f71，启动器和复核程序随本报告提交。通过独立导出加载 R，未将默认安装包替换为 R。B 保持冻结。

使用原始 M11-R 隔离配置还原 1017 入口，未使用当前不同的默认配置。deeptime/deepseek-v4.1-flash-1017、V5 同输入、独立目录及 DSH_HOME，每轮 3600 秒，按表中顺序串行。Full 统筹，Standard 执行，仅自动答复逐任务升级卡，未代答业务提问。共享工程，Worker、模型、写入和检查上限依次为 4、4、3、2。七轮 CLI、Node、模型、评测器及预算组合指纹 b2c964fd77fa，运行目录与重新导出版本一致，原始 R 为 1142 个文件。每轮首个通过快照均约 510 秒，无法据此区分实际首次完成时间。

|轮次|8 次外部快照通过数，分母 16|内部曾验证 / 失效|停放|模型 / 检查峰值|升级 / 提问|归档 Token / 未知项|每末轮通过项百万 Token|
|---|---|---|---:|---|---|---|---:|
|RepeatR-1|2 3 4 4 3 2 3 5|6 / 3|10|3 / 1|32 / 2|14615324 / 1|2.92|
|RepeatR-2|3 1 2 2 1 2 2 3|3 / 1|17|3 / 1|27 / 3|7138716 / 2|2.38|
|RepeatR-3|2 2 3 4 2 2 2 3|7 / 3|7|4 / 2|36 / 1|12642225 / 2|4.21|
|TrialR-recovery|2 2 4 6 5 6 5 9|13 / 5|1|3 / 1|36 / 0|15431290 / 1|1.71|
|TrialR-elastic|2 2 4 6 4 4 5 11|10 / 4|1|4 / 2|46 / 0|23797698 / 3|2.16|
|TrialR-fresh|2 2 2 2 3 2 2 3|9 / 5|3|4 / 2|34 / 1|18701998 / 3|6.23|
|TrialR-all|2 2 3 3 2 3 2 3|2 / 1|3|4 / 2|34 / 2|15332629 / 3|5.11|

归档共 107659880 Token，15 项未知，无法核算完整费用。每项成本只用末轮通过数作分母。内部 Goal、快照通过数与正式有效交付口径不同。全部存在 Primary boundary、unverified trace、missing usage、isolation、manual checks missing。归档未发现成功的越界路径，但有无法解析的路径和失败尝试，不能证明完全隔离。容量事件未报越限，不能覆盖所有宿主出站或跨进程并发。

## 解释和风险

- 原始 R 的末轮中位数为 3，单轮历史高点不能作为稳定基线。三轮停放 34 个任务，其中 25 个位于设计阶段。阶段本身不足以确定原因。两组高值均无业务提问，单次顺序实验存在模型和时间波动。无法将全部差异归于调度，也无法将跨版本表现直接归于工作区。
- recovery 在共享 Goal 的原生文件租约上记录写前副本和摘要，取消后仅在宿主明确空闲且无在途写入时释放。单组与组合分别完成 66、51 次日志写入，保留 4、6 条未确认写入。未知结果禁止盲重放，可能持续挡住同路径。需人工核对原文件、索引及快照，不能将其自动判为失败无副作用。临时副本可能随系统清理消失。只对受控路径有效，无法拦截外部进程或消除检查与写入间的竞态。
- elastic 复用 R 的成员池，加入同一宿主内跨协调会话的预算和嵌套调用约束。相同积压离线对照第二笔从排队变为运行。真实组嵌套模型席位未观测到，仍需专项验证。fresh 在独立验收结果生效前复查工程摘要，两个开启组均无 proof-expired 事件。waits 仅在组合组开启，只有离线单开对照。没有引入强制 Owner。
- 建议优先补齐正式审计，解决未确认写入的安全核销，再做多轮随机顺序弹性对照。禁止用本次最高值替代验收。

## 复核、使用与回退

从开发树根目录运行。原始记录留在本地忽略目录 artifacts/v5/runs，不含于提交。下列命令不调用付费模型。

```sh
node tools/team/r-acceptance.mjs artifacts/v5 RepeatR-{1,2,3} TrialR-{recovery,elastic,fresh,all}
node tools/team/r-compare.mjs artifacts/v5/runs/{RepeatR-{1,2,3},TrialR-{recovery,elastic,fresh,all}}
node tools/team/m11-audit.mjs artifacts/v5/runs/{RepeatR-{1,2,3},TrialR-{recovery,elastic,fresh,all}}
node --test tools/team/*.test.mjs
node tools/team/r-series.mjs artifacts/v5 NewR check
node tools/team/r-trial.mjs artifacts/v5 NewControl check recovery elastic waits fresh
node tools/team/r-edition.mjs "$(mktemp -d)/runtime" elastic
```

r-acceptance 输出快照曲线、业务失效计数、归档每项 Token、完成与未确认写入、过期证据、成功越界路径计数及有效性。r-series 和 r-trial 使用新名字，live 需要新授权、TEAM_LIVE=1017 和私有 TEAM_PROFILE，不能复用本轮额度。导出时省略任一选项即可关闭对应能力，全部省略回到 R0。回退前停止新派单、确认宿主空闲、核对 pendingWrite 和用户改动。在可信本地记录上调用 r-journal.mjs 的 extract(snapshot) 校验并另存写前文件，人工比对后决定恢复。保留原记录，使用新会话和新导出目录，不覆盖在途工程。

构建、类型、lint、提示词检查和生成文件一致性通过。仓库 check 858 通过、19 跳过，工具 28 通过。组合导出工作区测试 390 通过，1 项跳过后已在本机 DSH 文件模块单独通过。仓库和组合导出均通过桌面 UI、HTTP 与默认设置检查。购物车样例运行真实 Git 和 Node，错误实现被拒，修复后独立验收通过，后续外改触发失效。此样例的会话、审批和模型由测试宿主模拟。
