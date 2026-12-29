import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
export function installRuntime(dest,patch,stage){
 const include=name=>{
   copyFileSync(new URL('./'+name+'.mjs',import.meta.url),join(dest,'lib',name+'.mjs'))
   patch(name)
 }
 const header='import { authorize, fence }'
 include('r-ledger')
 patch('workspace-tasks',
  [header,"import {identity,observe as observeInput,capture,overview} from './r-ledger.mjs'\nimport { authorize, fence }"],
  ['const migrated = await restoreBatches(tree, persist);',`if(data.team?.enabled){
      for(const e of session.snapshotEvents?.()??[])if(observeInput(data,identity(session,e)))recoveredQueue=true
      for(const g of data.goals??[])if(g.requestId&&!data.delivery?.inputs.some(x=>x.id===g.requestId&&x.links.length))
        observeInput(data,g.requestId,g,'dispatch')
    }
    const migrated = await restoreBatches(tree, persist);`],
  ['full.observeIntake(session, event);',`full.observeIntake(session, event);
    const human=identity(session,event)
    if(human&&trees.get(session.id)?.data.team?.enabled)void locked(session.id,async()=>{
      const tree=trees.get(session.id)
      if(tree&&observeInput(tree.data,human))await save(tree)
    }).catch(error=>ctx.logger?.warn?.(message(error)))`],
  ['recordDeliveries(data);','recordDeliveries(data);capture(data);'],
  ['requirements:tree.data.goals?', 'delivery:overview(tree.data),requirements:tree.data.goals?'])
 patch('workspace-full',
  ["import {queueIntegration,", "import {identity,observe as observeInput,overview} from './r-ledger.mjs'\nimport {queueIntegration,"],
  ['const rpcId = raw?.data.source?.rpcId;',`const rpcId=identity(agent.session,raw)
      if(data.team?.enabled){
        const previous=data.delivery?.inputs.at(-1)?.id
        const start=previous?events.findLastIndex(e=>identity(agent.session,e)===previous)+1:0
        for(let k=start;k<events.length;k++)observeInput(data,identity(agent.session,events[k]))
      }`],
  ['goal.requestId = rpcId;', "goal.requestId = rpcId; observeInput(data,rpcId,goal,'dispatch')"],
  ['if(args.action==="withdraw"){',`const human=actor==="parent"?identity(tree.session,tree.session.snapshotEvents?.().findLast(requestBoundary)):undefined
      if(args.action==="withdraw"){`],
  ['await revoke(tree,goal,args,save,stopTasks)',`await revoke(tree,goal,args,save,stopTasks)
        if(observeInput(tree.data,human,goal,args.action))await save(tree)`],
  ['if (args.action === "amend" || args.action === "revise" || args.action === "retry") {',`observeInput(tree.data,human,goal,args.action)
      if (args.action === "amend" || args.action === "revise" || args.action === "retry") {`],
  ['const view = clone({ team: tree.data.team, goals:', 'const view = clone({ delivery:overview(tree.data),team: tree.data.team, goals:'],
  ['if (!tree || !latest) return guidance;',`if (!tree || !latest) return guidance;
      const gaps=overview(tree.data)?.unmatched??[]
      if(gaps.length)guidance+=" 待核对输入（含可能无需派单的问询）"+gaps.length+"，最近ID "+JSON.stringify(gaps.slice(-4))`])
}
