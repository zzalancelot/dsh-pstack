# Full 接入基线

起点 4327e05，独立工作树干净。准备 V5 隔离副本，先执行 node control/selftest.mjs。使用临时 1017 Full profile，其中 observer 的 name 指向 coord-observer.mjs 或 join-work.mjs。设置 TEAM_PROFILE 为该目录，TEAM_HOME 为不存在的私有绝对路径，TEAM_ARM=F。在副本运行 node benchmark.mjs init NAME，启动 node relay.mjs NAME node /绝对路径/tools/team/host.mjs，再运行 node benchmark.mjs run NAME。

inputs 中 at 是控制器秒数，received 是 relay 下游收到的毫秒时间。events 中 submit、accepted 是队列调用边界，input 是用户事件，request 是模型请求，dispatch 是派单，receipt 是持久化后回执，saved 包含开工、版本、审批、检查与验收。首轮经 stdin，无排队调用时间。父会话通知按 rpcId 区分。缺失时间不填零。原始事件仅供审计。勿发布 profile、日志或题目。
