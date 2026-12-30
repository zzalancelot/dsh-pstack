import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {chmodSync} from 'node:fs'

export const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const require=(ok,why)=>{if(!ok)throw Error(why)}
const find=(s,id)=>s.todos.find(t=>t.id===id)
const children=(s,t)=>s.todos.filter(c=>c.parent===t.id&&c.state!=='cancelled')
function chain(s,t){
 const list=[]
 for(let i=t;i;i=find(s,i.parent))list.push(i)
 return list
}
function emit(s,t,type,actor,detail={}){
 s.events.push({seq:s.events.length+1,at:Date.now(),id:t.id,revision:t.revision,type,actor,state:t.state,...detail})
}
function cancel(s,t,actor){
 for(const child of children(s,t))cancel(s,child,actor)
 t.state='cancelled'
 emit(s,t,'cancel',actor)
}
const current=t=>t.history.find(v=>v.submissionId===t.current)
function invalidate(s,t,why){
 for(const item of chain(s,t)){
   if(!['submitted','accepted','verified'].includes(item.state))continue
   item.state='stale'
   emit(s,item,'stale','Runtime',{why,submissionId:item.current})
 }
}
function evidence(s,p,t,stage,verifier){
 const kids=children(s,t)
 require(kids.every(c=>c.state==='accepted'&&!c.paused),'children pending')
 const deps=kids.map(current)
 const proof=verifier(p,structuredClone(t),stage,stage==='review'?structuredClone(current(t)):null,structuredClone(deps))
 require(proof&&typeof proof.passed==='boolean','missing check')
 return {proof,children:deps.map(c=>c.submissionId),revision:t.revision,actor:p.id,id:t.id,...stage==='review'?{session:p.session??null}:{}}
}
function wake(s){
 for(const t of s.todos.filter(t=>t.waiting)){
   const group=children(s,t)
   const cancelled=t.state==='cancelled'||t.waitRevision!==t.revision
   if(!cancelled&&chain(s,t).some(c=>c.paused))continue
   if(!cancelled&&group.length===t.waitCount&&group.some(c=>!['accepted','submitted','stale'].includes(c.state)))continue
   t.waiting=false
   emit(s,t,cancelled?'wait_cancelled':'wake',t.executor)
 }
}
function change(s,p,x,verifier){
 const actor=p.id,human=actor==='Human'
 const {action,id,title,priority=0}=x
 const t=find(s,id)
 require(Number.isSafeInteger(priority),'priority')
 if(id!==null){
   require(t&&t.revision===x.revision,'revision')
   require(t.state!=='cancelled','cancelled')
   require(!chain(s,t).some(c=>c.paused&&!(c===t&&['resume','cancel','revise'].includes(action))),'inactive')
 }
 if(action==='batch'){
   require(Array.isArray(x.items)&&x.items.length>0&&x.items.length<=16,'items')
   return x.items.map(title=>change(s,p,{...x,title,action:'offer'},verifier))
 }
 if(action==='offer'){
   require(human?id===null:t?.executor===actor&&['working','changes_requested','stale'].includes(t.state),'executor')
   require(typeof title==='string'&&title.trim()&&title.length<=4096,'title')
   const item={id:s.todos.length+1,parent:id,parentRevision:t?.revision??null,requester:actor,
     executor:null,title,priority,revision:1,state:'open',history:[]}
   s.todos.push(item)
   emit(s,item,action,actor)
   return item
 }
 require(t,'unknown')
 if(action==='wait'){
   require(actor===t.executor&&['working','changes_requested','stale'].includes(t.state)&&!t.waiting&&children(s,t).length,'wait')
   t.waiting=true
   t.waitRevision=t.revision
   t.waitCount=children(s,t).length
 }else if(['verify','submit'].includes(action)){
   require(actor===t.executor,'executor')
   if(action==='verify'){
     require(['working','changes_requested','stale'].includes(t.state),'state')
     const result=evidence(s,p,t,'execute',verifier)
     require(result.proof.passed,'check failed')
     delete t.current
     delete t.review
     t.verification=result
     t.state='verified'
   }else{
     require(t.state==='verified','verification required')
     require(digest(evidence(s,p,t,'execute',verifier))===digest(t.verification),'version')
     t.current=randomUUID()
     t.history.push({...t.verification,submissionId:t.current,session:p.session})
     t.state='submitted'
     delete t.review
   }
 }else if(action==='claim'){
   require(!human&&t.state==='open','unavailable')
   require(!chain(s,t).some(c=>c.executor===actor),'cycle')
   t.executor=actor
   t.state='working'
 }else{
   require(actor===t.requester,'requester')
   if(['review','accept','return'].includes(action)){
     require(t.state==='submitted'&&x.submissionId===t.current,'submission')
     if(action==='review'){
       t.review={...evidence(s,p,t,'review',verifier),submissionId:t.current}
     }else{
       require(t.review?.session===(p.session??null)&&t.review?.submissionId===t.current,'review required')
       if(action==='return'){
         require(typeof x.reason==='string'&&x.reason.trim()&&x.reason.length<2048,'reason')
         t.state='changes_requested'
       }else{
         require(t.review.proof.passed&&digest(t.review)===digest({...evidence(s,p,t,'review',verifier),submissionId:t.current}),'review failed')
         t.state='accepted'
       }
     }
     emit(s,t,action,actor,{submissionId:t.current,reason:x.reason,review:t.review})
     return t
   }
   if(['cancel','revise','pause'].includes(action)&&t.parent)invalidate(s,find(s,t.parent),'child '+action)
   if(action==='cancel'){cancel(s,t,actor);return t}
   if(action==='pause')t.paused=true
   else if(action==='resume'){require(t.paused,'not paused');t.paused=false}
   else if(action==='priority')t.priority=priority
   else if(action==='revise'){
     require(typeof title==='string'&&title.trim()&&title.length<=4096,'title')
     for(const c of children(s,t))cancel(s,c,actor)
     t.paused=false
     t.revision++
     t.title=title
     t.state=t.executor?'working':'open'
     delete t.current
     delete t.review
     delete t.verification
   }else throw Error('unknown action')
 }
 emit(s,t,action,actor,{submissionId:t.current})
 return t
}

// One supervisor owns a private DB. BEGIN IMMEDIATE linearizes takeover and
// commit; a process that survives restart may no longer mutate the pool.
export function pool(file,registry,verifier=()=>{throw Error("missing check")}){
 const db=new DatabaseSync(file,{timeout:3000}),epoch=randomUUID()
 chmodSync(file,0o600)
 db.exec('CREATE TABLE IF NOT EXISTS pool(id INTEGER PRIMARY KEY, data TEXT)')
 const read=()=>JSON.parse(db.prepare('SELECT data FROM pool WHERE id=1').get()?.data??'{"todos":[],"events":[],"ops":{}}')
 const listeners=new Set()
 function snapshot(){
   const s=read()
   return {cursor:s.events.length,todos:s.todos.map(t=>({id:t.id,title:t.title,parent:t.parent,
     requester:t.requester,executor:t.executor,revision:t.revision,priority:t.priority,state:t.state,
     paused:chain(s,t).some(c=>!!c.paused),waiting:!!t.waiting,current:t.current,submissionId:t.current}))}
 }
 function subscribe(cursor,listener){
   require(Number.isSafeInteger(cursor)&&cursor>=0&&cursor<=read().events.length,'cursor')
   const deliver=events=>{
     for(const e of events)if(e.seq>cursor){
       cursor=e.seq
       const {review,...safe}=e
       listener(JSON.parse(JSON.stringify(safe)))
     }
   }
   listeners.add(deliver)
   try{deliver(read().events)}catch(e){listeners.delete(deliver);throw e}
   return ()=>listeners.delete(deliver)
 }
 function tx(fn,boot=false){
   db.exec('BEGIN IMMEDIATE')
   try{
     const s=read()
     require(boot||s.epoch===epoch,'fenced')
     const out=fn(s)
     wake(s)
     db.prepare('INSERT OR REPLACE INTO pool VALUES(1,?)').run(JSON.stringify(s))
     db.exec('COMMIT')
     for(const deliver of listeners)try{deliver(s.events)}catch{listeners.delete(deliver)}
     return structuredClone(out)
   }catch(e){db.exec('ROLLBACK');throw e}
 }
 tx(s=>{s.epoch=epoch},true)
 function refresh(){
   tx(s=>{
     for(const t of [...s.todos].reverse()){
       if(!['verified','submitted','accepted'].includes(t.state))continue
       try{
         const p=registry.lookup(t.executor)
         require(p,'executor unavailable')
         if(digest(evidence(s,p,t,'execute',verifier))===digest(t.verification))continue
       }catch{}
       invalidate(s,t,'version or check')
     }
   })
 }
 function run(handle,x){
   refresh()
   const p=registry.who(handle)
   require(typeof x.operation==='string'&&x.operation.length>0&&x.operation.length<160,'operation')
   return tx(s=>{
     const key=digest([p.id,x.operation]),prior=s.ops[key]
     if(prior){require(prior.hash===digest(x),'operation collision');return prior.result}
     require(!Object.values(s.turns??{}).some(r=>r.idP===p.id&&r.response===undefined),'unconfirmed turn')
     const result=JSON.parse(JSON.stringify(change(s,p,x,verifier)))
     s.ops[key]={hash:digest(x),result}
     return result
   })
 }
 // Durable turn boundary. A missing primary response is never a retry signal.
 function turn(handle,operation,{id,revision,current},instruction,response){
   const p=registry.who(handle)
   require(p.id!=='Human'&&typeof operation==='string'&&operation.length>0&&operation.length<120,'turn operation')
   const key=digest([p.id,operation]),hash=digest([id,revision,current,instruction])
   return tx(s=>{
     s.turns??={}
     const row=s.turns[key]
     if(row){
       require(row.hash===hash,'turn collision')
       if(row.response!==undefined)return row.response
       require(typeof response==='string'&&response.length<=8192&&row.session===p.session,'unconfirmed turn')
       row.response=response
       return response
     }
     require(response===undefined,'missing dispatch')
     require(!Object.values(s.turns).some(r=>r.idP===p.id&&r.response===undefined),'unconfirmed turn')
     const t=find(s,id)
     require(t&&t.revision===revision&&t.current===current&&t.state!=='cancelled'&&
       !chain(s,t).some(c=>c.paused)&&!t.waiting,'inactive turn')
     require(t.executor===p.id||t.requester===p.id||t.state==='open'&&!chain(s,t).some(c=>c.executor===p.id),'turn authority')
     s.turns[key]={hash,idP:p.id,session:p.session,id,revision}
   })
 }
 function available(handle){
   const {id}=registry.who(handle),s=read()
   return s.todos.filter(t=>t.state==='open'&&!chain(s,t).some(c=>c.paused||c.executor===id))
     .sort((a,b)=>b.priority-a.priority||a.id-b.id)
 }
 return {read,run,turn,refresh,available,subscribe,snapshot,close:()=>db.close()}
}
