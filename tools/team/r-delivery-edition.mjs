import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
export function delivery(dest,patch,stage){
 const include=name=>{
   copyFileSync(new URL('./'+name+'.mjs',import.meta.url),join(dest,'lib',name+'.mjs'))
   patch(name)
 }
 include('r-contract')
 patch('workspace-full',
   ['import {queueIntegration,',"import {contract,checkContract} from './r-contract.mjs'\nimport {queueIntegration,"],
   ['if(parallel)queueIntegration(goal,tasks,parallel.tasks);',`if(parallel)queueIntegration(goal,tasks,parallel.tasks);
      if(goal.teamId)goal.contract=contract(tree.cwd);`],
   ['version = { at: Date.now(), file: task.outputFile',`const reason=checkContract(tree.cwd,goal,task.outputFile)
        if(reason)return {accepted:false,reason}
        version = { at: Date.now(), file: task.outputFile`],
   ['if (hash !== task.baseline?.fingerprint) throw new Error("Integration inputs changed.',`for(const t of current(tree,goal))if(t.status==="completed"){
                const error=checkContract(tree.cwd,goal,t.outputFile)
                if(error)throw Error(error)
              }
              if (hash !== task.baseline?.fingerprint) throw new Error("Integration inputs changed.`])
 patch('workspace-brief',
   ['const data = {\n    conversation: conversation(goal),','const data = {\n    projectExports:goal.contract,conversation: conversation(goal),'],
   ['const info = {\n    acceptanceLevel:', 'const info = {\n    projectExports:goal.contract,acceptanceLevel:'])
}
