# Full 多轮并发验收

每个用例使用独立的工作目录、DSH_HOME 和单个 CLI 子进程。将本目录的 observer.mjs 注册为该临时 DSH 配置中的插件。不要在日常配置中加载它，插件会保持宿主存活，直到运行器发送结束消息。使用支持 sessionController 和 subagents 的 DSH 版本。模型凭据、题库、评分规则和执行记录都保留在仓库外。

运行器启动 CLI 并消费它的标准输出和错误流。第一次提问通过标准输入发送，之后由观察器向同一父会话排队发送用户消息。每次收到答复后，先保存工作区快照和 .pstack/workspace-tasks 下对应的任务树，再从真实答复派生下一轮。以下代码使用调用方提供的 child、home、题库适配器和快照函数。

```js
import { connect } from './driver.mjs'
import { assessStage } from './stages.mjs'

const session = connect(home, child)
const turns = []
try {
  for (const policy of policies) {
    const prompt = derive(turns)
    const start = Date.now()
    const answer = await session.ask((turns.length ? '' : '/pstack ') + prompt)
    const turn = { ...answer, prompt, start, end: Date.now() }
    const tree = await snapshot(answer.session)
    const review = assessStage(tree, turn, policy)
    turns.push({ ...turn, ...review })
  }
} finally {
  session.finish()
}
```

- 每轮单独声明验收条件。parallel 要求有有效工具步骤重叠，pair 可指定两个实际任务编号。peak 检查执行槽峰值，queued 检查任务是否真实排过队。
- tasks 按任务编号指定 status、checkpoint、hold 文件、waitFor 持有者、released、failedCheck 退出码。需要验收通过的 Goal 编号列入 verified。最后一轮可用 settled 检查残留任务。保留中间状态的回合无需提前通过整体验收。
- work 是有成功工具结果的步骤区间，含该步骤模型处理时间。occupancy 是启动、运行、等待宿主输入和取消时的执行槽占用。两者都使用毫秒，分别计算峰值和至少两个独立执行者重叠的区间并集。
- gaps 为空仅表示状态条件通过。还要对照原题核验实际文件内容、测试输出和回答，再交给题库的评分器。缺失证据不能判通过。遇到审批、宿主异常或模型中断时保留现场并记录原因。

## 独立工作副本试用

只在可信的本地 Git 仓库根目录运行。默认共享。需要同文件观察、交接写权或共享进程状态时继续在原目录中运行。独立构建用 build，互不依赖的候选方案用 candidate。操作人确认工作相互独立、仓库干净且没有其他进程在写入后，显式创建副本。

```sh
node tools/coordination/worktree.mjs prepare candidate --independent
```

在返回的 path 内打开新的 DSH 工程或执行独立构建。副本使用分离的 HEAD，不会带入未跟踪的依赖和本地配置。每个候选方案独立创建，不把旧会话移到新目录。Worker 仍使用原权限。副本与主仓库共享 Git 对象库，不提供安全沙箱。不要在副本中暂存或提交。

完成后停止副本和主目录的写入，从原仓库检查补丁和摘要。将下面的 COPY 和 DIGEST 替换为实际路径和已审阅的摘要。最后的命令由本地操作人指定，在主目录执行，应使用可信、不会修改交付文件的验收命令。

```sh
node tools/coordination/worktree.mjs inspect "$COPY"
node tools/coordination/worktree.mjs integrate "$COPY" "$DIGEST" -- npm run check
```

主目录的 HEAD、未交付改动、摘要或补丁预检不符合要求时停止。差异覆盖 Git 跟踪内容和未忽略的新文件，排除副本中新建的 .pstack 状态。忽略文件、外部进程和服务状态不在验收范围内。子模块、过滤器、稀疏检出、新增符号链接等情况受限。集成在主目录留下未暂存修改。验收失败或内容在验收期间变化时不自动回滚，人工核对两个目录。副本始终保留，确认已交付后再按 Git 的工作树管理流程清理。没有改动的构建只需在副本运行检查，不执行集成。该工具不会给任务中心写入 PASS。
