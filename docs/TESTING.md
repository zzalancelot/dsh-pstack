# 基线测试清单

35 个文件。下列 16 条原生用例因未设置 DSH_HOST_MODULE_ROOT 跳过，Codex 沙箱用例因未设置 PSTACK_CODEX_SANDBOX_TEST 跳过。
~~~
scripts/avatar-preview.test.mjs
scripts/capability-pool.test.mjs
scripts/cli-health.test.mjs
scripts/coding-route.test.mjs
scripts/collaboration-view.test.mjs
scripts/collaboration.test.mjs
scripts/cursor-reviewer.test.mjs
scripts/delegation.test.mjs
scripts/entry-authorization.test.mjs
scripts/exit-mode.test.mjs
scripts/history.test.mjs
scripts/host-authorization.test.mjs
scripts/mode-state.test.mjs
scripts/model-context.test.mjs
scripts/model-review.test.mjs
scripts/native-exit.test.mjs
scripts/pill-tool.test.mjs
scripts/project-actions.test.mjs
scripts/recommend-config.test.mjs
scripts/release.test.mjs
scripts/review-diagnostics.test.mjs
scripts/review-evidence.test.mjs
scripts/review-sandbox.test.mjs
scripts/run-ledger.test.mjs
scripts/runtime.test.mjs
scripts/session-usage.test.mjs
scripts/settings-health.test.mjs
scripts/settings-persistence.test.mjs
scripts/task-scope.test.mjs
scripts/todo-lifecycle.test.mjs
scripts/verification-output.test.mjs
scripts/verification-reuse.test.mjs
scripts/worker-optimizer.test.mjs
scripts/worker-skills.test.mjs
scripts/workspace-tasks.test.mjs
﹣ native tool guard blocks a mismatched coordinator before its file tool runs (0.366083ms) # SKIP
﹣ installed DSH assembler and grouping keep discussion outside tool groups through streaming, finish and replay (0.262875ms) # SKIP
﹣ native DSH Tool registry, SessionStore and event carrier support live collaboration without log writes (0.029084ms) # SKIP
﹣ installed DSH pipeline preserves authorization, stage quota, human choice and exit for unified delegation (0.056916ms) # SKIP
﹣ native session and incremental host projection authorize the same turn after committed entry (0.184375ms) # SKIP
﹣ installed DSH atomically replaces old exchanges, replays, meters and recovers them (0.077ms) # SKIP
﹣ native command and tool registries persist the ACP rule without dispatching a model or replacing history (0.413625ms) # SKIP
﹣ native DSH compactor replaces history and retains the exit instruction (0.072458ms) # SKIP
﹣ native SessionStore events track skill entry and isolate unrelated sessions (0.048125ms) # SKIP
﹣ installed Codex sandbox allows scratch fixtures and refuses source writes including a symlink escape (0.10975ms) # SKIP
﹣ native host policy and runtime tools reproduce the missing-policy rejection without spending model tokens (0.075917ms) # SKIP
﹣ installed host supports durable task exit and bounded candidate/review stages (0.098209ms) # SKIP
﹣ native DSH todo tool, projection and turn/end retain no active plans (0.289291ms) # SKIP
﹣ preflight, PASS/BLOCKED verification and root-write closeout cross the installed native JSON output validator (0.479625ms) # SKIP
﹣ installed DSH tool capture is empty on first step and respects prior denials on the second (0.164708ms) # SKIP
﹣ installed DSH loop admits a tool-free worker request and continues automatically (0.065125ms) # SKIP
﹣ installed DSH catalog stays with the parent, and worker loading honors host exclusions (0.156666ms) # SKIP
~~~

## 迁移后的测试

测试和工程脚本以同目录的 `.mts` 为源文件。`npm run build:tools` 使用 TypeScript 生成 Node 20 可执行的 `.mjs`，保留既有命令、相对路径和发布入口。新增测试请同时提交源码与生成文件，删除时也需成对处理。`tsconfig.tools.json` 启用严格类型检查，`scripts/types/lib/` 为编译后丢失的宿主类型提供测试声明。运行测试时仍加载分发包内的 JavaScript。

保留以上 35 个测试文件，再收集 tests/contracts.test.mjs，共 36 个文件。客户端的渲染、无障碍和定时器夹具由 check-client 单独执行。基线 642 项，当前 660 项，数字包含嵌套测试，不含检查脚本和真实浏览器路径。未增加跳过条件。

| 命令 | 覆盖与环境 |
| --- | --- |
| npm ci | 从锁文件安装开发依赖。CI 使用 --ignore-scripts --no-audit --no-fund。 |
| npm run typecheck、npm run lint、npm run build | 宿主、客户端和工程脚本三个严格 TS 工程、源码导入边界与运行时循环、资源及 JS 生成。 |
| npm run check、npm run test:decisions | 版本、资源、链接、决策记录、客户端夹具、两个目录的全部单测，另有 13 种决策审计情形。 |
| npm run test:examples | 单独执行 pstack-e2e 下 normalize、statistics、truncate 三组示例，不重复计入主套件。 |
| npm run test:integration | 工作区、委派、运行时与设置持久化共 359 项，与完整测试重叠。普通环境跳过两条原生宿主用例。 |
| npm run test:performance | 对照 tests/prompt-baseline.json 校验提示摘要，检查 create → prompt 次数，输出启动、派发和内存统计。 |
| npm run check:pack、npm run check:upgrade | 离线安装及加载、81 项 Full 回归、同版本不同包的升级和回退。需完整 Git 历史及 npm CLI。 |
| npm run test:desktop | 本机 macOS DSH Desktop 独立用户目录，菜单、插件详情和真实配置读取。 |
| npm run test:acceptance | 使用本地 CDP 与实际 DSH Web，见[操作说明](ACCEPTANCE.md)。 |

在 0.3.0-rc.4 上指定 DSH_HOST_MODULE_ROOT 并用配套 Electron 的 Node 模式重跑相关文件。原生测试中 11 项执行，余下 5 项依赖旧版 SessionStore、policy 或 compactor API。具体为原生活动协作、增量授权、历史压缩、技能进入和原生策略拒绝。按[兼容性说明](COMPATIBILITY.md)使用对应宿主。单独设置 PSTACK_CODEX_SANDBOX_TEST=1 可运行本机 Codex 离线文件隔离测试，不能在禁止嵌套 sandbox-exec 的外层沙箱内运行。

CI 的普通任务在 Node 20、22、24 上执行。包检查由 Node 24 运行。真实宿主任务仅在 main 手动触发、仓库变量 PSTACK_HOST_TESTS 为 true 且有 dsh 标签的自托管运行器时启动。需专用本地 CDP 端口 9222，macOS 还执行 Desktop。常规 PR 无需宿主、凭据或真实模型。
