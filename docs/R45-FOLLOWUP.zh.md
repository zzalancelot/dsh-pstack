# R45.1–R45.4 独立验收修复

基线为 2f8e344。仅导出 r45 时叠加本轮宿主改动，旧 R37 及默认安装保持原样。R45 新清单指纹为 670a872f66bf81099c11b4430959772f31cca321560c5af6e6a035acbb4a72f8。旧清单 93af6330… 对应 2f8e344，不作为当前样本。回退时停用该隔离实例，保留未决写入供人工核查。从旧提交的只读归档在独立目录复建旧版本，不复用审批、工作区或未完成的工具调用。

## 直接复验

在仓库根目录使用 Node v24.22.3 和本机安装的 macOS DSH。自检无付费入口。沙箱预检需要本机允许嵌套隔离。全量检查在临时 DSH 配置中启动桌面测试。

```sh
out=$(mktemp -d)
node --test tools/team/r45.test.mjs tools/team/todo45-*.test.mjs
node tools/team/r44.mjs --final
node tools/team/r45.mjs
node tools/team/r8-check.mjs "$out" --r36 --desktop --write-options
```

若原始独立验收文件仍在本机，可直接复核未修改的七项断言。临时副本只供一次使用。

```sh
out=$(mktemp -d)
node tools/team/r-edition.mjs "$out/runtime" r45 >"$out/build"
file="$out/runtime/scripts/workspace-tasks.test.mjs"
cat /private/tmp/accept45.PmKYTv60/independent.mjs >>"$file"
node --expose-internals --test --test-name-pattern='^accept45' "$file"
ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' --expose-internals --test --test-name-pattern='^accept45' "$file"
```

## 行为及证据

- R45.1 以授权时快照为起点，仅沿工作区内已封存的版本序列接续。比较前后摘要、文件标识和索引，保留旧快照。原生工具跨 Agent 交接需要该 Agent 对当前序列的成功读回执。原独立用例直接调用宿主服务，其文件读取由测试自行完成。另测原生派发参数下无读回执返回 reread。看板区分 scope、grant、history 和 queue，切换 x 到 z 不再将 x 计为当前租约。
- R45.2 修订时旧协作者停留在旧版本。新负责人必须显式申请帮助。简报携带负责人、协作动作和等待结果，失败附任务与原因。已失败任务可指定 taskId、新 key 重新申请，按新任务审批，限制两次。拒绝、BLOCKED、重派、旧版本迟到报告和取消负责人均有宿主用例。
- R45.3 仅在实际排队时释放对应模型预算位。符合条件的根会话让出任务槽，内部 Agent 不让出整个父任务。原生工具调用在进程内等待事件，恢复时重查任务、模型外的调度和写入容量。协调器仍有原有生命周期巡检。文件等待不发起轮询，也不因超时偷锁。测试通过真实 pre-step、预算事件和调度器注入两个席位，未发送模型请求。
- 等待记录与任务一起原子落盘。服务重建后不恢复旧 Promise 或盲重放。仅对版本和身份仍有效且已确认空闲的会话重新排队，重新读取并生成。未决写或不明宿主状态保持隔离。100 个待审批 Todo 在真实存储中卸载再加载，核对顺序、审批与事件序号。中途失联另有故障注入。没有验证跨进程并行写同一工作区。系统不保证永久失联的写入自动解除。
- R45.4 每次输入按时序绑定运行、组别、构建、原文、发送和回执时间、产物及用量。摘要用于一致性核对，不能替代独立来源认证。任一组缺证据、重复回执、时序倒置、用量对不上、超过预算或隔离目录复用时整组失效。原 check-plan 脚本本身不含新版时间、计量和构建信息，其 base 也会被拒绝。当前清单另有有效结构的正例和仅修改 elapsed 或 receipt 的负例。
- 预演每组用独立目录和宿主服务，虚拟 600 秒，11 次投递。单体使用单个共享工作区任务模拟 Standard，旧、新 Full 走各自导出的派发、审批、改版、暂停及撤销。模型动作、审批答复和 closeout 为脚本。只有 Todo 组观察到真实的同文件等待、重读、协作和 join。子进程对可信预演工程运行外部 8 项检查及工程 2 项测试。不得用该直接执行入口审计不可信产物。未验证实时时钟、外部模型或线上扣费。
- 预演首行输出目录。查看 series.json、每组 manifest.json、evidence/simulation.json、audit.json、host.log、oracle.log 和 project.log。每组 110 个合成计量单位，不能作为 Token、价格或实际业务成绩。预演强制模拟标记，缺人工复核及真实竞争证据的组不能放行。

## 正式运行前

本轮仅授权离线。若后续需要真实 1017 三组各一次，每组最长 600 秒，合计最长 30 分钟。先核实价格、Token 总上限和逐任务审批授权，接入受控计量、独立审核和隔离执行。没有这些信息无法给出可信金额。预算不足时禁止下一次请求，用量缺失、超时、越权、未决写入、撤销重放和遥测中断立即停止，不追加重跑。
