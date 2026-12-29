import {verify,createPublicKey} from 'node:crypto'
import {globSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {zstdDecompressSync} from 'node:zlib'
import {auditInputs} from './r-evidence.mjs'
import {usageOfEvent,totalsOfBuckets} from '../../lib/usage-fold.mjs'
import {digest,unique,hex,protocol} from './r-business.mjs'

// Only detached public keys pinned by the independent operator are accepted.
export function authenticated(keys,role,scope,envelope){
 try{
   if(!unique(Object.values(keys))||!hex(keys[role]))return
   const key=createPublicKey({key:Buffer.from(envelope.publicKey,'base64'),format:'der',type:'spki'})
   if(key.asymmetricKeyType!=='ed25519'||digest(key.export({format:'der',type:'spki'}).toString('base64'))!==keys[role])return
   const message=JSON.stringify([protocol,role,scope,envelope.body])
   if(verify(null,Buffer.from(message),key,Buffer.from(envelope.signature,'base64')))return envelope.body
 }catch{return}
}

export function collect(dir,start,trace,events){
 const inside=t=>t>=start&&t<start+3600000
 events=events.filter(e=>inside(e.at))
 const audit=auditInputs(events,trace)
 const people=trace.filter(e=>e.type==='human')
 const rows=audit.rows.map((r,i)=>({...r,input:digest(people[i].text),dispatch:r.dispatch&&r.session+'#'+r.dispatch.callId,actions:[]}))
 const calls=[],usage=[],archives=[],bySeq=new Map()
 for(const file of globSync(join(dir,'private/sessions/*/*/session.v4.jsonl.zstd')).sort()){
   const [h,...all]=zstdDecompressSync(readFileSync(file),{maxOutputLength:268435456}).toString().trim().split('\n').map(JSON.parse)
   archives.push(digest([h.id,all]))
   const window=all.filter(e=>inside(e.time))
   const results=window.filter(e=>e.type==='tool/result')
   for(const e of window){
     const {type,data,seq}=e,key=h.id+'#'+seq
     if(type==='assistant/attempt'||type==='assistant/message'){
       const u=usageOfEvent(e)
       usage.push({key,tokens:u?totalsOfBuckets(u).totalTokens:null})
     }
     if(type!=='tool/call')continue
     const call=h.id+'#'+data.callId
     const pair=results.filter(x=>x.data.message?.toolCallId===data.callId)
     const success=!!data.callId&&pair.length===1&&pair[0].seq>seq&&pair[0].data.message.isError===false
     const receipt=digest([e,pair])
     calls.push({key,call,name:data.name,receipt,success})
     const kind=data.name==='pstack_task_status'?'query':data.name==='pstack_task_control'?'control':'business'
     let args
     try{args=JSON.parse(data.arguments)}catch{}
     bySeq.set(key,{call,receipt,success,kind,target:args?.taskId??args?.goalId})
   }
 }
 let active,first=true
 for(const e of events){
   if(!e.primary)continue
   if(e.kind==='input'){active=rows.find(r=>r.id===(e.rpcId??(first?rows[0]?.id:null)));first=false}
   if(!active||active.session!==e.session)continue
   const key=e.session+'#'+e.seq
   if(e.kind==='tool'){
     const a=bySeq.get(key)
     if(a?.kind==='business'&&a.call===active.dispatch){
       const d=audit.rows[rows.indexOf(active)].dispatch
       active.actions.push({...a,goal:d.goal,tasks:d.tasks})
     }else if(a&&a.kind!=='business')active.actions.push(a)
   }
   if(e.kind==='assistant'&&e.text?.trim()&&trace.some(d=>d.type==='decision'&&d.actor==='Primary'&&d.verified&&d.ref===active.id&&d.evidence===key&&d.text===e.text.slice(0,2500)))active.reply=digest(e.text)
   if(e.kind==='end')active=null
 }
 return {rows,calls,usage,source:digest([archives,trace,events]),unmatched:audit.unmatchedReceipts}
}

function covers(expected,provided,check){
 if(!expected.length||expected.length!==provided?.length||!unique(expected.map(x=>x.key)))return false
 const map=new Map(provided.map(x=>[x.key,x]))
 return expected.every(e=>map.has(e.key)&&check(e,map.get(e.key)))
}
export function evidence(packet,provider,host){
 const {calls,usage}=packet
 const isolated=host?.complete===true&&unique(calls.map(x=>x.call))&&
   covers(calls,host.calls,(a,b)=>a.receipt===b.receipt&&hex(b.policy)&&hex(b.fileTrace)&&
     hex(b.processTree)&&b.descendantsConfined===true&&b.pathsConfined===true&&b.authorized===true)
 const metered=provider?.closed===true&&hex(provider.statement)&&
   covers(usage,provider.requests,(a,b)=>Number.isSafeInteger(b.tokens)&&b.tokens>=0&&
     (a.tokens===null||a.tokens===b.tokens)&&hex(b.request))&&unique(provider.requests.map(r=>r.request))
 const sum=metered?provider.requests.reduce((n,r)=>n+r.tokens,0):null
 const tokens=Number.isSafeInteger(sum)&&sum>0&&sum===provider.total?sum:null
 return {isolated,tokens,unknown:usage.filter(u=>u.tokens===null).length}
}
