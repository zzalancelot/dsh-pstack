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
function change(s,p,x){
 const actor=p.id,human=actor==='Human'
 const {action,id,title,priority=0}=x
 const t=find(s,id)
 require(Number.isSafeInteger(priority),'priority')
 if(id!==null){
   require(t&&t.revision===x.revision,'revision')
   require(t.state!=='cancelled','cancelled')
   require(!chain(s,t).some(c=>c.paused&&!(c===t&&['resume','cancel','revise'].includes(action))),'inactive')
 }
 if(action==='offer'){
   require(human?id===null:t?.executor===actor&&t.state==='working','executor')
   require(typeof title==='string'&&title.trim()&&title.length<=4096,'title')
   const item={id:s.todos.length+1,parent:id,parentRevision:t?.revision??null,requester:actor,
     executor:null,title,priority,revision:1,state:'open',history:[]}
   s.todos.push(item)
   emit(s,item,action,actor)
   return item
 }
 require(t,'unknown')
 if(action==='claim'){
   require(!human&&t.state==='open','unavailable')
   require(!chain(s,t).some(c=>c.executor===actor),'cycle')
   t.executor=actor
   t.state='working'
 }else{
   require(actor===t.requester,'requester')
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
   }else throw Error('unknown action')
 }
 emit(s,t,action,actor)
 return t
}

// One supervisor owns a private DB. BEGIN IMMEDIATE linearizes takeover and
// commit; a process that survives restart may no longer mutate the pool.
export function pool(file,registry){
 const db=new DatabaseSync(file,{timeout:3000}),epoch=randomUUID()
 chmodSync(file,0o600)
 db.exec('CREATE TABLE IF NOT EXISTS pool(id INTEGER PRIMARY KEY, data TEXT)')
 const read=()=>JSON.parse(db.prepare('SELECT data FROM pool WHERE id=1').get()?.data??'{"todos":[],"events":[],"ops":{}}')
 function tx(fn,boot=false){
   db.exec('BEGIN IMMEDIATE')
   try{
     const s=read()
     require(boot||s.epoch===epoch,'fenced')
     const out=fn(s)
     db.prepare('INSERT OR REPLACE INTO pool VALUES(1,?)').run(JSON.stringify(s))
     db.exec('COMMIT')
     return structuredClone(out)
   }catch(e){db.exec('ROLLBACK');throw e}
 }
 tx(s=>{s.epoch=epoch},true)
 function run(handle,x){
   const p=registry.who(handle)
   require(typeof x.operation==='string'&&x.operation.length>0&&x.operation.length<160,'operation')
   return tx(s=>{
     const key=digest([p.id,x.operation]),prior=s.ops[key]
     if(prior){require(prior.hash===digest(x),'operation collision');return prior.result}
     const result=structuredClone(change(s,p,x))
     s.ops[key]={hash:digest(x),result}
     return result
   })
 }
 function available(handle){
   const {id}=registry.who(handle),s=read()
   return s.todos.filter(t=>t.state==='open'&&!chain(s,t).some(c=>c.paused||c.executor===id))
     .sort((a,b)=>b.priority-a.priority||a.id-b.id)
 }
 return {read,run,available,close:()=>db.close()}
}
