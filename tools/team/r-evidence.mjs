// Read-only reconciliation. The original observer, evaluator and trace stay pinned.
import {usageOfEvent} from '../../lib/usage-fold.mjs'
import {isAbsolute,relative,resolve,sep} from 'node:path'

export function auditInputs(events,trace,controls=new Set(),queries=new Set()){
 const rows=trace.filter(e=>e.type==='human').map(({id})=>({id,duplicates:0}))
 const byId=new Map(rows.map(row=>[row.id,row]))
 const decisions=trace.filter(e=>e.type==='decision'&&e.actor==='Primary'&&e.verified===true)
 let first=true,active,unmatchedReceipts=0
 for(const e of events){
   if(e.kind==='input'&&e.primary){
     active=byId.get(e.rpcId??(first?rows[0]?.id:undefined))
     first=false
     if(active){
       active.session=e.session
       active.input=e.at
       active.observed=(active.observed??0)+1
     }
   }
   if(e.kind==='receipt'){
     // Only the initial CLI request may have no RPC id. A later anonymous
     // receipt cannot be assigned to it just because it is first in the file.
     const row=e.rpcId==null?(active===rows[0]?active:undefined):byId.get(e.rpcId)
     if(!row||row.observed&&e.session!==row.session){unmatchedReceipts++;continue}
     if(row.dispatch){row.duplicates++;continue}
     row.dispatch=e
     row.decision=decisions.some(d=>d.ref===row.id&&d.evidence===e.session+'#'+e.callId&&
       d.text===[e.goal,...e.tasks??[]].join(' '))
   }
   if(!active||!e.primary||e.session!==active.session)continue
   const key=e.session+'#'+e.seq
   if(e.kind==='assistant'&&e.text?.trim()&&decisions.some(d=>d.ref===active.id&&
     d.evidence===key&&d.text===e.text.slice(0,2500)))active.visible=true
   if(e.kind==='tool'&&e.name==='pstack_task_status'&&queries.has(key))active.query=true
   if(e.kind==='tool'&&e.name==='pstack_task_control'&&controls.has(key))active.control=true
   if(e.kind==='end'){
     active.truncated=e.reason==='max-tokens'
     active=undefined
   }
 }
 const actions={query:0,control:0,business:0,other:0}
 const counts={dispatch:0,decision:0,control:0,truncated:0,unresolved:0}
 let unverifiedDispatches=0,ambiguous=0
 for(const row of rows){
   row.kind=row.dispatch?'dispatch':row.truncated?'truncated':row.visible?'decision':row.control?'control':'unresolved'
   counts[row.kind]++
   row.action=row.dispatch&&row.decision?'business':row.control?'control':row.query?'query':'other'
   actions[row.action]++
   if(row.observed!==1)ambiguous++
   if(row.dispatch&&!row.decision)unverifiedDispatches++
 }
 return {counts,actions,rows,unmatchedReceipts,unverifiedDispatches,ambiguous}
}

export function usageGaps(events){
 const aborted=new Set(events.filter(e=>e.type==='turn/end'&&e.data.reason?.kind==='aborted'&&
   Number.isInteger(e.data.turn)).map(e=>e.data.turn))
 const gaps={messages:0,attempts:0,aborted:0}
 for(const e of events){
   if(!['assistant/message','assistant/attempt'].includes(e.type)||usageOfEvent(e))continue
   gaps[e.type==='assistant/message'?'messages':'attempts']++
   if(aborted.has(e.data.turn))gaps.aborted++
 }
 return gaps
}

// This labels the scope of a recorded call, not the safety of its effects.
// Shell execution, missing paths and unknown tools require separate review.
export function auditTool(data,cwd){
 let args
 try{args=JSON.parse(data.arguments)}catch{return 'unknown'}
 if(!args||typeof args!=='object'||Array.isArray(args)||!isAbsolute(cwd??''))return 'unknown'
 const paths=[args.path,args.cwd,args.file_path].filter(p=>p!==undefined)
 if(!paths.length&&['pstack_task_status','pstack_task_control','pstack_task_parallel','pstack_work',
    'pstack_collaboration','todo_write','wait_agent'].includes(data.name))return 'coordination'
 if(!['read','write','edit','grep','glob'].includes(data.name))return 'unknown'
 if(data.name==='glob'){
   if(typeof args.pattern!=='string'||!args.pattern||isAbsolute(args.pattern)||
     /[\\{}[\]()!]/.test(args.pattern)||args.pattern.split('/').some(s=>s.startsWith('.')&&s!=='.'))return 'unknown'
   paths.push(args.pattern)
 }
 if(!paths.length)return data.name==='grep'&&typeof args.pattern==='string'?'implicit':'unknown'
 for(const p of paths){
   if(typeof p!=='string'||!p||p.startsWith('~')||p.includes('\0'))return 'unknown'
   const r=relative(cwd,resolve(cwd,p))
   if(r==='..'||r.startsWith('..'+sep)||/^(?:\.git|\.pstack)(?:\/|$)/i.test(r))return 'unknown'
 }
 return 'native'
}

// Equal final totals can hide duplicated, dropped or swapped samples.
export function reconcileUsage(events,trace){
 const samples=trace.filter(e=>e.type==='usage')
 const keys=new Set()
 let index=0,tokens=0,invalid=0,mismatch=0
 for(const e of events){
   if(e.kind!=='assistant'&&e.kind!=='attemptUsage')continue
   if(!Number.isSafeInteger(e.tokens)||e.tokens<0){invalid++;continue}
   if(!e.tokens)continue
   tokens+=e.tokens
   const key=e.session+'#'+e.seq
   const sample=samples[index++]
   if(!e.session||!Number.isSafeInteger(e.seq)||keys.has(key)||sample?.verified!==true||
      sample.evidence!==key||sample.actor!==(e.primary?'Primary':e.session)||sample.tokens!==tokens)mismatch++
   keys.add(key)
 }
 return {samples:index,tokens,invalid,mismatch:mismatch+Math.max(0,samples.length-index)}
}
