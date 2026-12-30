import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {files,version} from './r48-files.mjs'
import {slots} from './r48-slots.mjs'

export function runtime(root,api,max=200,dynamic=false){
 const record=api.record,resources=slots(record),io=files(root,resources,record,api.read().events)
 const active=new Map(),seen=new Set()
 let stopped=false,reserved=0,used=0,cause
 function stop(reason){
   if(stopped)return
   stopped=true
   cause=reason
   record('global-stop',{reason})
   resources.stop()
   for(const j of active.values())j.abort.abort()
   result.onStop?.(reason)
 }
 const policies=new Map(),reviews=new Set()
 async function drainReviews(){while(reviews.size)await Promise.allSettled([...reviews])}
 function schedule(e){
   for(const [id,policy] of policies){
     const {h,t,file,verify,label}=policy
     const old=api.read().todos[id-1]
     if(old.state!=='stale'||!old.recheck||!e.files.includes(file)||stopped)continue
     policies.delete(id)
     const run=Promise.resolve().then(async()=>{
       const proof=await verify()
       assert.ok(!stopped)
       api.submit(h,t,proof,label,old.submission)
       policies.set(id,policy)
     }).catch(()=>record('review-required',{task:id,previous:old.submission})).finally(()=>reviews.delete(run))
     reviews.add(run)
   }
 }
 function open(h,t,scope,label){
   if(stopped||active.has(t.id)||!Array.isArray(scope)){
     if(!active.has(t.id))api.report(h,t,'blocked','startup failed')
     throw Error('unavailable')
   }
   t=api.activate(h,t)
   const abort=new AbortController(),signal=abort.signal
   const check=()=>{
     assert.ok(!stopped&&!signal.aborted,'inactive')
     return api.check(h,t)
   }
   const j={abort,t,h,check,scope}
   active.set(t.id,j)
   let inFlight=0
   function retire(){
     if(!signal.aborted||inFlight||active.get(t.id)!==j||[...io.tickets.values()].some(r=>r.data.task===t.id))return
     active.delete(t.id)
     api.release(h,t)
   }
   function fail(reason){
     if(active.get(t.id)!==j)return
     try{api.report(h,t,'blocked',reason)}catch{record('late',{task:t.id,reason})}
     abort.abort()
     io.lost(t.id)
     retire()
   }
   function track(fn){
     return async(...args)=>{
       inFlight++
       try{return await fn(...args)}finally{inFlight--;retire()}
     }
   }
   async function model(id,fn,agent=t.session){
     check()
     if(seen.has(id))throw Error('replayed request')
     seen.add(id)
     return resources.use('model',t,async()=>{
       check()
       if(used+reserved>=max){stop('budget');throw Error('budget')}
       reserved++
       record('request',{id,task:t.id,p:t.owner,agent,session:t.session,revision:t.revision,generation:t.generation})
       let result
       try{
         result=await fn()
         if(dynamic)assert.ok(Number.isSafeInteger(result.tokens)&&result.tokens>0,'dynamic meter')
         else assert.equal(result.tokens,9,'synthetic meter')
       }catch(e){stop('meter');throw e}
       reserved--;used++
       record('settle',{id,task:t.id,p:t.owner,tokens:result.tokens,session:t.session,revision:t.revision,generation:t.generation})
       if(!result.terminal||!signal.aborted||stopped)check()
       return result
     },signal)
   }
   async function deliver(checker,outputs=scope){
     check()
     assert.ok(![...io.tickets.values()].some(r=>r.data.task===t.id),'pending write')
     const verify=()=>resources.use('check',t,async()=>{
       const stamps=()=>scope.map(file=>({file,digest:version(root,file)}))
       const offset=api.read().events.length
       const before=stamps()
       assert.ok(before.length&&before.every(x=>x.digest&&!io.quarantine.has(x.file)))
       const contents=Object.fromEntries(scope.map(f=>[f,readFileSync(join(root,f),'utf8')]))
       assert.equal(await checker(contents),true,'check failed')
       assert.deepEqual(stamps(),before)
       assert.ok(!api.read().events.slice(offset).some(e=>['dispatch','confirmed','unknown'].includes(e.type)&&e.files.some(f=>scope.includes(f))),'write during check')
       assert.ok(outputs.every(f=>scope.includes(f)))
       return {passed:true,files:before.filter(v=>outputs.includes(v.file)),inputs:before}
     },signal)
     const evidence=await verify()
     check()
     api.submit(h,t,evidence,label)
     if(label)policies.set(t.id,{h,t,file:scope[0],verify,label})
     active.delete(t.id)
   }
   return Object.assign(j,{fail,model:track(model),deliver:track(deliver),signal,retire,
     pin(){inFlight++;let held=true;return ()=>{if(held){held=false;inFlight--;retire()}}}})
 }
 io.onEnd=task=>active.get(task)?.retire()
 const unsubscribe=api.subscribe(api.read().events.length,e=>{
   if(e.type==='confirmed')schedule(e)
   if(e.type==='reconciled')io.inspected(e.file)
   if(e.type==='priority')resources.adjust(e.task,e.priority)
   if(['pause','cancel','revise','append','dependency-changed'].includes(e.type)){
     const j=active.get(e.task)
     j?.abort.abort()
     if(j)queueMicrotask(()=>j.retire())
   }
 })
 const result={drainReviews,active,resources,io,open,stop,unsubscribe,
   stats:()=>({used,reserved,stopped,cause,peak:resources.peak,residual:resources.residual,active:active.size})}
 return result
}
