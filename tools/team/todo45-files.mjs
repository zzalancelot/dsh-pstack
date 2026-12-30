import {canonical,identity,locks} from './todo-locks.mjs'
import {inspect} from './r-journal.mjs'
import {head,witnessed} from './todo45-handoff.mjs'
import {RUNNING,unfinished} from './workspace-state.mjs'
const groups=new WeakMap()
export function describe(root,paths){
 if(!Array.isArray(paths)||!paths.length||paths.length>16)throw Error('Expected 1..16 files')
 const keys=new Set()
 for(const p of paths){
   if(typeof p!=='string'||!p.trim()||p.normalize('NFC')!==p||p.split('/').some(s=>!s||s==='.'||s==='..'))throw Error('Exact relative files required')
   const key=canonical(root,p)
   if(keys.has(key))throw Error('Duplicate file')
   keys.add(key)
 }
 return [...paths].sort()
}
export function seen(tree,t,actor,file){
 const digest=inspect(tree.cwd,file).digest,seq=head(tree.data,file)?.seq
 if(digest&&!witnessed(t,actor,file,digest,seq))throw Error('Read current file: '+file)
 return {digest,seq}
}
export function retryOrder(data,t){
 const w=t.reclaim
 if(!w)return false
 const rank=x=>Date.now()-x.since>=60000?11:x.priority
 return data.tasks.some(p=>{
   const a=p.reclaim
   return p!==t&&a&&unfinished(p)&&!p.paused&&!p.approvalId&&
    a.files.some(f=>w.files.some(g=>g.toLowerCase()===f.toLowerCase()))&&
    (rank(a)>rank(w)||rank(a)===rank(w)&&a.order<w.order)
 })
}
export function install(tree,t,actor,files,versions,lease,shutdown,publish){
 let busy=false,closed=false,timer
 const left=new Set(files)
 const keys=new Map(files.map(f=>[f,canonical(tree.cwd,f)]))
 const close=(unknownFile)=>{
   if(closed)return
   if(busy)throw Error('Group write active')
   closed=true
   clearTimeout(timer)
   shutdown.removeEventListener('abort',unload)
   groups.delete(t)
   delete t.fileSet
   delete t.fileLease
   lease.finish(unknownFile?'unknown':'released',unknownFile&&keys.get(unknownFile))
 }
 const unload=()=>{if(!busy)close()}
 function arm(){
   clearTimeout(timer)
   timer=setTimeout(()=>{
     if(closed||busy)return
     t.reclaim={files:[...left],priority:actor.priority??0,since:Date.now(),order:Number.MAX_SAFE_INTEGER}
     t.interruptedFiles=[...left]
     close();publish()
   },locks.idle)
   timer.unref?.()
 }
 t.fileSet={files,agent:actor.agent,session:t.sessionId,revision:t.revision,generation:actor.generation,token:lease.token,lease:lease.lease}
 delete t.reclaim
 delete t.interruptedFiles
 groups.set(t,{close,stop:()=>{if(!busy)close()},use(owner,file){
   if(busy||closed||identity(actor)!==identity(owner)||!left.has(file))throw Error('Outside acquired set or stale agent')
   try{
     const v=versions.get(file)
     if(v.digest!==inspect(tree.cwd,file).digest||v.seq!==head(tree.data,file)?.seq)throw Error('File changed during group')
     canonical(tree.cwd,file)
   }catch(e){close();publish();throw e}
   busy=true
   clearTimeout(timer)
   return {...lease,finish(state){
     busy=false
     left.delete(file)
     if(state!=='confirmed'||!left.size||shutdown.aborted||!RUNNING.has(t.status)||t.paused||t.park||t.report){
       close(state==='unknown'?file:undefined)
       if(!shutdown.aborted)return publish()
     }else arm()
   }}
 }})
 shutdown.addEventListener('abort',unload,{once:true})
 arm()
}
export function release(t){
 const group=groups.get(t)
 if(group)group.close()
 else if(t.reclaim)delete t.reclaim
 else throw Error('No file set')
}
export function retire(tasks){
 for(const t of tasks)if(t.fileSet&&(!RUNNING.has(t.status)||t.paused||t.pauseRequested||t.report||t.park||t.approvalId||t.retiredAt))groups.get(t)?.stop()
}
export function useSet(t,owner,file){
 if(t.reclaim)throw Error('Reacquire interrupted files after reading them')
 if(!t.fileSet)return
 const group=groups.get(t)
 if(!group)throw Error('Detached file set')
 return group.use(owner,file)
}
