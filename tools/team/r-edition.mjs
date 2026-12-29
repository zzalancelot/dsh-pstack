import {exportBuild} from './versions.mjs'
import {readFileSync,writeFileSync,copyFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'

export function edition(repo,dest,flags=[]){
 if(flags.some(k=>!['recovery'].includes(k)))throw Error('Unknown R option')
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
 if(flags.includes('recovery')){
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
 return {...build,flags,changes}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)console.log(edition('.',resolve(process.argv[2]),process.argv.slice(3)))
