import {DatabaseSync} from 'node:sqlite'
import {randomUUID,createHash} from 'node:crypto'
import {statSync,realpathSync,chmodSync} from 'node:fs'
import assert from 'node:assert/strict'
import {version} from './r48-files.mjs'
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
 const listeners=new Set()
 function subscribe(cursor,callback){
   assert.ok(Number.isSafeInteger(cursor)&&cursor>=0&&cursor<=read().events.length)
   const listener=events=>{
     for(const e of events)if(e.seq>cursor){
       cursor=e.seq
       callback(structuredClone(e))
     }
   }
   listeners.add(listener)
   try{listener(read().events)}catch(e){listeners.delete(listener);throw e}
   return ()=>listeners.delete(listener)
 }
 function tx(fn,boot=false){
   db.exec('BEGIN IMMEDIATE')
   try{
     const s=read()??{project,todos:[],events:[],ops:{},sessions:{},used:[]}
     assert.deepEqual(s.project,project)
     assert.deepEqual(physical(root),project)
     if(!boot)assert.equal(s.epoch,epoch,'fenced')
     s.pending??=[]
     s.unknown??=[]
     invalidate(s)
     const value=fn(s)
     invalidate(s)
     db.prepare('INSERT OR REPLACE INTO state VALUES(1,?)').run(JSON.stringify(s))
     db.exec('COMMIT')
     for(const fn of listeners)try{fn(s.events)}catch{listeners.delete(fn)}
     return structuredClone(value)
   }catch(e){db.exec('ROLLBACK');throw e}
 }
 tx(s=>{
   s.epoch=epoch;s.sessions={}
   for(const entry of s.pending)s.unknown.push(...entry.files)
   s.pending=[]
   emit(s,'boot')
   for(const t of s.todos)if(['claimed','running'].includes(t.state)||t.draining){
     delete t.draining
     if(t.state==='cancelled')continue
     t.state='blocked';t.reason='interrupted: reconcile before resume';t.generation++
     emit(s,'blocked',{task:t.id,reason:t.reason})
   }
 },true)
 function unsafe(s,file){
   return s.unknown.includes(file)||s.pending.some(e=>e.files.includes(file))
 }
 function refresh(){tx(()=>{})}
 function bindings(s,t){
   return t.deps.map(id=>{
     const d=s.todos[id-1]
     return {id,revision:d.revision,submission:d.submission,proof:hash(d.evidence??null)}
   })
 }
 function current(s,t){
   return t.deps.every(id=>['submitted','accepted'].includes(s.todos[id-1].state))&&hash(t.frozen??[])===hash(bindings(s,t))
 }
 function invalidate(s){
     // Dependencies only point backwards, so a forward pass also fences descendants.
     for(const t of s.todos)if(['running','claimed'].includes(t.state)&&!current(s,t)){
       if(t.state==='running')t.draining={revision:t.revision,generation:t.generation,session:t.session}
       t.state='blocked';t.reason='dependency changed';t.generation++
       emit(s,'dependency-changed',{task:t.id,revision:t.revision})
     }else if(['submitted','accepted'].includes(t.state)){
       let fresh=false
       try{fresh=(t.evidence.inputs??t.evidence.files).every(f=>!unsafe(s,f.file)&&version(root,f.file)===f.digest)}catch{}
       if(!fresh||!current(s,t)){
         t.recheck=!!t.evidence.contribution&&current(s,t)&&s.pending.some(p=>p.files.includes(t.evidence.files[0].file)&&p.before?.[0]===t.evidence.files[0].digest)
         t.state='stale';t.reason='version changed'
         emit(s,'stale',{task:t.id,reason:t.reason})
       }
     }
 }
 function snapshot(){
   refresh()
   const {events,todos}=read()
   const slots=new Map(),queue=new Map(),locks=new Map(),waits=new Map(),progress=new Map()
   const unknown=new Set(),preemptions=[]
   for(const e of events){
     if(e.type==='boot'){
       for(const l of locks.values())for(const f of l.files)unknown.add(f)
       locks.clear();slots.clear();queue.clear();waits.clear()
     }
     if(e.type==='queue')queue.set(e.id,e)
     if(e.type==='start'){slots.set(e.id,e);queue.delete(e.id)}
     if(e.type==='end')slots.delete(e.id)
     if(e.type==='drop')queue.delete(e.id)
     if(e.type==='preempt')preemptions.push(e)
     if(e.type==='file-wait')waits.set(e.op,e)
     if(['file-wake','file-drop'].includes(e.type))waits.delete(e.op)
     if(e.type==='dispatch')locks.set(e.op,e)
     if(['confirmed','unknown'].includes(e.type))locks.delete(e.op)
     if(e.type==='reconciled')unknown.delete(e.file)
     if(e.type==='unknown')for(const f of e.files)unknown.add(f)
     if(['read','confirmed','settle','submitted','revalidated','blocked','stale'].includes(e.type))progress.set(e.task,e)
   }
   return {cursor:events.length,todos:todos.map(t=>({...t,progress:progress.get(t.id),
     dependencies:t.deps.filter(id=>!['submitted','accepted'].includes(todos[id-1].state))})),
     slots:[...slots.values()],queue:[...queue.values()],locks:[...locks.values()],
     waits:[...waits.values()],quarantine:[...unknown],preemptions}
 }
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
   refresh()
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
         if(action==='resume')assert.ok(['paused','blocked','stale'].includes(t.state),'explicit hold required')
         else if(action==='append'||action==='revise'){
           t.inputs=action==='append'?[...t.inputs,text]:[text]
           t.revision++
         }else assert.ok(['pause','cancel'].includes(action),'command')
         if(t.state==='running')t.draining={revision:x.revision,generation:t.generation,session:t.session}
         t.generation++
         t.state=action==='cancel'?'cancelled':action==='pause'?'paused':'open'
         delete t.owner;delete t.session;delete t.reason;delete t.evidence;delete t.submission;delete t.frozen
       }
     }
     emit(s,action,{task:t.id,revision:t.revision,state:t.state,priority:t.priority})
     return t
   }))
 }
 function claim(h,id,revision,op){
   refresh()
   return tx(s=>{
     const a=who(s,h)
     assert.ok(op)
     return once(s,[a.session,op],[id,revision],()=>{
       const t=s.todos.find(t=>t.id===id)
       assert.ok(t?.state==='open'&&t.revision===revision,'unavailable')
       assert.ok(!t.draining,'draining')
       assert.ok(!s.todos.some(c=>c.draining?.session===a.session||c.owner===a.p&&['claimed','running'].includes(c.state)),'busy')
       assert.ok(t.deps.every(d=>['submitted','accepted'].includes(s.todos[d-1].state)),'dependency')
       Object.assign(t,{frozen:bindings(s,t),state:'claimed',owner:a.p,session:a.session,generation:t.generation+1})
       emit(s,'claim',{task:id,revision,generation:t.generation,frozen:t.frozen,...a})
       return t
     })
   })
 }
 function valid(s,h,v,status='running'){
   const a=who(s,h),t=s.todos[v.id-1]
   assert.ok(t?.state===status&&v.session===a.session&&t.session===a.session&&t.revision===v.revision&&t.generation===v.generation,'stale receipt')
   assert.ok(current(s,t),'dependency changed')
   return t
 }
 function activate(h,v){
   return tx(s=>{
     const t=valid(s,h,v,'claimed')
     t.state='running'
     emit(s,'activated',{task:t.id,session:t.session,revision:t.revision,generation:t.generation})
     return t
   })
 }
 function release(h,v){
   return tx(s=>{
     const a=who(s,h),t=s.todos[v.id-1],d=t?.draining
     if(!d||d.generation!==v.generation||d.revision!==v.revision||d.session!==a.session)return
     delete t.draining
     emit(s,'drained',{task:t.id,...d,state:t.state})
   })
 }
 function report(h,v,state,reason){
   return tx(s=>{
     const t=valid(s,h,v,s.todos[v.id-1]?.state==='claimed'?'claimed':'running')
     assert.ok(state==='blocked'&&reason,'report')
     t.state=state;t.reason=reason
     emit(s,state,{task:t.id,p:t.owner,reason})
   })
 }
 // A contribution can move to another digest only through a gap-free
 // chain of receipt-backed, single-line additions by distinct writers.
 function lineage(s,t,file,digest,label){
   const rows=s.events.filter(e=>['confirmed','unknown'].includes(e.type)&&e.files.includes(file))
   const i=rows.findLastIndex(e=>e.task===t.id&&e.generation===t.generation&&e.revision===t.revision)
   assert.ok(i>=0,'no contribution')
   const chain=rows.slice(i)
   for(const [n,e] of chain.entries()){
     assert.ok(e.type==='confirmed'&&e.append&&e.files.length===1,'unproven change')
     if(n)assert.ok(e.task!==t.id&&e.append.base===chain[n-1].after[0]&&e.append.label!==label,'incompatible')
     else assert.equal(e.append.label,label)
   }
   assert.equal(chain.at(-1).after[0],digest,'unconfirmed digest')
   return {label,source:chain[0].op,line:chain[0].append.line,ops:chain.map(e=>e.op)}
 }
 function submit(h,v,evidence,label,previous){
   refresh()
   return tx(s=>{
     const t=valid(s,h,v,previous?'stale':'running')
     if(previous)assert.ok(label&&previous===t.submission&&t.evidence.contribution?.label===label&&t.recheck,'review fenced')
     if(label){
       assert.equal(evidence.files.length,1)
       assert.equal(evidence.inputs.length,1)
       const [{file,digest}]=evidence.files
       const contribution=lineage(s,t,file,digest,label)
       if(previous)assert.ok(contribution.source===t.evidence.contribution.source&&digest!==t.evidence.files[0].digest,'no new version')
       evidence={...evidence,contribution}
     }
     assert.ok(evidence?.passed&&evidence.inputs?.length&&evidence.inputs.every(x=>!unsafe(s,x.file)&&version(root,x.file)===x.digest)&&evidence.files?.length&&evidence.files.every(({file,digest})=>
       label||s.events.some(e=>e.type==='confirmed'&&e.task===t.id&&e.generation===t.generation&&e.files.includes(file)&&e.after[e.files.indexOf(file)]===digest)),'unverified')
     assert.ok(evidence.files.every(x=>evidence.inputs.some(v=>v.file===x.file&&v.digest===x.digest)),'incomplete scope')
     t.state='submitted';t.evidence=evidence;t.submission=randomUUID()
     delete t.reason;delete t.recheck
     emit(s,previous?'revalidated':'submitted',{previous,task:t.id,p:t.owner,revision:t.revision,submission:t.submission,frozen:t.frozen,evidence})
   })
 }
 function reconcile(file,digest,reason){
   return tx(s=>{
     assert.ok(reason?.trim()&&s.unknown.includes(file)&&!s.pending.some(e=>e.files.includes(file)),'not quarantined')
     assert.equal(version(root,file),digest,'inspection changed')
     s.unknown=s.unknown.filter(f=>f!==file)
     emit(s,'reconciled',{file,digest,reason})
   })
 }
 function record(type,data){
   return tx(s=>{
     if(type==='dispatch'&&data.generation!=null){
       const t=s.todos[data.task-1]
       assert.ok(t?.state==='running'&&t.generation===data.generation&&t.revision===data.revision&&current(s,t),'stale dispatch')
     }
     if(type==='dispatch'){
       assert.ok(data.op&&data.files.every(f=>!unsafe(s,f))&&!s.events.some(e=>e.type==='dispatch'&&e.op===data.op),'unsafe dispatch')
       s.pending.push(data)
     }
     if(['confirmed','unknown'].includes(type)){
       const index=s.pending.findIndex(v=>v.op===data.op)
       assert.ok(index>=0,'late receipt')
       const [item]=s.pending.splice(index,1)
       for(const field of ['files','task','agent','generation','revision'])assert.deepEqual(data[field],item[field])
       if(type==='unknown')s.unknown.push(...item.files)
     }
     emit(s,type,data)
   })
 }
 return {read,snapshot,subscribe,control,bind,claim,activate,release,report,submit,reconcile,check:(h,v)=>{
   refresh()
   const s=read();assert.equal(s.epoch,epoch,'fenced');return valid(s,h,v)
 },
   record,close:()=>db.close()}
}
