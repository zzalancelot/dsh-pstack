import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
export function todoEdition(dest,patch,stage){
 const include=name=>{
   copyFileSync(new URL(name+'.mjs',import.meta.url),join(dest,'lib',name+'.mjs'))
   patch(name)
 }
 patch('workspace-full',
 ['let guidance = phase === "live"',`if(teamOn(settings.persistentTeam))return "Todo Full. Keep accepting Human inputs. For new delivery call pstack_task_parallel once with a single owner and original request. No engineering decomposition. Handle queries and controls directly. Do not write, poll or wait. Report only verified outcomes."
    let guidance = phase === "live"`],
 ['const { data, goal, tasks } = parallel ?',`if(tree.data.team?.enabled&&parallel){
        if(!request?.trim())throw Error("Original input required")
        const priority=Math.max(...parallel.tasks.map(t=>t.priority??0))
        parallel={tasks:[{id:"owner-"+tree.data.nextId,readOnly:parallel.tasks.every(t=>t.readOnly===true),prompt:request,title:request.slice(0,70),priority,
          criteria:[request.length>400?"Meet every condition of the original request and verify the integrated delivery":request]}]}
      }
      const { data, goal, tasks } = parallel ?`],
 ['if(goal.teamId)goal.contract=contract(tree.cwd);',`if(goal.teamId&&parallel){
        goal.todo=true
        tasks[0].todoOwner=true
        tasks[0].prompt=request
      }`])
 patch('workspace-tasks',['One batch in submission order.', 'For Todo Full submit one owner with the full user input.'])
 patch('workspace-brief',['projectExports:goal.contract,conversation:',`responsibility:goal.todo?"Own the complete Human request. Decide engineering approach, integrate and verify. Preserve explicit conditions.":undefined,projectExports:goal.contract,conversation:`])
 if(stage<39)return
 include('todo-locks')
}