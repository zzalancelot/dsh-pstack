# Full 常驻团队试用

这是实验功能，默认关闭。通过宿主插件配置中的 persistentTeam 选择模式，重载插件后在 Full 父会话中使用。范围是当前工作目录和父会话。同名成员在另一个父会话里没有共享身份。

| 配置值 | 工程单行为 |
|---|---|
| `off` | 普通 Full。保留已有成员和待办，不再领取新的成员任务 |
| `lite` | 常驻调度，沿用 Full 能力策略。明确需要 Standard 时逐单申请 |
| `standard` | 可写工程单先申请 Standard。只读任务保留轻量路径，验收另开只读会话 |

示例配置写在已有 skill-pstack 的 config 下。

```yaml
defaultTaskMode: full
persistentTeam: lite
taskConcurrency: 3
```

使用 `/pstack` 启动。可先要求 A 实现模块并补正反例，B 独立制作使用说明。在 A 工作时继续给 A 派单，再指定其中一单优先。任务中心显示负责人、修订、队列位置和交付历史。已提交表示该成员的局部结果，需等集成验收通过才能作为已验证输入。普通进度不会让父模型再写一条总结。同一轮内同一状态查询只读一次快照，忽略等待时长，重复查询会被拒绝。需要人判断时仍通过宿主审批或父会话处理。

## 派单契约

Primary 使用 `pstack_task_parallel`。单人同样适用。每个数组项都要有批内唯一的 id 和明确的 prompt。可用 criteria 说明验收条件。memberId 是稳定负责人，省略时沿用 id。一个成员承担多项独立结果时请使用不同的 id 和相同的 memberId。

```json
{
  "tasks": [
    {"id":"implement","memberId":"A","prompt":"按需求实现并补测","outputFile":"src/value.mjs"},
    {"id":"example","memberId":"B","prompt":"给出使用样例并核验","outputFile":"example.md"}
  ]
}
```

- `priority` 是 -10 至 10 的整数，同级按入队序号，每等待五分钟提升一级。对未启动任务用 `pstack_task_control` 的 priority 动作调整。不会抢占正在写入的上下文。需要让权时先完成检查点并确认无写入，再用现有暂停、释放、恢复或取消控制。显式暂停后，宿主确认会话空闲且写权和资源已释放，成员才可承接另一单。原单需显式恢复，恢复时重新检查会话归属。
- 同批依赖使用 dependencies 和较早的局部 id。跨需求使用 upstream 和先前已有的 taskId，限同一团队已声明 outputFile 的产物。成员收到文件、修订和摘要引用。改版、撤销、重试或摘要变化会阻止旧引用继续交付。重新派发时选用新引用。没有文件版本的消息不能解锁验收。
- `requiredMode: "standard"` 只发起本任务审批。拒绝会阻塞该尝试。升级不会扩大写入范围、解除只读或允许递归创建团队。修改、重试和修复需要各自的授权。
- 宿主按任务记录恢复队列。同一父会话的请求 ID 可用时会去重。会话必须空闲、归属匹配、权限相容才能复用。上一单失败或会话不可用时换代。新单须重新登记范围、读取最新文件。启动状态不明时先核对宿主会话，无法确认的尝试保留失败记录供重试。
- 使用同一父会话重新打开工作区。插件不保证 DSH 退出后后台运行。任务中心可查看未决授权、检查、文件摘要和失败原因。磁盘记录位于 `.pstack/workspace-tasks/`，不要手改会话或授权字段。

## 共享队列与弹性成员

在常驻模式中，明确指定负责人且不允许替换时，填写 memberId 和 `reassignable: false`。允许空闲成员代接时填 `reassignable: true`。领取与 starting 状态一起落盘。已有会话、已领取、已注册计划、持权、检查点与指定复用的任务不会迁移。任务的 pool 保存偏好、声明的输入与输出以及领取时刻。真正的写权仍须先登记实施计划并通过冲突检查。

受控试用可在 Full 配置中启用下面的参数。每个目录和父会话分别管理人员，插件实例内共享子会话模型步骤和检查并发。

```yaml
defaultTaskMode: full
persistentTeam: standard
teamElastic: true
teamMinWorkers: 0
teamMaxWorkers: 8
teamIdleSeconds: 300
teamGovernance: true
teamModels: 4
teamWriters: 3
teamChecks: 2
```

- teamElastic 默认关闭，只对 standard 生效。启用后自动开启资源治理。不指定 memberId 的普通独立任务默认进入共享池。优先考虑空闲偏好成员、关联上游和空闲会话，每次调度最多激活一个新成员或休眠成员。模型步骤饱和或遇到限流信号时停止扩容。
- teamMinWorkers 可选 0 或 1，指保留的活跃或温热身份下限。默认五分钟空闲后标记休眠，不预热模型，不删除宿主历史。再次领取时仍需检查会话所有权和权限。不会要求宿主释放其内部缓存。
- teamMaxWorkers 是每个父会话的工程执行上限，独立验收另计。taskConcurrency 仍会限制包括验收在内的总任务槽位。teamModels 限制 Full 直属任务从模型步骤获准到回复或步骤结束的在途数量，Primary 不排这条队。teamWriters 限制同工作目录的写入授权，teamChecks 限制经 pstack_check 的检查。审批前不启动要求 Standard 的成员。持有检查点的任务不会自动释放既有写权。
- 限流按宿主报错信号对后续模型步骤退避 1 至 30 秒，成功后恢复。无法控制宿主内部重试、其他插件进程、外部 CLI 或未经过以上入口的模型与构建。上述限制不构成供应商费用上限。
- 可信宿主可在进程内向 Node diagnostics_channel 的 `pstack.capacity.resize` 发送 workers、models、writers、checks 正整数，范围为 1 至启动配置上限，作用于当前进程订阅的实例。只调整新准入，在途自然排空。重载后恢复配置。此入口不注册为模型工具。
- 任务中心读取持久化状态。外部修改由下次调度或复核发现，旧产物与依赖链将失效。修改内容仍保留在磁盘，需重新派单或重试。

## 回退

先查看在途任务及文件持有情况，等待当前安全步骤完成或经确认暂停、取消。若只停止弹性扩容，可先关闭 teamElastic，保持 standard。完全回退时同时关闭 teamElastic、teamGovernance，设置 persistentTeam 为 off 并重新加载宿主，回到普通 Full。检查任务中心，确认待办仍在。要继续原队列，在同一父会话恢复 lite 或 standard。切换团队策略不会追溯改变已接单的授权。取消保留已写入内容，需核查差异，不会自动覆盖工作区。不要在仍有未完成任务时降级到不识别成员字段的旧插件。

## 验证边界

本机实验工具见 [接入说明](../tools/team/README.md)。线上是否默认启用取决于有效交付、干预、用量与安全门槛。本次结果只用于排障。宿主审批占用输入框的精确时长、跨进程强制中断后的所有在途写入和外部进程竞争仍需独立验证。
