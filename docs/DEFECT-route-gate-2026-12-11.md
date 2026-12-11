# 缺陷报告：路由门把合法调用判成「未授权」，编码角色从不真正派工

> 历史调查记录 / Historical investigation. 原始假设与后续修复核验一并保留；当前行为见[使用指南](GUIDE.zh.md)，实现约定见[开发说明](DEVELOPMENT.md)。[返回文档目录](README.md)。


- 目标仓库：`/Users/zhaozian/code/dsh-plugin/dsh-pstack`（版本 `0.58.1`，Node ≥ 20）
- 报告日期：2026-12-11
- 审计者：在 `LarkInvoiceAssistant` 项目里跑 `/pstack` 的会话（`session-c4dbf6d1-6dfa-4b64-8982-da851cbe0875`）
- 受众：接下这份文档的编码 Agent
- 复现成本：不需要飞书、不需要网络，全部是本地会话日志 + 单元测试

---

## 修复核验（0.59.0）

以下结论来自本仓库代码、已安装的 DSH 原生实现和本地回归测试；原始会话统计与触发词因果推断未重新审计。下文保留原报告供追溯。

- **D1/D2：已修复错误归因，但报告对原生接口的假设不成立。** 当前安装宿主的 `requestedAgentOptions` 明确要求 `provider` 与 `model` 一起提供；工具参数在策略钩子之前已冻结。因此不能只补白名单比较、然后放行原始 model-only 调用。现在缺字段、空字段、单独 effort 都返回 `usage`，提示使用预检的完整 `invocation`，工具错误回调也不会再把它记成 `routing`。完整路由仍严格检查白名单。对应报告的 model-only → allow 验收项改为：model-only → 可操作的参数提示；完整且授权的参数 → allow；完整但未授权 → deny。原生宿主回归直接验证这项接口约束。
- **D3：已修改评审模板并暴露拒绝结果。** `interrogate` 对所有提供方使用缺陷、不变量和可运行反例的任务说明；`arena` 移除了只传模型名和静默替换的旧指引。子代理 `turn/end` 的内容策略错误会记成可读的失败分支，不自动改写重试。单次 `cyber_policy` 不能证明由哪些词造成，也无法保证新模板永不被拒绝；未执行付费在线策略实验。
- **D4：已增加真实观测。** 仅已登记子代理的实际 assistant 来源可置 `spawnVerified=true`，附首次时间、子会话和 run id。父代理输出、目录和预检成功均不算。会话观测跨任务保留，但当前任务的参与/写入证据单独重置；插件重载或会话释放后观测清空。
- **D5：采用方案 B 并完善。** 继续使用原生委派，不增加自动派工工具。编码角色必须有当前任务的成功源码变更证据，只有只读参与仍为 `NOT_VERIFIED`，原因明确写“编码路由未参与”。选中评审角色不会覆盖编码义务；补派工实施后可恢复通过。文件和 shell 工具以调用前后项目指纹核验；并发或无法观测时不冒认归属，须明确替代说明。

回归覆盖：参数提示与白名单分离、原生接口约束、首次派工观测、任务切换与过期子代理、只读参与、真实写入、仓库外写入、失败/并发命令、上游拒绝，以及补派工后的收尾恢复。测试代码见 `scripts/runtime.test.mjs`。

---

## TL;DR

1. **合法调用被误拒**：`subagent(model: "deepseek-v4-pro")`（只给 model、省略 provider）在「该路由已在白名单里」的会话中被拒，拒绝理由写的是「被当前会话授权阻止」。真实原因是拒绝逻辑把路由拼成了 `"/deepseek-v4-pro"`（provider 为空），字符串和白名单对不上。`lib/session-runtime.mjs:198-205`。
2. **拒绝理由错误归因**：这条误拒被记成 `routing` issue，`pstack_closeout` 因此报 `NOT_VERIFIED` 并输出「配置的编码绑定没有已记录的实际参与证据」，把「参数没写全」说成「未授权」。
3. **编码角色只是建议**：`preflight` 算出 `roles` / `pools` / `selected` 之后，插件不会、也无法触发一次派工。父代理自己动手写文件即可，配置成 `openai/gpt-6.1-sol` 的编码角色永远不参与——本仓库 119 次文件写入动作，0 次来自 gpt-6.1-sol。

---

## 证据

### E1 只给 model 的调用被误拒（P0 的直接证据）

会话 `session-c4dbf6d1-…`，2026-12-11 15:5x 与 16:2x 两次：

```json
// tool/call 实际参数（日志原文）
{"description": "复审四个残留风险", "model": "deepseek-v4-pro", "name": "adversary3", "prompt": "..."}

// tool/result
"Error: pstack: /deepseek-v4-pro 被当前会话授权阻止。配置存在不等于可调用；禁止静默继承父模型。"
```

同一会话同一时刻的 `pstack_preflight` 输出：

```json
"authorization":{"known":true,"routes":["openai/gpt-6.1-sol","deepseek-official/deepseek-flash","deepseek-official/deepseek-v4-pro"],"reason":"recorded session allowlist"}
```

即：**路由在白名单里，调用却被说成「未授权」。**

### E2 对照：显式给全 provider 的同一路由正常放行

同会话早前一次调用带了 `provider:"deepseek-official", model:"deepseek-v4-pro"`，子会话 `e4262c79-…` 正常创建并跑完评审（`subagent/descriptor` 里 `agentProvider=deepseek-official, agentModel=deepseek-v4-pro`）。

### E3 模型本身能写：16:38 的对照实验

同一会话、同一条 openai 路由，中性措辞 brief + 明确允许写文件：

```
/tmp/gpt_write_probe.txt  (57 字节)
line1: probe-ok
line2: written by gpt-6.1-sol
line3: done
```

子代理回报 `Write succeeded`。所以「gpt-6.1-sol 不会写 / 不能写」不成立，问题在派工与路由门。

### E4 唯一一次带安全措辞的 gpt 任务被上游内容策略拒掉

子会话 `362394be-…`（15:08，`agentProvider=openai, agentModel=gpt-6.1-sol`）：

```
turn/end reason = {"kind":"error","error":{"message":"cyber_policy: This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request. ..."}}
```

该轮 0 工具产出、0 写入。触发词是 brief 里的 `adversarial / attack / break`。

### E5 编码角色从未参与：写入统计

按会话日志里 `tool/call` 统计写入动作（`write`/`edit`/`apply_patch` 指向仓库路径，加上 bash 里的 heredoc / `cat >>` / `sed -i`）：

| 会话 | 时间 | 轮数 | 仓库写入 | 实际模型 |
|---|---|---|---|---|
| `session-d233f836` | 12:04 | 8 | 27 | deepseek-flash |
| `c2276deb`（子代理） | 12:51 | 1 | 3 | deepseek-flash |
| `session-c4dbf6d1` | 15:00 | 6 | 84 | deepseek-flash |
| `5c247da6` / `5108b06f` | 14:23 / 14:47 | 各 1 | 0 | deepseek-v4-pro（只读） |
| `3382a8d1` / `75768183` / `40f069eb` | 14:28–14:47 | 各 1 | 0 | gpt-6.1-sol（只读 brief） |
| `362394be` | 15:08 | 1 | 0 | gpt-6.1-sol（被 cyber_policy 拒） |

请求数合计：`deepseek-flash 25`、`gpt-6.1-sol 5`、`deepseek-v4-pro 4`。
写入数说明：`write`/`edit`/`apply_patch` 之外还包含 bash 内的 heredoc、`cat >>`、`sed -i`，按命令里出现仓库路径计一次；仓库全部写入动作合计 119 次，模型维度只有 `deepseek-flash`。

---

## 缺陷清单

### D1 [P0] 路由门不补父 provider，合法调用被判未授权

**位置**：`lib/session-runtime.mjs:195-205`

```js
ctx.on('tools/pre-execute', async (exec, next) => {
  ...
  if (args.provider || args.model) {
    const authorization = sessionAuthorization(exec.agent)
    const route = `${args.provider ?? ''}/${args.model ?? ''}`
    if (!authorization.known || !authorization.routes.includes(route)) { ... deny ... }
```

**根因**：`subagent` 工具的 schema 允许只给 `model`（provider 省略即沿用父 provider）；此处直接把 `undefined` 拼进路由字符串，得到 `"/deepseek-v4-pro"`，再做白名单比较，必然不命中。

**最小修复**：解析 provider 时回落到父会话配置，再拼路由；同时把「拼不出路由」和「路由未授权」区分开。

```js
const parent = exec.agent.session.requestHeader?.()?.config ?? exec.agent.options
const provider = args.provider ?? (args.model ? parent?.provider : undefined)
const route = `${provider ?? ''}/${args.model ?? ''}`
```

父 provider 取不到时不要 deny 成「未授权」，返回可执行的错误（见 D3）。

**验收测试**（加到 `scripts/runtime.test.mjs`，沿用现有 `fixture(t)` / `f.before(args)`）：

```js
test('a model-only spawn resolves the parent provider instead of denying an authorized route', async t => {
  const f = await fixture(t)
  f.parent.append('subagent/model-selection-policy', {
    allowedModels: [{ provider: 'deepseek', model: 'flash' }, { provider: 'deepseek', model: 'pro' }],
  })
  assert.equal((await f.before({ model: 'pro' })).kind, 'allow')
  assert.equal((await f.before({ model: 'nope' })).kind, 'deny') // 白名单仍然有效
})
```

### D2 [P1] 拒绝文案与 issue 归类把「参数不完整」说成「授权阻止」

**位置**：`lib/session-runtime.mjs:200-204`（文案与 `issue(..., 'routing', reason, route)`）、`lib/session-runtime.mjs:211`（另一条 deny）

**后果**：`pstack_closeout` 把这条记成 routing 失败，输出「配置的编码绑定没有已记录的实际参与证据」，用户据此以为模型没授权，实际是调用参数少了一个字段。本次会话的 `NOT_VERIFIED` 就有这一条。

**最小修复**：deny 分为三种，文案与 issue kind 分开：

| 情形 | 文案 | issue kind |
|---|---|---|
| 路由拼不出来 | `pstack: 只给了 model，无法确定 provider；请补 provider 或先在 preflight 里选路由` | `usage`（不计入 routing 降级） |
| 路由不在白名单 | 保持现状「被当前会话授权阻止」 | `routing` |
| 白名单未知 | 保持现状 | `routing` |

**验收测试**：`f.before({ model: 'pro' })` 之前（未修复前）必须能断言「reason 包含 `provider`」且 `runtime.query('parent').issues` 里没有 `kind==='routing'`。

> 注意：D1 修好后，这条路径基本不会再触发；但 provider 与 model 都对不上的场景仍需要清晰文案。

### D3 [P1] 对抗类 brief 触发 OpenAI 内容策略，整个子任务变成 error

**证据**：E4。`/interrogate`、`/arena` 一类分支默认用「adversary / attack / break」措辞，一旦角色路由是 `openai/*`，上游 classifier 会整轮拒绝，子会话直接 `turn/end reason=error`，既不产出也不报可读原因。

**最小修复（二选一，建议都做）**：

1. 按路由生成 brief：`openai/*` 路由用中性动词（`review for defects`、`verify the invariant`、`find counterexamples`），其它路由保持现有措辞。
2. 在 `worker.md` 模板旁加一份「高风险词表」检查，派工前扫一遍 brief；命中就替换并记录一行日志。

**验收测试**：新增 `scripts/worker-brief.test.mjs`：

```js
test('openai routes never receive security-flavoured interrogation wording', () => {
  const brief = interrogationBrief({ route: 'openai/gpt-6.1-sol', target: 'src/x.mjs' })
  assert.doesNotMatch(brief, /adversar|attack|exploit|breach|bypass/i)
  assert.match(brief, /defect|counterexample|invariant/i)
})
```

### D4 [P2] `spawnVerified` 恒为 false，可观测性字段没有信息量

**位置**：`lib/session-runtime.mjs:35`，全仓库仅此一处赋值，且硬编码 `false`。

**后果**：即使子会话真的跑过某路由（插件已经在 `session-runtime.mjs:169` 用 `assistant/message` 的 `source.provider/model` 记录了 `usage`），preflight 仍报告 `spawnVerified: false`；「配置即执行」与「配置未执行」在输出上无法区分，只能靠人翻日志。

**最小修复**：用已记录的 `child` + `usage` 数据推导：某路由在**本会话**有过子会话 usage 记录 → `spawnVerified: true`，并附上首次观测时间；否则 `false` 且文案写「本会话尚未观测到该路由的派工」。

**验收测试**：现有用例 `actualRoutes` 已经模拟过 `f.emit('subagent/start', …)` + `child.append('assistant/message', …)`，在其后调 `preflightSession` 断言对应角色 `spawnVerified === true`。

### D5 [P3 / 设计问题，非 bug] 角色路由不会驱动派工，父代理可以整轮自己写

**事实**：`preflightSession` 只把 `roles` / `pools` / `selected` 算出来写进注入文本（`lib/session-runtime.mjs:50-56`），插件没有任何地方调用 `subagent`。`/pstack` 模式下父代理完全可以自己写完整个仓库——本次 102 次写入全在父路由 `deepseek-flash` 上。

**这不是代码错误，是产品选择**。本次 119 次写入全在父路由上，正说明这条链路的默认结局：配置写了谁，没有任何机制保证谁真的动手。若要让「编码角色」名副其实，需要二选一：

- **A. 提供 `pstack_delegate(role, brief)` 工具**：内部按 preflight 解析出的 `invocation` 调 `subagent`，并强制要求父代理 review 子代理的 diff。
- **B. 保持建议制，但把降级做成硬约束**：`closeout` 在「发生仓库写入 + 配置的编码路由零参与」时直接 `NOT_VERIFIED`，并要求 `fallbackReason`（现在这一步已经部分存在，但会被 D2 的误报污染）。

**验收**：若选 A，需要一条集成测试：`pstack_delegate('feature-refactoring', 'change X')` 产生的子会话 `subagent/descriptor.agentModel` 等于该角色解析出的模型；若选 B，需要一条测试：父会话自己写完仓库且未派工 → closeout `NOT_VERIFIED` 且 reason 明确说「编码路由未参与」。

---

## 修复顺序

1. **D1 + D2**（同一次改动）：路由解析 + 文案分离。这两条是「合法调用被误拒」的唯一原因，先修它，否则任何多模型编排都跑不起来。
2. **D4**：让「有没有真的执行」可观测，后续所有编排判断都依赖它。
3. **D3**：避免 openai 路由下的对抗任务整轮报废。
4. **D5**：产品决定，单独一个 PR。

## 验收清单（交给编码 Agent 的自检）

```bash
cd /Users/zhaozian/code/dsh-plugin/dsh-pstack
npm test          # node --test scripts/*.test.mjs，全部通过
npm run check     # assets / links / decisions / client / 单测
```

- [ ] `f.before({ model: 'pro' })` 在 `deepseek/pro` 已授权时返回 `allow`
- [ ] 同一用例里 `{ model: 'nope' }` 仍返回 `deny`
- [ ] 拒绝理由能区分「缺 provider」与「不在白名单」，且只有后者产生 `routing` issue
- [ ] 有子会话 usage 记录时 `spawnVerified === true`，无记录时 `false` 且文案可读
- [ ] openai 路由的 interrogate brief 不含 `adversar|attack|exploit|breach|bypass`
- [ ] `npm run check` 全绿（含 `check-decisions`）

## 不要做的事

- **不要把 D1 修成「只给 model 就一律放行」**。白名单校验必须保留，修的是 provider 的缺省解析。
- **不要为了绕过 cyber_policy 去改写上游模型**。这是内容策略，不是路由问题；只能改 brief 措辞。
- **不要把 `spawnVerified` 改成无条件 true**。它要证明的是「本会话真的派过工」，不是「配置里有」。
- **不要动 `LarkInvoiceAssistant`**：本次缺陷全部在插件侧，发票项目的 125 个测试与此无关。

## 附录：复现命令

```bash
# 1) 会话日志里的模型路由与工具调用
zstd -dc ~/.dsh/sessions/--Users-zhaozian-code-WorkCode-ThunderStone-LarkInvoiceAssistant--/*/session.v4.jsonl.zstd \
  | grep -o '"provider":"[^"]*","model":"[^"]*"' | sort | uniq -c

# 2) 误拒原文
zstd -dc ~/.dsh/sessions/--Users-zhaozian-code-WorkCode-ThunderStone-LarkInvoiceAssistant--/session-c4dbf6d1-*/session.v4.jsonl.zstd \
  | grep -o 'pstack: /[a-z0-9.-]* 被当前会话授权阻止[^"]*'

# 3) cyber_policy 原文
zstd -dc ~/.dsh/sessions/--Users-zhaozian-code-WorkCode-ThunderStone-LarkInvoiceAssistant--/362394be-*/session.v4.jsonl.zstd \
  | grep -o 'cyber_policy[^"]\{0,160\}'

# 4) 能力对照实验（成功后应存在该文件）
ls -l /tmp/gpt_write_probe.txt && cat /tmp/gpt_write_probe.txt
```

受影响会话（便于回放）：
`session-c4dbf6d1-6dfa-4b64-8982-da851cbe0875`、`362394be-f34a-48d2-a481-427038ee842b`、`e4262c79-ba6b-4c8d-9ecf-3f7090ccfcf5`、`session-d233f836-e3b1-4c49-96b4-a9c3ba546fb6`。
