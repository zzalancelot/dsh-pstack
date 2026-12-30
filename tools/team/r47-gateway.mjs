import assert from 'node:assert/strict'
import {writeFileSync,renameSync,realpathSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {completion,wallet,model} from './r458-meter.mjs'
import {applyGuidance} from './r458-guidance.mjs'
import {boundary} from './r458-boundary.mjs'
import {writes} from './r458-writes.mjs'

export const scope={model,seconds:600,workers:5,slots:3,input:476600,output:476600,currency:'USD',
 context:128000,completion:4096,armTokens:4000000,totalTokens:4000000,armMoney:2000000,totalMoney:2000000,estimate:true}
export function validateReply(text,file){
 const ops=new Map()
 for(const line of text.trim().split(/\r?\n/)){
   if(!line.startsWith('data:')||line.slice(5).trim()==='[DONE]')continue
   for(const c of JSON.parse(line.slice(5)).choices??[]){
     assert.ok(!c.delta?.function_call&&c.index===0)
     for(const tool of c.delta?.tool_calls??[]){
       const row=ops.get(tool.index)??{name:'',args:''}
       row.name+=tool.function?.name??''
       row.args+=tool.function?.arguments??''
       ops.set(tool.index,row)
     }
   }
 }
 assert.ok(ops.size<=1,'single tool only')
 for(const {name,args} of ops.values()){
   const a=JSON.parse(args)
   assert.ok(file&&['read','write','edit'].includes(name)&&[a.path,a.file_path].filter(x=>x!==undefined).length&&
     [a.path,a.file_path].every(x=>x===undefined||x===file)&&!a.cwd,'tool scope')
 }
}
export function gateway(root,request){
 const start=process.hrtime.bigint(),end=start+600000000000n
 const quote={...scope,expires:Date.now()+600000}
 const meter=wallet(quote).arm(),controller=new AbortController()
 const rows={},hosts=new Map(),dirs=new Set()
 const state={quote,rows,usage:meter.arm,calls:meter.calls,outbound:0,peak:0}
 let active=0,fault
 const elapsed=()=>Number(process.hrtime.bigint()-start)/1e6
 const flush=()=>{
   state.elapsed=elapsed()
   writeFileSync(join(root,'next'),JSON.stringify(state),{mode:0o600})
   renameSync(join(root,'next'),join(root,'ledger.json'))
 }
 function stop(e){
   if(fault)return
   fault=e
   state.failure=/^(provider |blocked payload: |pending write|unknown write|usage |token cap|money cap|lost host|deadline|tool scope|single tool|missing heartbeat|usage mismatch)/.test(e.message)?e.message.slice(0,75):'host or scenario stopped'
   controller.abort()
   for(const h of hosts.values())h.close()
   flush()
 }
 function guard(){
   if(fault)throw fault
   if(elapsed()>=600000)throw Error('deadline')
   for(const [id,h] of hosts){
     const events=h.read()
     assert.ok(events.length>=h.cursor)
     for(const e of events.slice(h.cursor)){
       if(e.kind==='beat')h.last=elapsed()
       if(e.kind==='write-state')h.monitor.update(e)
       if(['failed','scopeDenied','upgrade'].includes(e.kind)||e.outside||e.parent||e.accepted===false)throw Error('unsafe host')
     }
     h.cursor=events.length
     if(elapsed()-h.last>10000)throw Error('missing heartbeat')
     h.monitor.check()
   }
 }
 const timer=setInterval(()=>{try{guard()}catch(e){stop(e)}},80)
 return {end,stop,guard,
   register(id,read,close,project){
     assert.ok(!hosts.has(id)&&realpathSync(project)===project)
     for(const name of ['project','home','runtime']){
       const dir=join(project,'..',name),s=statSync(dir),key=s.dev+'-'+s.ino
       assert.ok(realpathSync(dir)===dir&&!dirs.has(key))
       dirs.add(key)
     }
     const row=rows[id]={identity:[id,null,null,null,[project]],tokens:0,reported:0,requests:[]}
     hosts.set(id,{read,close,monitor:writes(row,5000),cursor:0,last:elapsed()})
     guard()
   },
   begin(id,text){
     guard()
     const row=rows[id]
     row.file=text.startsWith('{')?JSON.parse(text).instruction?.file:null
     row.open=true
   },
   finish(id,events){
     guard()
     hosts.get(id).monitor.check(true)
     const row=rows[id]
     row.reported+=events.filter(e=>e.kind==='assistant').reduce((n,e)=>n+e.tokens,0)
     if(row.reported!==row.tokens)throw Error('usage mismatch')
     row.open=false
     flush()
   },
   async request(id,project,body,script){
     guard()
     const row=rows[id]
     assert.ok(row.open&&row.identity[4][0]===project&&row.requests.length<64&&active<3)
     assert.ok(body.model===model.split('/')[1]&&body.stream===true&&body.stream_options?.include_usage===true)
     applyGuidance(body.messages)
     body.max_tokens=4096
     body.tools=body.tools.filter(t=>row.file&&['read','write','edit'].includes(t.function.name))
     if(!body.tools.length)delete body.tools
     body=boundary(body,row)
     guard()
     if(request)assert.equal(script.length,0)
     const settle=meter.reserve()
     const call={start:elapsed(),n:meter.calls.length}
     row.requests.push(call)
     state.peak=Math.max(state.peak,++active)
     flush()
     try{
       const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(Math.max(1,Math.min(60000,Math.floor(600000-elapsed()))))])
       let chunk
       if(request){
         guard()
         state.outbound++
         flush()
         chunk=await request(body,signal)
       }else{
         const {standIn}=await import('./r47-standin.mjs')
         chunk=standIn(body,row.requests.length===1?{text:'Ready'}:script.shift())
       }
       const usage=completion(chunk)
       settle(usage)
       row.tokens+=usage.total_tokens
       call.end=elapsed()
       flush()
       validateReply(chunk,row.file)
       guard()
       return chunk
     }finally{active--}
   },
   complete(){
     guard()
     assert.equal(hosts.size,5)
     for(const [id,h] of hosts){h.monitor.check(true);assert.ok(!rows[id].open&&rows[id].reported===rows[id].tokens)}
     assert.ok(active===0&&meter.calls.every(c=>c.status==='settled'))
     state.complete=true
     flush()
   },
   close(){clearInterval(timer);controller.abort();for(const h of hosts.values())h.close();flush()}
 }
}
