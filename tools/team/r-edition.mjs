import {isolateChecks} from './todo-isolated.mjs'
import {todoEdition} from './todo-edition.mjs'
import {upgrade} from './r-upgrade.mjs'
import {delivery} from './r-delivery-edition.mjs'
import {installRuntime} from './r-runtime-edition.mjs'
import {installReconciliation} from './r-reconcile-edition.mjs'
import {installIntegration} from './r-integration-edition.mjs'
import {installWithdrawal} from './r-withdraw-edition.mjs'
import {execFileSync} from 'node:child_process'
import {exportBuild} from './versions.mjs'
import {readFileSync,writeFileSync,copyFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'

import {evidenceEdition} from './r467-edition.mjs'
export function edition(repo,dest,flags=[]){
 const stages=flags.filter(k=>/^r(1[3-9]|2[015-9]|3[1-9]|4[0-5])$/.test(k))
 if(stages.length>1)throw Error('Select one R stage')
 const stage=Number(stages[0]?.slice(1))
 if(stage)flags=[...new Set([...flags,'integration','reconcile','waits'])]
 if(flags.includes('isolated-node')&&stage!==45)throw Error('Requires R45')
 if(flags.some(k=>!stages.includes(k)&&!['recovery','elastic','waits','fresh','withdraw','integration','reconcile','isolated-node','evidence'].includes(k)))throw Error('Unknown R option')
 const withdrawal=flags.includes('reconcile')||flags.includes('withdraw')||flags.includes('integration')
 const build=exportBuild(repo,'R',dest)
 const changes={}
 function patch(name,...edits){
   const path=join(dest,'lib',name+'.mjs')
   let code=readFileSync(path,'utf8')
   for(const [anchor,next] of edits){
     if(code.split(anchor).length!==2)throw Error('Unexpected R anchor '+anchor)
     code=code.replace(anchor,()=>next)
   }
   writeFileSync(path,code)
   changes[name]=createHash('sha256').update(code).digest('hex')
 }
 if(flags.includes('recovery')||withdrawal){
   copyFileSync(new URL('r-journal.mjs',import.meta.url),join(dest,'lib/r-journal.mjs'))
   patch('r-journal')
   patch('workspace-tasks',
    ['    const persistedReleased = releasedIds(data.tasks);','    recover(data);\n    const persistedReleased = releasedIds(data.tasks);'],
    ['async withWriteLease(session, cwd, args, execute) {','async withWriteLease(session, cwd, args, execute) {\n      let journal;'],
    ['return pinWrite(tree, task, schedule);',`const unpin = pinWrite(tree, task, schedule);
          try {
            if(job.goalId && target !== job.auditLog) journal=await begin(tree,task,target,save);
            return unpin;
          } catch(error){ unpin(); throw error }`],
    ['return await execute();',`journal?.ready();
        const result=await execute();
        if(!result?.isError)journal?.finish();
        return result;`],
    ['// Generated from src/host by npm run build.',"import { begin, recover } from './r-journal.mjs'"])
   patch('workspace-lifecycle',['async function observe(tree, task) {',`async function observe(tree, task) {
    if(task.status==="cancelling" && task.sessionId && !writing(task) && !launches.has(task)){
      const id=task.sessionId
      const state=await Promise.resolve().then(()=>stateOf(id)).catch(()=>null)
      if(state?.running===false && !occupied(state) && task.status==="cancelling" &&
         task.sessionId===id && !writing(task) && !launches.has(task)){
        delete task.error
        finishCancellation(task)
      }
      return
    }`])
 }
 if(flags.includes('elastic')){
   patch('settings',['teamElastic: merged.teamElastic === true && merged.persistentTeam === "standard"', 'teamElastic: merged.persistentTeam === "standard"'])
   patch('workspace-tasks',
     ['if (worker2) return native.step(payload, next);',`if(worker2){
        const decision=await native.step(payload,next);
        if(decision?.kind==="enter" && budget){
          const session=payload.agent.session;
          await budget.acquire("models",session.id);
          if(native.get(session)!==worker2){budget.end(session.id);return {kind:"reject"}}
        }
        return decision;
      }`],
     ['ctx.on?.("agent/request-finish", (p, next) => {',`ctx.on?.("agent/request-finish", (p, next) => {
      budget.end(p.agent.session.id,!["error","aborted"].includes(p.reason.kind));`],
     ['function withCwdLock(cwd, action) {','function withCwdLock(cwd, action) { if(settings.teamElastic) cwd="global";'],
     ['const tree = { budget, data, path, cwd, session,',`const tree = { budget, data, path, cwd, session,
      outside:()=>settings.teamElastic?[...trees.values()].filter(other=>other.cwd!==cwd).flatMap(other=>other.data.tasks):[],`])
   patch('workspace-scheduler',
     ['const peerList = peers(tree);',`const peerList = peers(tree);
        const elsewhere=elastic?[...trees.values()].filter(other=>other!==tree)
          .flatMap(other=>other.data.tasks).filter(t=>LIVE.has(t.status)||holdsSlot(t)).length:0;`],
     ['if (live.length >= concurrency) break;',`if (live.length >= concurrency) break;
          if(elastic && live.length+elsewhere>=Math.min(elastic.max,tree.budget?.limits.workers??Infinity))break;`],
     ['if (other.cwd === cwd) wake(other.session.id);','if (other.cwd === cwd || other.data.team?.elastic) wake(other.session.id);'])
   patch('workspace-goals',[
     'const writers = [...tree.data.tasks, ...cwdPeers]',
     'const writers = [...tree.data.tasks, ...cwdPeers, ...(tree.outside?.()??[])]'])
 }
 if(flags.includes('waits')){
   const source=execFileSync('git',['show','8504c12:lib/persistent-team.mjs'],{cwd:repo,encoding:'utf8'})
   const track=source.match(/function trackWait\([\s\S]*?\n\}/)?.[0]
   if(!track)throw Error('Missing B wait classifier')
   patch('persistent-team',['function recordDeliveries(data) {',`export ${track}
function recordDeliveries(data) {
  for(const task of data.tasks)trackWait(data,task);`])
   patch('workspace-goals',[
     'const deps = unmetDependencies(tree, task);\n  task.blockers = blockedBy(tree, task, cwdPeers);',
     `const deps = unmetDependencies(tree, task);
  task.blockers = blockedBy(tree, task, cwdPeers);
  task.waitCause = deps.length?"dependency":task.blockers.length?"file":undefined;`],
    ['if (writers.length >= tree.budget.limits.writers) task.blockers.push(...writers.map((t) => t.id));',
     'if (writers.length >= tree.budget.limits.writers) {task.waitCause??="resource";task.blockers.push(...writers.map((t) => t.id));}'])
 }
 if(flags.includes('fresh')||withdrawal){
   patch('workspace-goals',['if (last.verdict === "VERIFIED") {',`if (last.verdict === "VERIFIED") {
        if(goal.teamId && (!last.baseline || await projectFingerprint(tree.cwd,last.auditLog)!==last.baseline.fingerprint)){
          delete goal.productVerdict;
          last.status="failed";
          last.error="Source changed during acceptance";
          record(goal,"proof-expired",last.id);
          stage(goal,"failed");
          continue;
        }`])
 }
 if(withdrawal)installWithdrawal(dest,patch)
 if(flags.includes('integration'))installIntegration(dest,patch)
 if(flags.includes('reconcile'))installReconciliation(dest,patch)
 if(stage)installRuntime(dest,patch,stage,flags.includes('elastic'))
 if(stage>=25)delivery(dest,patch,stage)
 if(stage>=31)upgrade(dest,patch,stage)
 if(stage>=38)todoEdition(dest,patch,stage)
 if(flags.includes('isolated-node'))isolateChecks(dest,patch)
 if(flags.includes('isolated-node'))patch('workspace-full',
   ['if((task.todoOwner||task.todoChild)&&/^(apply_patch|bash|shell|rename|delete|move|remove|exec|terminal)/i.test(name))',
    'if((task.todoOwner||task.todoChild)&&/^(apply_patch|bash|shell|rename|delete|move|remove|exec|terminal)/i.test(name)&&!(isCheck(exec)&&exec.arguments.command.endsWith(" node --test")))'])
 if(flags.includes('evidence')){
   if(stage!==45||!flags.includes('isolated-node'))throw Error('Requires isolated Todo host')
   for(const n of ['r467-cases','r467-proof']){
     copyFileSync(new URL(n+'.mjs',import.meta.url),join(dest,'lib',n+'.mjs'))
     patch(n)
   }
   evidenceEdition(patch)
 }
 return {...build,flags,changes}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(edition('.',resolve(process.argv[2]),process.argv.slice(3)))
