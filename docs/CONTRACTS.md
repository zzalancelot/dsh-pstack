# 通信契约

shared/contracts.mjs 和 shared/models.mjs 从 src/shared 生成。浏览器以同源身份访问 /api/dsh-pstack，宿主同时挂载 /dsh-pstack 和带 /api 的前缀，均要求认证。POST task-mode 需要 session（1 到 128 位字母、数字、下划线或短横线，首位字母或数字）和布尔 enabled。成功返回 ok、session、taskMode。400 输入错误，404 未知会话，409 状态冲突，413 超限，503 服务不可用。失败保留 reason，不能据此改变本地授权。

GET goals 读取指定会话。POST goals 需要 x-pstack-action 为 task-center，拒绝跨站和同站非同源来源，最多 64000 字节。原生审批的用户身份、需求修订和实际写权限由宿主核验。配置保存以 revision 在 ConfigEditor 锁内比较，保留旧键。

原生模型按首个斜杠拆分厂商和模型，其后斜杠属于模型。池内 @ 后为推理等级。角色、池使用 cli:id，评审使用 verificationCli 的裸 id。客户端不得把可选路由解释为授权。

工具返回 JSON 值，不允许非有限数、函数或缺失数组元素。委派必须先通过父会话权限与 binding 解析，再调用原生 pstack_delegate。子任务说明和证据是数据，独立评审只接受结构化 verdict、summary 和 findings，最终有效性还取决于指纹、评审身份与证据。
