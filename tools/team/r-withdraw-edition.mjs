import {copyFileSync} from 'node:fs'
import {join} from 'node:path'

// Layer on the frozen recovery overlay. Existing R exports must remain
// byte-identical, including the journal used to reproduce older trials.
export function installWithdrawal(dest,patch){
  const header='// Generated from src/host by npm run build.'
  copyFileSync(new URL('r-withdraw.mjs',import.meta.url),join(dest,'lib/r-withdraw.mjs'))
  patch('r-withdraw')
  patch('r-journal',
    ['function inspect(root,file)','export function inspect(root,file)'],
    ['begin(tree,task,file,save)','begin(tree,task,file,save,guard)'],
    ['const entry={file,key,before:digest,mode,backup}','const entry={file,key,before:digest,mode,backup,...guard?.binding}'],
    ['ready(){','ready(){guard?.ready()'],
    ['entry.after=after','guard?.seal(entry)\n     entry.after=after'])
  patch('workspace-lifecycle',
    ['if (task.pauseRequested) finishDeferredStop(tree, task, schedule);','if (task.pauseRequested || task.withdrawing) finishDeferredStop(tree, task, schedule);'],
    ['return { launch, stopTasks,','return { draining: task=>launches.has(task)||writing(task), launch, stopTasks,'],
    ['if (!writing(task)) finishCancellation(task);','if (!writing(task) && (!task.withdrawing || !launches.has(task))) finishCancellation(task);'],
    ['task.error !== void 0 || writing(task)','task.error !== void 0 || writing(task) || task.withdrawing && launches.has(task)'])
  patch('workspace-tasks',
    ["import { begin, recover }", "import { authorize, fence } from './r-withdraw.mjs'\nimport { begin, recover }"],
    ['recover(data);','recover(data); fence(data);'],
    ['seenReleased.set(tree, persistedReleased);','tree.draining=lifecycle.draining; seenReleased.set(tree, persistedReleased);'],
    ['data.goals?.some((g) => !["verified", "cancelled"].includes(g.status))',
      'data.goals?.some((g) => g.withdrawal?.state==="pending" || !["verified", "cancelled"].includes(g.status))'],
    ['journal=await begin(tree,task,target,save);',`{
              const peers=[...trees.values()].filter(other=>other!==tree && other.cwd===tree.cwd)
              const binding=authorize(tree,task,target,peers)
              journal=await begin(tree,task,target,save,binding)
            }`],
    ['if(!result?.isError)journal?.finish();',`if(journal && !result?.isError){
          journal.finish()
          await locked(id,async()=>{
            const tree=trees.get(id)
            if(!tree)throw Error("Missing journal owner")
            await save(tree)
            if(tree.data.goals?.some(g=>g.id===job.goalId && g.withdrawal)){
              wake(id)
              throw Error("Late write recorded after withdrawal")
            }
          })
        }`],
    ['goalId: string,\n      taskIds:', 'goalId: string,\n      revision: {type:"integer",minimum:1},\n      taskIds:'],
    ['"retry", "cancel", "cancel-goal", "pause"', '"retry", "cancel", "cancel-goal", "withdraw", "pause"'],
    ['Use taskId for individual controls.', 'For explicit whole requirement withdrawal use withdraw with goalId and revision. Never delegate cleanup. cancel and cancel-goal only stop execution. Use taskId for individual controls.'],
    ['if (goalId) return full.control', 'if(args.action==="withdraw" && !args.goalId)throw Error("Explicit goalId required"); if (goalId) return full.control'],
    ['{ tasks: snapshot(tree) }','{ tasks: snapshot(tree), requirements:tree.data.goals?.filter(g=>g.teamId).map(g=>({goalId:g.id,revision:g.revision,title:g.title,status:g.status,withdrawal:g.withdrawal})) }'])
  patch('workspace-full',
    [header,"import {revoke,settle,fence} from './r-withdraw.mjs'"],
    ['if (goal.teamId && rpcId) {','if(goal.teamId)goal.journaled=true; if (goal.teamId && rpcId) {'],
    ['常驻团队。只分析、拆分、协调。','常驻团队。只分析、拆分、协调。用户明确撤销整个需求及产物时只用 control action=withdraw，传原 goalId 与 revision，不另派清理。目标不明先澄清。仅停止任务用 cancel。按 withdrawal 回报已撤与未决。'],
    ['const guidance = phase ===','let guidance = phase ==='],
    ['if (!tree || !latest) return guidance;',`if (!tree || !latest) return guidance;
      if(tree.data.team?.enabled)guidance+=" 最近需求[ID,版本,标题,撤销状态]："+JSON.stringify(tree.data.goals.filter(g=>g.teamId).slice(-6).map(g=>[g.id,g.revision,g.title?.slice(0,60),g.withdrawal?.state]));`],
    ['const fresh = args.action === "replace-member";',`if(args.action==="withdraw"){
        await revoke(tree,goal,args,save,stopTasks)
        await advance(tree)
        await schedule(tree)
        wake(id)
        wakePeers(tree.cwd,tree)
        return {goalId:goal.id,revision:goal.revision,status:goal.status,withdrawal:clone(goal.withdrawal)}
      }
      if(goal.withdrawal)throw Error("Withdrawn requirement")
      const fresh = args.action === "replace-member";`],
    ['await withCwdLock(tree.cwd, () => advanceGoals(tree, peerTasks(tree), () => capabilities(tree.cwd, tools(), { session: tree.session }), settings.stageLimits?.acceptanceRounds));',
      `fence(tree.data)
    await withCwdLock(tree.cwd,async()=>{
      for(const goal of tree.data.goals)if(goal.withdrawal)
        await settle(tree,goal,peerTasks(tree),stateOf,tree.draining)
      await advanceGoals(tree,peerTasks(tree),()=>capabilities(tree.cwd,tools(),{session:tree.session}),settings.stageLimits?.acceptanceRounds)
    })`])
}
