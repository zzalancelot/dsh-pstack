import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
export function installReconciliation(dest,patch){
  copyFileSync(new URL('r-reconcile.mjs',import.meta.url),join(dest,'lib/r-reconcile.mjs'))
  patch('r-reconcile')
  patch('r-withdraw',
    ['const binding={owner:link(goal,task),index:git}',`const binding={owner:link(goal,task),index:git,beforeStamp:stamp(join(tree.cwd,file))}`],
    ['// On restart an intent',`export function unchanged(tree,goal,task,p){
  if(!p.owner||p.owner!==link(goal,task)||p.key!==JSON.stringify([task.revision,task.generation,task.sessionId,task.baseline?.capturedAt]))return false
  const original=journal.inspect(tree.cwd,p.file)
  return original.digest===p.before&&p.beforeStamp===stamp(join(tree.cwd,p.file))&&index(tree.cwd,p.file)===p.index
}
// On restart an intent`])
  patch('r-journal',
    ['export function inspect(root,file)',"import {rejected} from './r-reconcile.mjs'\nexport function inspect(root,file)"],
    ['ready(){guard?.ready()', 'ready(){try{guard?.ready()'],
    ["throw Error('Stale dispatch')", "throw Error('Stale dispatch')}catch(error){rejected(entry);throw error}"])
  // Only the synchronous pre-dispatch gate can prove execute never ran.
  // A rejected promise or an error result after dispatch is inconclusive.
  patch('workspace-full',
    ['import {revoke,settle,fence}',"import {reconcile} from './r-reconcile.mjs'\nimport {revoke,settle,fence,unchanged}"],
    ['for(const goal of tree.data.goals)if(goal.withdrawal)',`await reconcile(tree,peerTasks(tree),stateOf,save,unchanged)
      for(const goal of tree.data.goals)if(goal.withdrawal)`])
}
