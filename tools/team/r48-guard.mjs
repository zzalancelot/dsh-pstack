import {writeFileSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {scope as historical} from './r47-gateway.mjs'
import {wallet,completion} from './r458-meter.mjs'
import {applyGuidance} from './r458-guidance.mjs'
import {boundary} from './r458-boundary.mjs'

export const scope=Object.freeze({...historical,workers:4,slots:2,writers:2,checks:1,
 endpoint:'https://tokenapi.deeptimetoken.com/v1/chat/completions',scenario:'shared48.9-offline'})

// No route fallback. Only an explicitly supplied transport can answer.
export function guard(root,project,rt,send,offline){
 assert.equal(offline,true,'R48.9 offline only')
 const start=process.hrtime.bigint(),end=start+BigInt(scope.seconds)*1000000000n
 const elapsed=()=>Number(process.hrtime.bigint()-start)/1e6
 const quote={...scope,expires:Date.now()+600000}
 const meter=wallet(quote).arm(),controller=new AbortController()
 const state={quote,offline,usage:meter.arm,calls:meter.calls,rows:{},outbound:0,peak:0}
 const monitors=new Set()
 let active=0,stopped=false
 state.sends=0
 const flush=()=>{
   state.elapsed=elapsed()
   writeFileSync(join(root,'ledger.next'),JSON.stringify(state),{mode:0o600})
   renameSync(join(root,'ledger.next'),join(root,'ledger.json'))
 }
 function stop(reason){
   if(stopped)return
   stopped=true
   state.failure=reason
   state.stopAt=elapsed()
   state.sendsAtStop=state.sends
   rt.stop(reason)
   controller.abort()
   flush()
 }
 function check(){
   if(elapsed()>=600000)stop('deadline')
   if(rt.stats().stopped)stop(rt.stats().cause??'runtime')
   if(!stopped)for(const unsafe of monitors)if(unsafe()){stop('unsafe tool');break}
   assert.ok(!stopped,'stopped')
 }
 const timer=setTimeout(()=>stop('deadline'),600000)
 async function request(p,id,body,offset){
   let entered=false,stage='boundary'
   try{
     check()
     assert.match(p,/^[1-4]P$/)
     assert.ok(active<2&&body.model===scope.model.split('/')[1]&&body.stream===true&&body.stream_options?.include_usage===true)
     const row=state.rows[p]??={identity:[p,null,null,null,[project]],requests:[],tokens:0}
     body.tools=body.tools.filter(t=>['read','write','edit','pstack_delivery'].includes(t.function.name))
     body.max_tokens=scope.completion
     applyGuidance(body.messages)
     const safe=boundary(body,row)
     check()
     stage='budget'
     const settle=meter.reserve()
     const call={id,offset,start:elapsed(),n:meter.calls.length}
     row.requests.push(call)
     entered=true
     state.peak=Math.max(state.peak,++active)
     stage='delivery uncertain'
     flush()
     check()
     const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(Math.max(1,Math.min(60000,Math.floor(600000-elapsed()))))])
     check()
     if(!offline)state.outbound++
     state.sends++
     call.sent=elapsed()
     const response=send(safe,signal,p,row.requests.length)
     flush()
     const chunk=await response
     stage='usage'
     assert.ok(chunk.trimStart().startsWith('data:'))
     const usage=completion(chunk)
     settle(usage)
     call.provider={input:usage.prompt_tokens,output:usage.completion_tokens,total:usage.total_tokens}
     call.end=elapsed()
     row.tokens+=usage.total_tokens
     flush()
     return {tokens:usage.total_tokens,chunk}
   }catch{stop(stage);throw Error('gateway stopped: '+stage)}
   finally{if(entered)active--}
 }
 function reconcile(p,tokens){
   const row=state.rows[p]
   if(!row||tokens!==row.tokens){stop('host mismatch');throw Error('host mismatch')}
   row.reported=tokens
   flush()
 }
 rt.onStop=stop
 return {request,end,check,stop,reconcile,state,monitor(fn){monitors.add(fn)},
   finish(){
     check()
     if(active||meter.calls.some(c=>c.status!=='settled')||Object.values(state.rows).some(r=>r.tokens!==r.reported)){
       stop('incomplete accounting');throw Error('incomplete accounting')
     }
     state.reconciled=true
     flush()
   },
   close(){clearTimeout(timer);controller.abort();flush()}}
}
