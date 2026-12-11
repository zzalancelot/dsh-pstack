# DSH pstack

[English](README.md) · **中文** · [文档](docs/README.md)

DSH pstack 是 DeepSeek Harness 的任务流程与多模型协作插件。它将 Lauren Tan 的 pstack 工作方法整理为可按需调用的技能，帮助智能体拆解任务、分工开发与评审，并在交付前检查执行结果和验证证据。

- 五个任务角色、强／中／弱三档模型池，可配置推理等级和本地 CLI。
- 每轮讨论支持 1–5 个 Agent，展示公开进展与结论，可开启用户选案确认。
- 提供会话路由预检和 Codex CLI 独立评审；证据缺失或过期时标记 `NOT_VERIFIED`。

## 安装

在 Harness 中打开 **插件 → 添加插件**，输入 GitHub 来源：

```text
github:zzalancelot/dsh-pstack#main
```

确认安装并启用，按宿主提示重启。配置在 **插件 → DSH pstack** 详情页中修改。

CLI、本地安装和更新方式见[安装指南](docs/GUIDE.zh.md#安装)。

## 使用

```text
/pstack 修复当前项目的导出问题，先复现，再实施并验证。
```

按需配置角色和模型池；`inherit` 跟随当前会话模型。角色配置用于指导委派，不会自动启动子代理。

提交 `/pstack` 时，若顶层会话没有授权策略，插件会授权配置中通过目录验证的原生子模型路由；已有策略不会扩大。结束后输入 `/pstack-off`，继续使用同一会话。

## 文档与开发

- [使用指南](docs/GUIDE.zh.md)：配置、授权、讨论和验证。
- [兼容性](docs/COMPATIBILITY.md)：现有原生集成验证基于 DSH 0.2.2-rc.5，完整范围见文档。
- [开发说明](docs/DEVELOPMENT.md)：`npm run check` 检查；`npm run check:pack` 生成并验证 `artifacts/` 下的安装包。CI 自动检查并上传产物，不发布 npm。

## 许可

[MIT](LICENSE)。上游 pstack 版权归 Lauren Tan，归属说明见 [NOTICE](NOTICE)。
