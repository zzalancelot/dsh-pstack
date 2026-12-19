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
