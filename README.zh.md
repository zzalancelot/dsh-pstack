# DSH pstack

<p align="center">
  <a href="README.md">English</a> · <strong>中文</strong>
</p>

<p align="center">
  <a href="docs/README.md"><img src="https://img.shields.io/badge/%E6%96%87%E6%A1%A3%E4%B8%AD%E5%BF%83-1677BA?logo=googledocs&amp;logoColor=white" alt="文档中心"></a>
  <a href="docs/GUIDE.zh.md"><img src="https://img.shields.io/badge/%E4%BD%BF%E7%94%A8%E6%8C%87%E5%8D%97-536DFE?logo=readthedocs&amp;logoColor=white" alt="使用指南"></a>
  <a href="https://github.com/zzalancelot/dsh-pstack/issues"><img src="https://img.shields.io/badge/%E9%97%AE%E9%A2%98%E5%8F%8D%E9%A6%88-23845B?logo=github&amp;logoColor=white" alt="问题反馈"></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/ds-harness-pstack"><img src="https://img.shields.io/npm/v/ds-harness-pstack?logo=npm&amp;logoColor=white&amp;color=CB3837" alt="npm 最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF-MIT-1677BA" alt="MIT 许可证"></a>
  <a href="https://github.com/zzalancelot/dsh-pstack/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/zzalancelot/dsh-pstack/ci.yml?branch=main&amp;label=CI&amp;logo=githubactions&amp;logoColor=white" alt="持续集成状态"></a>
  <a href="https://www.npmjs.com/package/ds-harness-pstack"><img src="https://img.shields.io/npm/dm/ds-harness-pstack?color=20A77B&amp;label=%E6%9C%88%E4%B8%8B%E8%BD%BD%E9%87%8F" alt="npm 月下载量"></a>
</p>

DSH pstack 将 [Lauren Tan 的 pstack 工作方法](NOTICE)带到 DeepSeek Harness。你可以在一个会话中用 `/pstack` 排查缺陷、比较方案、评审修复结果。需求涉及多个模块时，父会话可以把工作分给独立会话，派单后继续接收新需求。

[安装](#安装) · [选择模式](#选择模式) · [多会话并行开发](#多会话并行开发) · [并发与审批](#并发与审批) · [运行账本](#运行账本) · [项目快捷动作](#项目快捷动作)

## 安装

在 DeepSeek Harness 中打开 **插件 → 添加插件**，输入以下 npm 包名和版本号。

```text
ds-harness-pstack@0.90.0
```

安装并启用插件，按宿主提示重启。在 **插件 → DSH pstack** 中配置模型，独立评审可选已配置的模型、Codex CLI 或 Cursor CLI。命令行安装与更新方式见[安装指南](docs/GUIDE.zh.md#安装)。

npm 包已包含可直接加载的 JavaScript，无需本地编译。仓库中的新功能可能尚未发布，试用源码版本请看[文档与开发](#文档与开发)。

## 选择模式

| 模式 | 如何进入 | 工作方式 |
| --- | --- | --- |
| **Standard** | 输入 `/pstack`，保持多会话模式关闭 | 在当前会话内按阶段组织 Agent 调研、开发和评审。 |
| **Full** | 父会话进入 `/pstack` 后，在输入框旁的状态菜单开启 **多会话任务模式** | 父会话在同一工作区派发任务，按风险和证据完整性选择[分级验收](docs/GUIDE.zh.md#full-分级验收)。 |
| **Lite** | 在同一会话中先提交 `/pstack` 或已配置的入口别名，再提交 `/pstack-off` | 从 Standard 或 Full 暂时退出多 Agent 协作，由当前 Agent 在原工作区直接处理简单任务。 |

**Lite 只适用于你直接操作的前台会话。** 从 Full 暂退时，后台并发任务继续执行，已有文件锁仍然生效。再次提交 `/pstack` 时按会话设置恢复 Standard 或 Full。

从未进入 pStack、只提交过 `/pstack-off`、仅由系统自动注入或仅在任务结束时自动退出的会话都不会显示 Lite。

### 开始任务

```text
/pstack 复现导出异常，交给编码角色修复，然后运行回归测试。
```

你可以为五个角色分别指定模型和推理强度，使用强、中、弱三档模型池，或选择 `inherit` 跟随当前会话模型。预检会检查模型路由是否可用。角色配置用于指导委派，配置后不会自动启动 Agent。调研 Agent 以只读方式工作。

## 多会话并行开发

**上一个需求还在开发，下一个需求已经可以开始了。**

开启 [Full 模式](docs/GUIDE.zh.md#多会话任务模式)，先把订单和库存交给父会话。

```text
把订单和库存模块分给两个独立会话，分别运行单元测试。
下单成功时库存只能扣减一次，下单失败时库存应保持不变。
最后运行集成测试，列出尚未验证的情况。
```

收到派单回执后，在同一个父会话里继续说「优化登录页面」。两个需求的进度可以在任务中心分别查看。下图中，后提交的登录页先通过了验收。

```mermaid
sequenceDiagram
    actor U as 用户
    participant P as 父会话
    participant S as 调度器
    participant A as 订单会话
    participant B as 库存会话
    participant C as 登录会话
    participant V as 独立验收

    U->>+P: ① 订单与库存
    P->>S: 拆分并派单
    P-->>-U: 已接单，可继续提交
    S->>+A: 开发订单模块
    S->>+B: 开发库存模块

    U->>+P: ② 优化登录页
    P->>S: 派发登录页任务
    P-->>-U: 已接单，可继续提交
    S->>+C: 优化登录页
    Note over A,C: 三个工作会话并行开发
    C-->>-S: 登录页验收通过
    S-->>U: ② 登录页先完成

    A-->>-S: 订单自测通过
    B-->>-S: 库存自测通过
    S->>V: 联合测试订单和库存
    V-->>S: 发现库存重复扣减
    S->>B: 定向修复
    B-->>S: 修复完成
    S->>V: 重新运行集成测试
    V-->>S: 验收通过
    S-->>U: ① 订单与库存完成
```

工作会话根据父会话的派单设计方案，修改前登记文件范围和接口。文件读写冲突时自动排队，接口约定不兼容时由父会话协调。需要设备或环境时再申请[独占资源](docs/GUIDE.zh.md#独占资源轮换)。

订单和库存都通过自测后，独立的 Standard 会话对照原始需求和后续修订验收。根目录 `package.json` 中声明的 `test:integration` 和 `test:e2e` 都必须运行并通过。能定位到具体任务的缺陷最多自动修复两轮。任务中心用「阻塞 · 待审批」表示需要审批。修复轮次耗尽仍未通过验收时，需求显示为「执行失败」。

**父会话显示“空闲中”，任务还在跑吗？** 父会话空闲时，工作会话仍可继续执行。打开输入框旁状态菜单里的 **任务与审批中心**，展开任务即可查看模式、写入范围、阻塞原因和测试结果。仅凭 DSH 的“子智能体”计数无法判断正在运行的独立工作会话数量。

上一轮有任务失败时，可以[只重派失败任务并复用仍有效的交付](docs/GUIDE.zh.md#跨轮复用交付)。下游会等待前置任务通过，旧失败记录仍保留。

DSH 负责执行，pStack 核对每个工作单元的交付，Full 调度整体目标。任务依靠[单元状态与通知](docs/GUIDE.zh.md#工作单元状态与通知)自动推进，父会话空闲后接收结果。

## 并发与审批

在 **插件 → DSH pstack → 多 Agent 协作** 中，两个上限分别控制不同层级。

| 设置 | 控制范围 | 默认值 |
| --- | --- | --- |
| 并行工作会话上限 | 每个 Full 父会话同时运行的工作会话数。`taskConcurrency` 可设为 1–8，设为 0 表示插件不限并发。 | 不限，实际仍受宿主容量和资源冲突影响 |
| 每阶段人数上限 | 单个 Standard 会话内一个协作阶段的参与人数。`discussionAgents` 可设为 1–5。 | 工作阶段默认 3 人，评审阶段默认 1 人 |

升级会保留已保存的上限。例如，设为 **3 个工作会话、每阶段 2 人** 时，三个名额用满后，第四个工作会话需要排队。每个 Standard 会话每阶段最多安排两名 Agent。普通 Worker 不能委派 Agent。

- **StopAll** 位于发送键右侧。确认后暂停当前范围内的任务。只剩暂停任务时按钮保留且禁用，可在任务中心逐项恢复。
- **Full 工作会话。** 处理普通单任务时，Worker 可以直接使用授权工具和 Bash，自行完成并回复，无需 pStack 报告。需要时仍可使用[受管流程](docs/GUIDE.zh.md#多会话任务模式)。
- **工作会话升级。** 开发和修复会话可按需申请升级到 Standard。只有用户能在 DSH 原生审批卡片上批准。升级后只允许委派一层 Agent。工作会话不能进入 Full，也不能再创建工作会话。
- **提问与选方案。** 工作会话默认向用户提问。用户可将单个问题或同一需求的后续问题交给父会话决定。“选定方案后继续”只控制讨论结束后是否等待用户选择方案，与升级审批相互独立。
- **启用方式。** 可选“/pstack 后持续启用”（默认）、“仅当前任务”或“始终启用”。可在“新会话默认模式”中选择 Standard 或 Full，已保存的会话模式优先。
- **子模型自动授权。** 默认开启。在支持的宿主上，插件会尝试开启子代理选模，并将通过校验的原生模型加入 DSH 授权列表，对所有会话生效。关闭后停止同步，保留已有授权。详见[入口授权](docs/GUIDE.zh.md#入口授权)。

### 子会话权限与优化

- **[Full 子会话权限](docs/GUIDE.zh.md#full-子会话权限)** 默认继承已授权能力。也可以选择严格隔离，或要求每个任务在运行隔离命令前申请权限。三种模式都保留宿主审批、只读限制和写入范围。
- **[子对话优化](docs/GUIDE.zh.md#子对话优化)** 是可选操作。Standard 子代理的首次模型请求默认隐藏工具，Full 受管工程任务也可以这样开始。Full 默认裁剪无关提示。点击优化按钮会调用已保存强池中的一个 Agent，为新子会话生成额外的裁剪方案，消耗模型 Token。

## 运行账本

在会话标题栏的模式名称右侧打开 **运行账本**，即可查看本机所有工作区的用量。账本自动记录通过 `/pstack` 或别名启动的任务及其子会话，普通对话不计入。

- **按会话** 将子会话用量合并到主会话，可展开查看单次运行。
- **按模型** 按 Token 用量排序，显示占比和调用次数。「不完整」表示只统计了已观测到的用量。

插件设置中的「清除账本」会清除本机所有工作区的账本记录，保留会话、任务和导出副本。详见[按任务比较用量](docs/GUIDE.zh.md#按任务比较用量)。

## 实测题库

R17–R19 使用的第三轮测试题不存放在本仓库中，而是已打包作为附件 [`task-benchmark-v3.zip`](https://github.com/zzalancelot/dsh-pstack/releases/latest/download/task-benchmark-v3.zip) 附在 GitHub Release 上：110 道题，包含离线预览、逐题评审稿、`cases.json`、基准运行器与本地 shop 样例。

## 项目快捷动作

输入 `/pill 工作区 单测 运行当前项目的单元测试`，即可在输入框上方创建快捷按钮。将“工作区”换成“全局”可跨项目使用。

全局 pill 会显示在工作区 pill 的前方；同名、同命令或同 skill 的本地 pill 仍优先覆盖全局 pill。

<details>
<summary>用 JSON 配置命令、提示词和远程构建</summary>

在工作区根目录创建 `pstack.actions.json`，也可使用备用路径 `.pstack/actions.json`。每个文件最多配置 8 个动作。手写配置省略 `confirm` 时默认要求确认，`/pill` 创建的按钮默认一键执行。

```json
{
  "actions": [
    {
      "id": "build",
      "label": "构建",
      "description": "构建当前项目",
      "command": "npm run build",
      "confirm": false
    },
    {
      "id": "push",
      "label": "推送",
      "command": "git push",
      "confirm": true
    },
    {
      "id": "package",
      "label": "打包",
      "prompt": "使用项目的打包 skill 并回报结果。",
      "confirm": false
    }
  ]
}
```

每个动作都需要 `id` 和 `label`。可选字段包括 `description`、`cwd`、`timeoutMs`（1000–600000）和 `confirm`。

- `command` 在会话工作目录中按沙箱策略执行 Shell 命令，结果显示在输出面板。
- `prompt` 通过输入框向当前会话发送消息。与 `command` 二选一。
- `remote-package` 通过 DSH 远程插件在宿主侧构建、下载和部署，结果显示在输出面板。配置 `bundleCommand`、`bundleName`（支持 `{sha8}`）、`buildMessage`、`deployCommand`（支持 `{localPath}`）和含 `backend`、`hostId`、`workspaceId`、`sessionId` 的 `remote` 对象。可选的 `waitMs` 范围为 10000–1200000，默认 600000。

修改后刷新页面。无效条目会被跳过，没有可用动作时隐藏按钮行。

**项目技能。** 插件优先从 `.dsh/skills` 读取用户可调用的技能，其次读取 `.agents/skills`。支持 `<name>/SKILL.md` 和 `<name>.md`。按钮使用文件头的 `name`、`description` 和首个一级标题，点击后通过输入框提交 `/<name>`。

**快捷按钮的作用域。** `/pill [作用域] 名称 预期效果` 默认选择工作区（`工作区` 或 `workspace`）。技能优先使用无需调用模型的本地命令，无法安全完成时才使用提示词。它会更新已有配置，两个路径都不存在时新建根目录文件。

选择 `全局` 或 `global` 时，按钮保存在 `$DSH_HOME/pstack/actions.json`，默认路径为 `~/.dsh/pstack/actions.json`。本地动作或项目技能与全局按钮的 ID、名称、命令或提示词相同时，优先显示本地项。

</details>

## 文档与开发

从源码开发需要 Node.js 20 或更高版本。修改 `src/` 中的 TypeScript 和 TSX，在仓库根目录运行以下命令，再按[本地开发指南](docs/GUIDE.zh.md#更新与本地开发)安装本地插件。后续修改源码后，重新构建并安装同一路径，按提示重启 DSH。

```sh
npm ci
npm run build
```

- [使用指南](docs/GUIDE.zh.md)介绍设置、协作与交付。必需的评审证据缺失或过期时，收尾结果为 `NOT_VERIFIED`。
- [兼容性](docs/COMPATIBILITY.md)列出 DSH 0.3 和 0.4 的验证范围及 0.2 历史接口约定。
- [验收说明](docs/ACCEPTANCE.md)提供可复跑的宿主与浏览器检查步骤。
- [架构](docs/ARCHITECTURE.md)与[迁移说明](docs/MIGRATION.md)介绍 TypeScript 源码和可直接加载的 JavaScript 包。
- 提交前运行 `npm run ci:local`，使用当前 Node 版本在临时副本中检查编译产物、提示词、测试、性能、打包与升级回滚。请使用真正的 npm 和 `package-lock.json`。GitHub 还会分别运行 Node 20、22 和 24。
- 构建后用 `npm run check:prompts` 查看基线差异。确认提示词或工具定义的修改符合预期后，再用 `npm run update:prompts` 更新基线并审阅差异。详见[开发说明](docs/DEVELOPMENT.md)。

## 许可

[MIT](LICENSE)。上游 pstack 版权归 Lauren Tan，归属说明见 [NOTICE](NOTICE)。
