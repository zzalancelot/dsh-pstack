# 通信契约

shared/contracts.mjs 和 shared/models.mjs 从 src/shared 生成。浏览器以同源身份访问 /api/dsh-pstack，宿主同时挂载 /dsh-pstack 和带 /api 的前缀，均要求认证。POST task-mode 需要 session（1 到 128 位字母、数字、下划线或短横线，首位字母或数字）和布尔 enabled。成功返回 ok、session、taskMode。400 输入错误，404 未知会话，409 状态冲突，413 超限，503 服务不可用。失败保留 reason，不能据此改变本地授权。

GET `mode?session=…` 的 `mode` 保留原来的 `on`、`off` 和空字符串。展示字段 `sessionMode` 取 `normal`、`lite`、`standard` 或 `full`。只有用户在同一会话中明确启用后又主动退出才显示 `lite`，此时 `mode` 为 `off`。保存的 `taskMode` 不会自动重新启用协作。

GET goals 读取指定会话。POST goals 需要 x-pstack-action 为 task-center，拒绝跨站和同站非同源来源，最多 64000 字节。原生审批的用户身份、需求修订和实际写权限由宿主核验。配置保存以 revision 在 ConfigEditor 锁内比较，保留旧键。

原生模型按首个斜杠拆分厂商和模型，其后斜杠属于模型。池内 @ 后为推理等级。角色、池使用 cli:id，评审使用 verificationCli 的裸 id。客户端不得把可选路由解释为授权。

工具返回 JSON 值，不允许非有限数、函数或缺失数组元素。委派必须先通过父会话权限与 binding 解析，再调用原生 pstack_delegate。子任务说明和证据是数据，独立评审只接受结构化 verdict、summary 和 findings，最终有效性还取决于指纹、评审身份与证据。

## 路由与消息归属

| 路径或事件 | 处理规则 |
| --- | --- |
| config、models、efforts、cli-check、health、recommend | settings-route 负责路由，settings-save 校验并写入。推荐只生成候选草稿，迟到结果不能覆盖用户编辑。原生路由与 CLI 按用途验证，授权仍取宿主实时策略。 |
| mode、task-mode、goals | 前端按当前 session 关联响应。目标操作还核对 goalId、revision 和动作结果。stop-all 返回 paused 数组，只有暂停需求时前端禁用重复请求。 |
| collaboration、collaboration/select、audit | 只查询指定会话和分组。用户选择必须匹配当前组及实际参与者。重放展示事件不能代替任务验证或授权。 |
| usage、runs、runs/clear | 分别按会话和账本记录聚合，详情缺失时保留未知值。清除账本需要显式确认。 |
| capabilities、skills、optimize-workers、actions、actions/run | 能力列表和操作显示不授予新权限。由宿主验证会话、动作、工作区与当前权限。 |
| pstack_task_create、pstack_route、pstack_work、pstack_check | 父会话可用 followUpOf 指明关联 Goal（last 或 G-编号），独立需求提交空对象。宿主转交用户原文，校验归属与空闲状态后优先复用同一工作会话。默认单任务直接使用获准的 DSH 工具，含 Bash。正常回复记为 answered（L0），不生成 PASS。显式 managed=true、验收下限或严格权限策略保留 pstack_route。受管工作会话按 assignment 申报计划、文件范围、依赖与证据。超出任务区间的事件不能作为当前工作证明。 |
| pstack_resource、pstack_verify、pstack_closeout | 资源按租约标识释放，验证以当前报告版本及源码绑定，最终交付独立核对。 |

`src/shared` 维护通用契约、模型身份与账本。各端还保留专属输入校验及兼容投影，如客户端任务摘要和宿主完整任务树。新增字段应允许旧读取方忽略，新增枚举值先定义拒绝或降级策略。HTTP 错误保留原有状态码、reason 和业务错误前缀。处理可重试错误时重新读取当前版本，不把异常当作允许、成功或空闲。
