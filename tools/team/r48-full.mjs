import {DatabaseSync} from 'node:sqlite'
import {randomUUID,createHash} from 'node:crypto'
import {statSync,realpathSync,chmodSync} from 'node:fs'
import assert from 'node:assert/strict'
export const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
export function physical(path){
 const {dev,ino}=statSync(path)
 return {root:realpathSync(path),dev,ino}
}
// Only the supervisor holds this object. CLI processes see neither DB nor handles.
export function full(file,root){
 const project=physical(root),epoch=randomUUID(),db=new DatabaseSync(file,{timeout:3000})
 assert.equal(project.root,root)
 chmodSync(file,0o600)
 db.exec('CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY,body TEXT)')
 const read=()=>JSON.parse(db.prepare('SELECT body FROM state WHERE id=1').get()?.body??'null')
 const emit=(s,type,data={})=>s.events.push({...data,seq:s.events.length+1,at:Date.now(),type})
 function tx(fn,boot=false){
   db.exec('BEGIN IMMEDIATE')
   try{
     const s=read()??{project,todos:[],events:[],ops:{},sessions:{},used:[]}
     assert.deepEqual(s.project,project)
     assert.deepEqual(physical(root),project)
     if(!boot)assert.equal(s.epoch,epoch,'fenced')
     const value=fn(s)
     db.prepare('INSERT OR REPLACE INTO state VALUES(1,?)').run(JSON.stringify(s))
     db.exec('COMMIT')
     return structuredClone(value)
   }catch(e){db.exec('ROLLBACK');throw e}
 }
 tx(s=>{s.epoch=epoch;s.sessions={};emit(s,'boot')},true)
 const handles=new WeakMap()
 function bind(p,event,path){
   assert.match(p,/^[1-9]\d*P$/)
   assert.ok(event.kind==='input'&&event.primary&&!event.parent&&event.session)
   assert.deepEqual(physical(path),project)
   const handle=Object.freeze({})
   tx(s=>{
     assert.ok(!s.used.includes(event.session)&&!s.sessions[p],'identity')
     s.used.push(event.session)
     s.sessions[p]=event.session
     emit(s,'session',{p,session:event.session,project})
   })
   handles.set(handle,{p,session:event.session})
   return handle
 }
 function who(s,h){
   const a=handles.get(h)
   assert.ok(a&&s.sessions[a.p]===a.session,'identity')
   return a
 }
 function once(s,key,x,fn){
   const k=hash(key),v=s.ops[k]
   if(v){assert.equal(v.hash,hash(x),'operation collision');return v.result}
   const result=JSON.parse(JSON.stringify(fn()))
   s.ops[k]={hash:hash(x),result}
   return result
 }
 function control(x){
   assert.ok(typeof x.op==='string'&&x.op.length)
   return tx(s=>once(s,['human',x.op],x,()=>{
     const {action,text,priority=0,deps=[]}=x
     assert.ok(Number.isSafeInteger(priority))
     if(['create','append','revise'].includes(action))assert.ok(typeof text==='string'&&text.trim())
     let t=s.todos.find(t=>t.id===x.id)
     if(action==='create'){
       assert.ok(deps.every(d=>s.todos.some(t=>t.id===d)))
       t={id:s.todos.length+1,revision:1,generation:0,inputs:[text],priority,deps,state:'open'}
       s.todos.push(t)
     }else{
       assert.ok(t&&t.revision===x.revision&&t.state!=='cancelled','version')
       if(action==='priority')t.priority=priority
       else if(action==='confirm'){assert.equal(t.state,'submitted');t.state='accepted'}
       else{
         if(action==='resume')assert.ok(['paused','blocked'].includes(t.state),'explicit hold required')
         else if(action==='append'||action==='revise'){
           t.inputs=action==='append'?[...t.inputs,text]:[text]
           t.revision++
         }else assert.ok(['pause','cancel'].includes(action),'command')
         t.generation++
         t.state=action==='cancel'?'cancelled':action==='pause'?'paused':'open'
         delete t.owner;delete t.session;delete t.reason;delete t.evidence
       }
     }
     emit(s,action,{task:t.id,revision:t.revision,state:t.state,priority:t.priority})
     return t
   }))
 }
 function claim(h,id,revision,op){
   return tx(s=>{
     const a=who(s,h)
     assert.ok(op)
     return once(s,[a.session,op],[id,revision],()=>{
       const t=s.todos.find(t=>t.id===id)
       assert.ok(t?.state==='open'&&t.revision===revision,'unavailable')
       assert.ok(!s.todos.some(c=>c.owner===a.p&&c.state==='running'),'busy')
       assert.ok(t.deps.every(d=>['submitted','accepted'].includes(s.todos[d-1].state)),'dependency')
       Object.assign(t,{state:'running',owner:a.p,session:a.session,generation:t.generation+1})
       emit(s,'claim',{task:id,revision,generation:t.generation,...a})
       return t
     })
   })
 }
 function valid(s,h,v){
   const a=who(s,h),t=s.todos[v.id-1]
   assert.ok(t?.state==='running'&&t.session===a.session&&t.revision===v.revision&&t.generation===v.generation,'stale receipt')
   return t
 }
 function report(h,v,state,reason){
   return tx(s=>{
     const t=valid(s,h,v)
     assert.ok(state==='blocked'&&reason,'report')
     t.state=state;t.reason=reason
     emit(s,state,{task:t.id,p:t.owner,reason})
   })
 }
 function submit(h,v,evidence){
   return tx(s=>{
     const t=valid(s,h,v)
     assert.ok(evidence?.passed&&evidence.files?.length&&evidence.files.every(({file,digest})=>
       s.events.some(e=>e.type==='confirmed'&&e.task===t.id&&e.generation===t.generation&&e.files.includes(file)&&e.after[e.files.indexOf(file)]===digest)),'unverified')
     t.state='submitted';t.evidence=evidence
     emit(s,'submitted',{task:t.id,p:t.owner,revision:t.revision,evidence})
   })
 }
 return {read,control,bind,claim,report,submit,check:(h,v)=>{
   const s=read();assert.equal(s.epoch,epoch,'fenced');return valid(s,h,v)
 },
   record:(type,data)=>tx(s=>emit(s,type,data)),close:()=>db.close()}
}
