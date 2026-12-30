import {realpathSync,statSync,lstatSync} from 'node:fs'
import {isAbsolute,dirname} from 'node:path'
import {isDeepStrictEqual as same} from 'node:util'
import {createHash} from 'node:crypto'
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const inode=p=>{
 const s=statSync(p,{bigint:true})
 if(!s.isDirectory())throw Error('Directory required')
 return s.dev+'/'+s.ino
}
export function isolation(rows){
 const seen=new Set(),parents=new Set()
 try{
   for(const row of rows)for(const key of ['project','home']){
     const path=row[key]
     if(typeof path!=='string'||!isAbsolute(path)||lstatSync(path).isSymbolicLink())return false
     const real=realpathSync.native(path),id=inode(real)
     if(seen.has(id)||parents.has(id))return false
     seen.add(id)
     for(let p=dirname(real);;p=dirname(p)){
       const parent=inode(p)
       if(seen.has(parent))return false
       parents.add(parent)
       if(p===dirname(p))break
     }
   }
   return true
 }catch{return false}
}
// The third argument is supplied by the independent host reader, never
// taken from the candidate's report. An outcome digest alone is not a witness.
export function evidence(x,timeline,record){
 const bad=new Set()
 const i=timeline.findIndex(e=>e.id==='contend'),e=timeline[i],r=x?.inputs?.[i]
 const c=x?.overlap,a=x?.assist
 const events=Array.isArray(x?.events)?x.events:[]
 const races=events.filter(y=>y?.kind==='contention')
 const joins=events.filter(y=>y?.kind==='join')
 if(x?.actualContention===false&&!c&&!a&&!races.length&&!joins.length&&!record){
   if(x.snapshots?.some?.(s=>s?.events?.some?.(y=>['contention','join'].includes(y?.kind))))return ['contention']
   return []
 }
 if(!r||!record||!c||x?.actualContention!==true)return ['contention']
 const {writer,waiter,file,held,queued,released,resumed}=c
 if(file!=='index.mjs'||!writer||!waiter||writer===waiter||
   ![held,queued,released,resumed].every(Number.isFinite)||
   !(r.sent<=held&&held<=queued&&queued<released&&released<=resumed&&resumed<=r.received&&r.received<=x.elapsed))bad.add('contention')
 const snap=x.snapshots?.[i],race=races[0]
 const h=record.hold,w=record.wait,end=record.end
 if(!same(record.binding,[x.series,x.runId,x.arm,x.fingerprint,e.id,r.receipt])||
   !same(record.overlap,c)||!snap||snap.id!==e.id||digest([snap.id,snap.files,snap.events])!==r.outcome||
   !Array.isArray(snap.events)||!same(snap.events.filter(y=>y?.kind==='contention'),races)||races.length!==1||
   race?.writer!==writer||race?.helper!==waiter||race?.at!==r.sent||!same(race?.wait,w)||
   !h||!w||!end||h.task!==writer||h.file!==file||w.task!==waiter||w.file!==file||!w.agent||!h.agent||w.agent===h.agent||
   !Number.isSafeInteger(w.order)||!Number.isSafeInteger(h.lease)||!Number.isSafeInteger(end.seq)||
   end.writer!==writer||end.file!==file||end.lease!==h.lease||end.after!==end.read||!end.after||
   end.before!==h.before||end.waiter!==waiter||!Number.isSafeInteger(w.generation)||!Number.isSafeInteger(w.revision))bad.add('contention')
 if(a||joins.length||record.join){
   const j=joins[0]
   if(a?.owner!==writer||a?.child!==waiter||!a?.joined||joins.length!==1||!same(j,record.join)||
     !same(snap?.events?.filter?.(y=>y?.kind==='join'),joins)||j?.owner!==writer||j?.helper!==waiter||
     j?.result?.result!=='ready'||j.result.revision!==w?.revision||!j.result.children?.some?.(t=>t.taskId===waiter&&t.status==='completed'&&t.verdict==='PASS'))bad.add('assist')
 }
 return [...bad]
}
export function summary(x,errors,quality){
 const observed=x.actualContention===true
 return {valid:!errors.length,errors,observed,handling:!observed?'not-exercised':errors.includes('contention')?'unverified':'confirmed',
    collaboration:errors.includes('assist')||errors.includes('contention')?'unverified':x.assist?'joined':'not-exercised',
    quality:quality??null,simulated:x.simulated}
}
