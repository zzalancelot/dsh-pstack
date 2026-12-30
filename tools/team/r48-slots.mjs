import assert from 'node:assert/strict'
export const limits={model:2,write:2,check:1}
export function slots(record,starve=6){
 const queue=[],running=new Map(),priority=new Map(),peak={model:0,write:0,check:0}
 let seq=0,stopped=false
 const rank=q=>q.skips>=starve?Infinity:priority.get(q.task)??q.priority
 function event(type,q,extra={}){
   const {kind,task,agent,id,binding}=q
   record(type,{kind,task,agent,id,...binding,active:[...running.values()].filter(v=>v.kind===kind).length,...extra})
 }
 function drain(){
   if(stopped)return
   for(const [kind,max] of Object.entries(limits)){
     while([...running.values()].filter(q=>q.kind===kind).length<max){
       const group=queue.filter(q=>q.kind===kind).sort((a,b)=>rank(b)-rank(a)||a.id-b.id)
       const q=group.shift()
       if(!q)break
       queue.splice(queue.indexOf(q),1)
       q.signal?.removeEventListener('abort',q.cancel)
       for(const other of group){
         if(other.id<q.id)event('preempt',other,{by:q.task})
         other.skips++
       }
       running.set(q.id,q)
       peak[kind]=Math.max(peak[kind],[...running.values()].filter(r=>r.kind===kind).length)
       event('start',q)
       q.resolve((status='ok')=>{
         assert.ok(running.delete(q.id),'duplicate release')
         event('end',q,{status})
         drain()
       })
     }
   }
 }
 function acquire(kind,{id:task,owner:agent,priority=0,session,revision,generation},signal){
   assert.ok(Object.hasOwn(limits,kind)&&task&&agent)
   if(stopped||signal?.aborted)return Promise.reject(Error('stopped'))
   return new Promise((resolve,reject)=>{
     const q={binding:{session,revision,generation},id:++seq,kind,task,agent,priority,signal,resolve,reject,skips:0}
     q.cancel=()=>{
       const i=queue.indexOf(q)
       if(i===-1)return
       queue.splice(i,1)
       event('drop',q)
       reject(Error('cancelled'))
     }
     signal?.addEventListener('abort',q.cancel,{once:true})
     queue.push(q)
     event('queue',q)
     drain()
   })
 }
 async function use(kind,t,job,signal){
   const done=await acquire(kind,t,signal)
   let status='failed'
   try{
     if(stopped||signal?.aborted)throw Error('stopped')
     const result=await job()
     status='ok'
     return result
   }finally{done(status)}
 }
 return {use,acquire,peak,adjust(task,value){priority.set(task,value);drain()},
   stop(){stopped=true;for(const q of [...queue])q.cancel()},
   get residual(){return running.size+queue.length}}
}
