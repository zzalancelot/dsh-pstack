import {realpathSync,lstatSync} from 'node:fs'
import {resolve,relative,join} from 'node:path'
export function canonical(root,path){
 const base=realpathSync(root)
 if(!path||path.includes('\\')||path.includes('\0')||path.split('/').includes('..'))throw Error('Unsafe path')
 const parts=relative(resolve(root),resolve(root,path)).normalize('NFC').split('/')
 let dest=base
 for(const part of parts){
   if(!part||['..','.git','.pstack'].includes(part.toLowerCase()))throw Error('Protected path')
   dest=join(dest,part)
   const st=lstatSync(dest,{throwIfNoEntry:false})
   if(st&&(st.isSymbolicLink()||!st.isDirectory()&&(!st.isFile()||st.nlink!==1)))throw Error('Unsafe alias')
 }
 return dest.toLowerCase()
}
export function identity(o){
 if(!o.agent||!o.task||!o.coordinator||!Number.isInteger(o.generation)||!Number.isInteger(o.revision))throw Error('Missing identity')
 return JSON.stringify([o.coordinator,o.task,o.agent,o.generation,o.revision])
}
export class Locks{
 constructor({idle=30000,fair=15000,starve=60000,now=Date.now}={}){
   if(![idle,fair,starve].every(x=>Number.isFinite(x)&&x>=0))throw Error('Invalid intervals')
   Object.assign(this,{idle,fair,starve,now})
   this.active=new Map();this.queue=[];this.seq=0
 }
 level(key){
   const q=this.queue.filter(r=>r.paths.includes(key))
   return q.length>=2||q.some(r=>this.now()-r.at>=this.fair)?3:q.length?2:this.active.has(key)?1:0
 }
 acquire(root,files,owner,signal){
   const id=identity(owner),paths=[...new Set(files.map(p=>canonical(root,p)))].sort()
   if(!paths.length||signal?.aborted)throw Error('Inactive request')
   const held=[...new Set(this.active.values())].find(l=>l.id===id)
   if(held?.busy||this.queue.some(q=>q.id===id))throw Error('No nested acquisition')
   if(held&&held.expires>this.now()&&JSON.stringify(paths)===JSON.stringify(held.paths)&&paths.every(k=>this.level(k)===1)){
     held.busy=true
     return Promise.resolve(this.issue(held))
   }
   if(held)this.drop(held)
   return new Promise((ok,fail)=>{
     const q={id,paths,ok,fail,signal,at:this.now(),order:++this.seq,priority:Math.min(10,Math.max(-10,owner.priority||0))}
     q.abort=()=>{this.queue=this.queue.filter(x=>x!==q);fail(Error('Cancelled wait'));this.drain()}
     signal?.addEventListener('abort',q.abort,{once:true})
     this.queue.push(q)
     this.drain()
   })
 }
 issue(l){
   const token=++this.seq
   l.token=token
   return {id:l.id,token,lease:l.lease,paths:[...l.paths],finish:(state='released')=>{
     if(l.token!==token||!l.busy||l.paths.some(k=>this.active.get(k)!==l))throw Error('Stale lease')
     if(state==='unknown'){
       l.token=null;l.unknown=true
       return this.drain()
     }
     l.busy=false
     if(state==='confirmed'){
       l.expires=this.now()+this.idle
       l.timer=setTimeout(()=>{if(!l.busy&&l.token===token)this.drop(l)},this.idle)
       l.timer.unref?.()
     }else this.drop(l)
     this.drain()
   }}
 }
 drop(l){
   clearTimeout(l.timer)
   for(const k of l.paths)if(this.active.get(k)===l)this.active.delete(k)
 }
 release(owner){
   for(const l of new Set(this.active.values()))if(l.id===identity(owner)&&!l.busy)this.drop(l)
   this.drain()
 }
 drain(){
   const now=this.now(),rank=r=>now-r.at>=this.starve?11:r.priority
   this.queue.sort((a,b)=>rank(b)-rank(a)||a.order-b.order)
   const blocked=new Set()
   for(const r of [...this.queue]){
     const locks=r.paths.map(k=>this.active.get(k))
     if(locks.some(x=>x?.unknown)){
       this.queue.splice(this.queue.indexOf(r),1)
       r.signal?.removeEventListener('abort',r.abort)
       r.fail(Error('Unconfirmed write'));continue
     }
     if(locks.some(x=>x?.busy)||r.paths.some(k=>blocked.has(k))){
       r.paths.forEach(k=>blocked.add(k));continue
     }
     for(const l of locks)if(l)this.drop(l)
     this.queue.splice(this.queue.indexOf(r),1)
     r.signal?.removeEventListener('abort',r.abort)
     const l={id:r.id,paths:r.paths,busy:true,lease:++this.seq}
     for(const k of r.paths)this.active.set(k,l)
     r.ok(this.issue(l))
   }
 }
}
export const locks=new Locks()