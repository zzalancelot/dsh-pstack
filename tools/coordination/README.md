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
