import {Locks,canonical,identity} from './todo-locks.mjs'
import {lstatSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
export const checksum=bytes=>createHash('sha256').update(bytes).digest('hex')
export function version(root,file){
 assert.match(file,/^[a-z][a-z0-9_-]*\.txt$/)
 canonical(root,file)
 const path=join(root,file),st=lstatSync(path,{throwIfNoEntry:false})
 if(!st)return null
 assert.ok(st.isFile()&&st.size<=65536&&readdirSync(root).includes(file),'alias')
 return checksum(readFileSync(path))
}
export function files(root,slots,record,old=[]){
 const locks=new Locks(),reads=new Map(),tickets=new Map(),quarantine=new Set()
 for(const e of old){
   if(e.type==='reconciled')quarantine.delete(e.file)
   if(e.type==='dispatch')for(const file of e.files)quarantine.add(file)
   if(e.type==='confirmed')for(const file of e.files)quarantine.delete(file)
 }
 const owner=(t,agent)=>({agent,task:t.id,coordinator:root,generation:t.generation,revision:t.revision,priority:t.priority})
 function observe(t,agent,file,before){
   const after=version(root,file)
   assert.equal(after,before,'changed during read')
   reads.set(identity(owner(t,agent))+file,after)
   record('read',{task:t.id,agent,file,after})
 }
 async function begin(t,agent,op,names,scope,check,signal,beforeGrant){
   const group=[...new Set(names)].sort()
   assert.ok(group.length&&group.every(f=>scope.includes(f)&&!quarantine.has(f)),'scope or quarantine')
   group.forEach(f=>version(root,f))
   const o=owner(t,agent),id=identity(o),data={op,task:t.id,agent,files:group,revision:t.revision,generation:t.generation}
   check()
   const request=locks.acquire(root,group,o,signal)
   const waiting=locks.queue.some(q=>q.id===id)
   if(waiting)record('file-wait',{...data,holders:[...new Set(group.map(f=>locks.active.get(canonical(root,f))?.id).filter(Boolean))]})
   let lease
   try{lease=await request}catch(e){record('file-drop',data);throw e}
   if(waiting)record('file-wake',data)
   let release
   try{
     release=await slots.acquire('write',t,signal)
     check()
     const before=group.map(file=>version(root,file))
     if(before.some((v,i)=>(reads.get(id+group[i])??null)!==v)){
       record('reread',data)
       throw Error('read current file and regenerate')
     }
     await beforeGrant?.()
     check()
     assert.ok(!signal?.aborted&&!tickets.has(op))
     assert.deepEqual(group.map(f=>version(root,f)),before,'external edit')
     const original=group.length===1&&before[0]?readFileSync(join(root,group[0])):null
     record('dispatch',{...data,before})
     tickets.set(op,{lease,release,data,id,check,before,original})
   }catch(e){release?.('rejected');lease.finish();throw e}
 }
 function finish(op,ok){
   const ticket=tickets.get(op)
   assert.ok(ticket,'late receipt')
   tickets.delete(op)
   const {lease,release,data,id,check}=ticket
   let after
   try{check();after=data.files.map(f=>version(root,f));if(after.includes(null))ok=false}catch{ok=false}
   if(ok&&ticket.original){
     const bytes=readFileSync(join(root,data.files[0]))
     const old=ticket.original
     if(checksum(old)===ticket.before[0]&&checksum(bytes)===after[0]&&bytes.subarray(0,old.length).equals(old)&&old.at(-1)===10){
       const line=bytes.subarray(old.length).toString()
       const match=/^([A-Z]+): ([^\r\n]+)\n$/.exec(line)
       if(match&&match[2].trim().length>=8&&!old.toString().split('\n').some(x=>x.startsWith(match[1]+':')))
         data.append={label:match[1],line:checksum(line),base:ticket.before[0]}
     }
   }
   if(ok)data.files.forEach((f,i)=>reads.set(id+f,after[i]))
   else data.files.forEach(f=>quarantine.add(f))
   record(ok?'confirmed':'unknown',{...data,after})
   release(ok?'ok':'unknown')
   lease.finish(ok?'released':'unknown')
   result.onEnd?.(data.task)
   return ok
 }
 function inspected(file){
   quarantine.delete(file)
   const lock=locks.active.get(canonical(root,file))
   if(lock?.unknown)locks.active.delete(canonical(root,file))
 }
 const result={observe,begin,finish,quarantine,tickets,locks,inspected,
   forget(t,agent,file){reads.delete(identity(owner(t,agent))+file)},
   lost(task){for(const [op,r] of tickets)if(r.data.task===task)finish(op,false)}}
 return result
}
