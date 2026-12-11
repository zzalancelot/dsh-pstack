# Defect report: entry authorization never writes, and the mark is unobservable

> 历史调查记录 / Historical investigation. 原始假设与后续修复核验一并保留；当前行为见[使用指南](GUIDE.zh.md)，实现约定见[开发说明](DEVELOPMENT.md)。[返回文档目录](README.md)。


Status: diagnosis checked; mark lifecycle defect fixed, authorization-failure claim not supported by the cited session.
Reporter: whoever investigated the mark disappearing after `0.55.0`.
Audience: the next implementer.

## Verification findings — 2026-12-11

- The cited session's entries occurred at **10:29:12** and **13:56:50** (Asia/Shanghai), before the 0.55.0 commit at **14:21:25**. Its only later mode instruction is exit at **14:22:47**. Restoring older entries intentionally does not grant permission. Zero policy events in this log therefore does not demonstrate a failed 0.55.0 entry.
- In the real session `session-f60e9376-7541-4ac9-a050-83d402adb947`, entry seq **447** at **14:23:14** is followed by policy seq **451**, authorizing `openai/gpt-6.1-sol`, `deepseek-official/deepseek-flash` and `deepseek-official/deepseek-v4-pro`. Subsequent session preflight reports ready. This is an observed live write, beyond the offline integration tests.
- Read-only queries to the running host's `/api/dsh-pstack/mode` return **off** for the cited session and **on** for that newer session, with the exact recorded ids. No host-state/id-normalization failure was observed in those queries. Browser props in the active window were not observed, so the entire UI path is not claimed verified.
- Suspect (a) misstates the context distinction: both the entry authorizer and runtime preflight close over the plugin `ctx`; passing an `agent` to preflight supplies session authorization, not a different catalogue context. The observed data do not establish (a), (b) or (c).
- A separate concrete defect exists in `ModeMark`: its early hidden return skipped selector Hooks, and `readBusy` conditionally skipped the status selector while running. A real React 19.1.0 renderer reproduced **Rendered fewer hooks than expected** on visible-to-hidden transition, plus an order warning on entry. The fix subscribes before the visibility return and keeps selector order stable. Native session-status Maps are now read by session id, so busy/idle state also works.
- The existing client fixture used pure selector functions and missed Hook-order changes. It now checks hidden/visible and busy/idle transitions with Hook-backed selectors. A separate isolated real-React run passed after the fix. This does not claim the restarted application window was visually inspected.

The original hypotheses and proposed changes below are retained as report history. Persistent per-entry diagnostic messages remain a possible observability improvement, not a proven requirement for fixing this icon. The existing-policy status in code is `existing`, not `retained`; such a session necessarily already has a policy event. Policy lookup alone is also not a projection assertion: the native integration test separately reads the installed incremental projection and checks the host guard.

## Two symptoms

1. **The composer mark (Lauren Tan avatar) does not appear** when the operator expects it.
2. **Entry authorization never happens.** The whole point of `0.55.0` was that
   typing `/pstack` writes the child-route allowlist. It does not: after a session
   where `/pstack` was entered twice, the log contains **zero**
   `subagent/model-selection-policy` events.

## Evidence

Session `session-eb8961ea-5e98-4843-aa04-ba6686100fc8`, the live one at the time:

```
seq 12341  skill-invocation  pstack      form=instructions
seq 12344  skill-invocation  pstack-off  form=instructions
seq 14034  skill-invocation  pstack      form=instructions
seq 14354  skill-invocation  pstack-off  form=instructions

subagent/model-selection-policy events: 0
```

So the entry messages are present, committed, and carry `form === 'instructions'` -
the filter in `observe()` does not reject them. The authorization path simply never
produced an event, and it left no trace that it was tried.

`pstack_preflight` in the same session still reports:

```
authorization: { known: true, routes: ["deepseek-official/deepseek-flash"],
                 reason: "no recorded policy; only the current parent route is authorized" }
```

## Where the write can be lost without evidence

`lib/entry-authorization.mjs` has four exits. Three of them write nothing and
return a status that only lives in memory:

| status | condition | visible anywhere? |
|---|---|---|
| `authorized` | writes the event | yes, the event |
| `retained` | `existing(session)` matched | no |
| `skipped` | `routes.length === 0` after catalogue filtering | no (memory issue only) |
| `failed` | `session.append` threw | no (memory issue only) |
| `cancelled` | `stopped` or `disposed.has(session)` after the await | no |

`retained`, `skipped`, `failed` and `cancelled` are indistinguishable from
"authorization was never attempted". That is the core defect: the mechanism cannot
be diagnosed from the log, only guessed at.

The `entry.issues` array does reach `registerSessionRuntime` and becomes `issue`
records, but those are also memory-only (`record()` folds in memory since the
custom-event removal in `0.54.1`). Nothing durable says what happened.

## Three concrete suspects, in likelihood order

**(a) `routes.length === 0`.** `authorize()` filters candidates with
`routeEfforts(ctx, route)` and drops any row whose `error` is non-empty. But
`pstack_preflight` in the same session reports `openai/gpt-6.1-sol`
`served: true, error: ""`. If the two paths disagree, the difference is in what
`ctx` each one receives: `preflightSession` receives the `agent`, while
`createEntryAuthorization` holds the plugin-level `ctx`. Confirm that
`ctx.get('llm')` resolves the same way in both.

**(b) The await window.** `authorize()` awaits `Promise.all(routeEfforts…)`. If the
session is disposed or the plugin reloads inside that window, the `cancelled` branch
returns quietly. A plugin installed and restarted while a session is live is exactly
this case.

**(c) `existing(session)` matching something unexpected.**
`session.snapshotEvents().find(e => e.type === POLICY)` — if `snapshotEvents()`
carries seed or inherited events, it could match on a session that the log shows as
having no policy. The log is the ground truth here and says zero, so this is the
least likely, but it is cheap to assert.

## What to do

**1. Make the outcome durable and visible.** Do not use a custom event type - that
is what broke a session before (`pstack/collaboration` had no way to carry
`ignorable`). Append a normal surface message instead, the same way the preflight
notice already does:

```js
session.append('user/message', {
  id: randomUUID(), role: 'user',
  source: { kind: 'pstack-audit', form: 'notice', summary: 'pstack 进入授权' },
  content: [{ type: 'text', text: `进入授权：${status}。${message}` }],
}, { surfaceOp: 'append' })
```

That is a registered surface type, it replays, it shows in the log, and the model
can repeat it. Write it for **every** status, not just `authorized`.

**2. Settle suspect (a) with evidence, not reasoning.** Log or assert which `ctx`
method returns what: the number of candidates, the number that passed
`routeEfforts`, and the first error string if any failed. One line, on the entry
path only.

**3. Re-read the policy after the write.** After `session.append(POLICY, …)`,
re-run the same lookup `sessionAuthorization` uses and assert the projection now
returns the routes. If the append lands but the projection does not pick it up, the
write is worthless and the current code would still report `authorized`.

**4. Then look at the mark separately.** The mark does not depend on
authorization. Its sources are, in order: `readTyped(props)` (the composer, read
through `props.input.claim.token` on this build), `useHostMode` (`GET
/api/dsh-pstack/mode?session=…`, polled once a second), and
`readRemembered(props)` (localStorage). `modeState` is fed by
`registerModeTracking` from the same committed entry message that the authorization
path sees, so if the log has the entry and the mark stays dark, the break is in one
of those three, most likely the session-id join:

```js
// lib/mode-state.mjs
function sessionKey(id) { return `session-${id.trim().replace(/^session-/, '')}` }
```

The browser sends `props.sessionId`; the host records `session.id`. Print both once
on the entry path and compare. If they differ by anything other than the `session-`
prefix, the join is wrong and no amount of polling will help.

## Acceptance

- A session where `/pstack` is typed shows exactly one durable audit message naming
  the authorization status.
- When that status is `authorized`, the log holds one
  `subagent/model-selection-policy` event and the next `pstack_preflight` reports
  those routes `available`.
- When it is `skipped`, `failed`, `cancelled` or `retained`, the audit message says
  which and why, and the log contains no policy event.
- The mark appears after entry and disappears after `/pstack-off`, verified in the
  running application after a restart, with the host-side `session.id` and the
  browser's `sessionId` printed once for comparison.
