// Retry unanswered Human turns through the same parent. Never submit work or
// synthesize an approval here. A submitted prompt is not a delivery receipt.
import {createHash} from 'node:crypto'
import {observe} from './r-ledger.mjs'

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const prefix=(session,n)=>session.id+(n===1?'/resume-intake/':'/resume-intake-2/')
export function unpack(session,rpc){
 for(const n of [1,2]){
   const p=prefix(session,n)
   if(rpc.startsWith(p))return {id:rpc.slice(p.length),attempt:n}
 }
 return {id:rpc,attempt:0}
}
function plain(content){
 if(Array.isArray(content)&&content.length&&content.every(p=>p.type==='text'&&typeof p.text==='string')){
   const text=content.map(p=>p.text).join('\n')
   if(text.trim())return text
 }
}
const status='pstack_task_status'
function scan(session,activeRpc){
 const rows=new Map()
 let current,barrier=-1,order=0
 for(const e of session.snapshotEvents()){
   if(session.isOwnSeq?.(e.seq)===false)continue
   const d=e.data
   if(e.type==='user/message'){
     if(d.source?.kind==='pstack-audit')continue
     if(e.surfaceOp?.op==='replace'){barrier=++order;current=null;continue}
     current=null
     if(d.source?.kind!=='user')continue
     const rpc=d.source.rpcId
     if(typeof rpc!=='string'||!rpc){barrier=++order;continue}
     const {id,attempt}=unpack(session,rpc)
     const text=plain(d.content),prior=rows.get(id)
     const unsafe=prior?.unsafe||!text||(!prior?attempt!==0:
       prior.text!==text||attempt<=prior.attempt||(prior.started||prior.end)&&prior.end!=='max-tokens')
     current={id,rpc,text,attempt,unsafe,order:prior?.order??++order,queries:new Set()}
     rows.set(id,current)
     continue
   }
   if(!current||current.rpc===activeRpc)continue
   current.started=true
   if(e.type==='turn/end'){
     current.end=d.reason?.kind??'unknown'
     if(current.end==='aborted'||(!current.attempt&&current.end!=='max-tokens'))barrier=++order
     current=null
   }else if(e.type==='tool/call'){
     if(d.name===status)current.queries.add(d.callId)
     else current.unsafe=true
   }else if(e.type==='tool/result'){
     if(!d.message?.toolCallId||!current.queries.has(d.message.toolCallId))current.unsafe=true
   }else if(e.type==='assistant/message'){
     if(!d.message?.content?.every(p=>p.type==='reasoning'||p.type==='text'&&!p.text?.trim()||
       p.type==='tool-call'&&p.name===status))current.unsafe=true
   }
   if(current?.unsafe)barrier=Math.max(barrier,current.order)
 }
 return {rows,barrier,current}
}
const revisions=data=>digest([data.team.id,(data.goals??[]).map(g=>[g.id,g.revision,g.withdrawal?.state,g.status==='cancelled'])])
const matches=(tree,session)=>tree?.session===session&&tree.data.enabled&&tree.data.team?.enabled
const inFlight=r=>['submitting','queued','unknown'].includes(r?.state)

// Check again inside the existing coordinator lock. A later Human message,
// revision or withdrawal can invalidate a prompt while it waits in DSH.
export function guard(tree,raw){
 const {session,data}=tree
 const rpc=raw?.data?.source?.rpcId
 if(!data.team?.enabled||typeof rpc!=='string')return
 const {id,attempt}=unpack(session,rpc)
 if(!attempt)return
 const item=data.delivery?.inputs.find(x=>x.id===id),r=item?.recovery
 const {rows,barrier}=scan(session,rpc),row=rows.get(id)
 if(!row||row.unsafe||row.order<barrier||row.rpc!==rpc||r?.requestId!==rpc||!inFlight(r)||
   r.textHash!==digest(row.text)||item.links.length||r.version!==revisions(data)||
   r.latest!==[...rows.keys()].at(-1))throw Error('Stale or unconfirmed intake recovery')
}

export function createRecovery({trees,locked,stateOf,save,visible,controller,signal,warn}){
 const jobs=new WeakMap()
 const valid=(tree,s)=>!signal.aborted&&matches(tree,s)&&visible({session:s})
 async function step(s,cold){
   const tree=trees.get(s.id)
   if(!valid(tree,s))return
   const first=scan(s)
   // Only cold restore can distinguish an idle, persisted input with no
   // turn from the brief gap between a live user/message and turn/start.
   const pending=cold&&first.current&&!first.current.started&&!first.current.attempt&&
     tree.data.delivery?.inputs.some(x=>x.id===first.current.id&&!x.links.length)?first.current.id:null
   if(!pending&&![...first.rows.values()].some(x=>x.end==='max-tokens'||x.attempt))return
   const state=await stateOf(s.id)
   if(state.running||state.queue?.length||state.pendingInput?.length)return 'busy'
   const request=await locked(s.id,async()=>{
     if(!valid(tree,s)||tree!==trees.get(s.id))return
     const {data}=tree,{rows,barrier,current}=scan(s)
     if(current&&(current.started||pending!==current.id))return
     let changed=false,next,waiting=false
     const version=revisions(data)
     const bound=new Set(data.goals?.map(g=>g.requestId))
     const index=new Map(data.delivery?.inputs.map(x=>[x.id,x]))
     for(const row of rows.values()){
       if(!row.id||row.end!=='max-tokens'&&!row.attempt&&row.id!==pending)continue
       if(!index.has(row.id)){
         observe(data,row.id)
         index.set(row.id,data.delivery.inputs.at(-1))
         changed=true
       }
       const item=index.get(row.id),prev=item.recovery
       let reason
       if(item.links.length||bound.has(row.id))reason='linked'
       else if(prev&&['ended','review','linked','exhausted'].includes(prev.state))continue
       else if(row.unsafe||row.order<barrier||prev&&(!Number.isInteger(prev.attempt)||
         prev.attempt<1||prev.attempt>2||prev.version!==version||prev.textHash!==digest(row.text)||
         prev.requestId!==prefix(s,prev.attempt)+row.id||(!inFlight(prev)&&prev.state!=='rejected')))reason='review'
       else if(row.end!=='max-tokens'&&row.id!==pending)reason=row.end==='completed'?'ended':'review'
       else if(inFlight(prev)&&prev.requestId!==row.rpc){
         // Crash between durable intent and result. Only an observed turn
         // with this exact id can permit another attempt.
         if(prev.state==='queued'&&prev.latest===[...rows.keys()].at(-1))waiting=true
         continue
       }else if(Math.max(row.attempt,prev?.attempt??0)>=2)reason='exhausted'
       if(reason){
         if(prev?.state!==reason){
           item.recovery={...prev,state:reason,attempt:prev?.attempt??row.attempt}
           changed=true
         }
       }else if(!next)next={row,item}
     }
     if(waiting||!next){
       if(changed)await save(tree)
       return
     }
     const {row,item}=next
     const attempt=Math.max(row.attempt,item.recovery?.attempt??0)+1
     const requestId=prefix(s,attempt)+row.id
     item.recovery={state:'submitting',attempt,requestId,textHash:digest(row.text),
       version,latest:[...rows.keys()].at(-1)}
     await save(tree)
     return {id:row.id,requestId,text:row.text}
   })
   if(!request||!valid(tree,s))return
   const {requestId,text,id}=request
   let result='unknown'
   let timer
   const timeout=new AbortController()
   try{
     const stop=AbortSignal.any([timeout.signal,signal])
     const answer=await Promise.race([
       controller().prompt({sessionId:s.id,requestId,mode:'queue',content:[{type:'text',text}]},stop),
       new Promise(resolve=>{timer=setTimeout(()=>{timeout.abort();resolve()},5000)})
     ])
     if(answer?.accepted===true)result='queued'
     else if(answer?.accepted===false)result='rejected'
   }catch{warn('Parent recovery acknowledgement unknown')}
   finally{clearTimeout(timer)}
   await locked(s.id,async()=>{
     if(trees.get(s.id)!==tree||signal.aborted)return
     const r=tree.data.delivery.inputs.find(x=>x.id===id)?.recovery
     if(r?.requestId!==requestId||r.state!=='submitting')return
     r.state=result
     await save(tree)
   })
   if(result==='rejected')return 'busy'
 }
 // Collapse repeated events, allow a bounded wait for turn teardown, then
 // rely on the next turn/end or cold restore. Never poll a lost receipt.
 return function recover(s,cold=false){
   if(!matches(trees.get(s.id),s)||signal.aborted)return
   const job=jobs.get(s)
   if(job){job.dirty=true;return job.promise}
   const active={}
   jobs.set(s,active)
   active.promise=(async()=>{
     for(let i=0;i<5&&!signal.aborted;i++){
       active.dirty=false
       const busy=await step(s,cold)
       if(!busy&&!active.dirty)break
       if(busy&&i<4)await new Promise(done=>setTimeout(done,40*2**i))
     }
   })().catch(e=>warn(e.message)).finally(()=>jobs.delete(s))
   return active.promise
 }
}
