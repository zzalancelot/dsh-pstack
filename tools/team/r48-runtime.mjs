import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {files,version} from './r48-files.mjs'
import {slots} from './r48-slots.mjs'

export function runtime(root,api,max=200){
 const record=api.record,resources=slots(record),io=files(root,resources,record,api.read().events)
 const active=new Map(),seen=new Set()
 let stopped=false,reserved=0,used=0
 function stop(reason){
   if(stopped)return
   stopped=true
   record('global-stop',{reason})
   resources.stop()
   for(const j of active.values())j.abort.abort()
 }
 function open(h,t,scope){
   api.check(h,t)
   assert.ok(!stopped&&!active.has(t.id))
   const abort=new AbortController(),signal=abort.signal
   const check=()=>{
     assert.ok(!stopped&&!signal.aborted,'inactive')
     return api.check(h,t)
   }
   const j={abort,t,h,check,scope}
   active.set(t.id,j)
   function fail(reason){
     if(!active.delete(t.id))return
     io.lost(t.id)
     abort.abort()
     try{api.report(h,t,'blocked',reason)}catch{record('late',{task:t.id,reason})}
   }
   async function model(id,fn,agent=t.session){
     check()
     if(seen.has(id))throw Error('replayed request')
     seen.add(id)
     return resources.use('model',t,async()=>{
       check()
       if(used+reserved>=max){stop('budget');throw Error('budget')}
       reserved++
       record('request',{id,task:t.id,p:t.owner,agent})
       let result
       try{
         result=await fn()
         assert.equal(result.tokens,9,'synthetic meter')
       }catch(e){stop('meter');throw e}
       reserved--;used++
       record('settle',{id,task:t.id,p:t.owner,tokens:result.tokens})
       check()
       return result
     },signal)
   }
   async function deliver(checker,outputs=scope){
     check()
     assert.ok(![...io.tickets.values()].some(r=>r.data.task===t.id),'pending write')
     const evidence=await resources.use('check',t,async()=>{
       const stamps=()=>scope.map(file=>({file,digest:version(root,file)}))
       const before=stamps()
       assert.ok(before.length&&before.every(x=>x.digest&&!io.quarantine.has(x.file)))
       const contents=Object.fromEntries(scope.map(f=>[f,readFileSync(join(root,f),'utf8')]))
       assert.equal(await checker(contents),true,'check failed')
       assert.deepEqual(stamps(),before)
       assert.ok(outputs.every(f=>scope.includes(f)))
       return {passed:true,files:before.filter(v=>outputs.includes(v.file)),inputs:before}
     },signal)
     check()
     api.submit(h,t,evidence)
     active.delete(t.id)
   }
   return Object.assign(j,{fail,model,deliver,signal})
 }
 const unsubscribe=api.subscribe(api.read().events.length,e=>{
   if(e.type==='priority')resources.adjust(e.task,e.priority)
   if(['pause','cancel','revise','append'].includes(e.type))active.get(e.task)?.abort.abort()
 })
 return {active,resources,io,open,stop,unsubscribe,
   stats:()=>({used,reserved,stopped,peak:resources.peak,residual:resources.residual,active:active.size})}
}
