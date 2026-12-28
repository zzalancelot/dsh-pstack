# Full 交付实验

默认 `teamDeliveryMode: legacy`，`teamRiskReview: false`。使用前在可信 Node Git 工程启用以下配置并重载。工作区隔离无法替代操作系统沙箱。

```yaml
persistentTeam: standard
teamWorkspace: git
teamBusiness: true
teamATDD: true
teamDeliveryMode: owner
teamRiskReview: false
teamGovernance: true
teamMaxWorkers: 4
teamModels: 4
teamWriters: 3
teamChecks: 2
```

Full 保留原话，按可单独发布的结果调度。独立需求使用不同 Goal。同一批任务共用一个 Goal，联合验收，全部通过才发布。单条消息内多个独立结果仍需拆成独立请求，现有入口对同一请求 ID 去重。指定 business 数组，每项包含 id、owner（任务 id）、criterion。已有可信测试填 file，要求已跟踪且无用户改动。缺证据或需 Human 判断时禁止发布。旧配置、Lite 或共享工作区不进入 owner。

## B 的执行顺序

以下为 8504c12 旧版流程。M7 及以后新单登记实现路径后写入系统用例，调用 `pstack_check suite=prepare`，实现后调用 `suite=node`。无需 node --version。详见 [M11 验收与复跑](DELIVERY-M11.zh.md)。

1. 每个实现者单独批准 Standard 升级，不能转移权限。负责人按需使用原有内部协作能力。业务歧义交还 Human。
2. 一次登记产物与各个指定的 .case.mjs 文件。先编写有名称、动态导入、包含断言的 Node 用例。运行 pstack_check 的 custom 套件，脚本用 `node --version`。Runtime 显式执行用例，核对初始差异并锁定摘要。已满足的行为请求确认。用例保留在私有工作区，发布时按清单写入项目，普通 Node 自动发现不会加载 .case.mjs。
3. 实现后运行 node 套件及原 custom 检查。错误实现本地修复，修改锁定用例需重新建立证据。独立验收检查用例是否符合公开需求，并在合成候选运行用户套件和有效业务集。自测无法替代审核。旧系统用例按创建记录、路径、索引和摘要保护，用户变更会阻止迁移。
4. 业务失败按现有归属规则派修，最多两轮。归属不明时转分析。更换版本会重建检查，未涉及的负责人保留已发布条件。修订同一负责人时应提交该负责人完整的新条件集。历史自测属于作者证据，仍需独立审查。
5. 任务中心可检查 deliveryPolicy、business、businessProof 和 integrated。私有目录下 publish.json 记录发布前后摘要。未持久化发布重启时回滚并标记失败，需新验收。摘要或文件身份冲突时保留日志、备份和现场，人工核验后再恢复。多文件写入不保证外部读取者瞬时可见性或断电持久性。

## C 的限制

打开 teamRiskReview 只允许类似 `pstack-data data/value.json = 6 via value.test.mjs` 的完整原话，criterion 与原话一致。仅限无依赖、无其他历史检查、单文件、单业务条件、无额外要求的首版 JSON 标量。Runtime 对比目标值与实际改动，重跑受跟踪测试并核对基线。其余继续独立验收。高风险和明确要求独立审查时不走快速路径。

## 验证与回退

运行 `npm run build`、`npm run typecheck`、`npm run lint`、`npm run check:prompts`、`npm run check`、`node --test tools/team/observer.test.mjs`。离线测试使用模拟 DSH 和模型，业务小样调用真实 Git 与 Node。Primary 单独保留响应通路，工作会话与原生内部委派共用模型并发上限。准入与回复按会话匹配，无法证明供应商内部重试次数。

付费实验仅在取得当轮授权后按 tools/team/README.md 配置隔离的 TEAM_PROFILE、TEAM_LIVE 和 V5_COPY。A 使用完整 CI，B 使用 owner，C 另开分级。小样命令为 `node tools/team/delivery-pilot.mjs 新目录 A`，B 用另一目录。正式运行例子为 `TEAM_TRIAL=A TEAM_ORDER=1 node tools/team/run.mjs "$V5_COPY" S pair1-A`。每组独立目录，交替 AB、BA、AB。离线复核用 `node tools/team/trial-audit.mjs "$V5_COPY" pair1 AB`。缺失用量、隔离或人工审核不得正式排名。禁止通过补填记录获取有效分。

回退时停止接新单，排空或显式取消在途任务，保留工作区、任务数据和证据。改回 legacy 并关闭分级，重载后从任务中心核对已发布版本和待办。不要清理用户工程或自动恢复冲突文件。
