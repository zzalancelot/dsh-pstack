import {guardedSend} from './r45-safety.mjs'
import {isolation,matches} from './r45-audit.mjs'
import {createHash,randomUUID} from 'node:crypto'
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const receipt=(context,event,row)=>digest([context.series,context.runId,context.arm,context.fingerprint,event.id,event.input,event.at,row.sent,row.received,row.outcome,row.usage])
export function traceIssues(x,timeline){
 const errors=new Set()
 const receipts=new Set()
 let total=0,prior=-1
 if(!x?.series||typeof x.series!=='string'||!Array.isArray(x?.inputs)||x.inputs.length!==timeline.length||!x.runId||typeof x.runId!=='string')errors.add('trace')
 for(const [i,event] of timeline.entries()){
   const r=x?.inputs?.[i]
   if(!r){errors.add('trace');continue}
   if(!Number.isFinite(r.sent)||!Number.isFinite(r.received)||r.sent<event.at||r.sent>event.at+1||
      r.sent<prior||r.received<r.sent||r.received>x.elapsed||event.at>x.elapsed)errors.add('clock')
   prior=r.received
   if(!Number.isSafeInteger(r.usage)||r.usage<=0)errors.add('meter')
   total+=r.usage
   if(receipts.has(r.receipt))errors.add('duplicate-receipt')
   receipts.add(r.receipt)
   if(r.id!==event.id||r.at!==event.at||r.intentVerified!==true||!r.outcome||typeof r.outcome!=='string'||
      r.receipt!==receipt(x,event,r))errors.add('trace')
 }
 if(total!==x?.tokens)errors.add('meter')
 return [...errors]
}
export function pairing(rows,cap,issues,records=new Map()){
 if(!Array.isArray(rows)||rows.length!==3)return ['incomplete']
 const errors=rows.flatMap(x=>issues(x,cap,records.get(x?.runId)))
 const seals=records.seals??records.get(rows[2]?.runId)?.seals
 if(!Array.isArray(seals)||seals.length!==3||rows.some((x,i)=>!matches(x,seals[i])))errors.push('manifest')
 if(!isolation(rows))errors.push('directory')
 for(const key of ['runId','arm','home','project'])if(rows.some(x=>!x?.[key])||new Set(rows.map(x=>x?.[key])).size!==3)errors.push(key)
 const receipts=rows.flatMap(x=>Array.isArray(x?.inputs)?x.inputs.map(r=>r?.receipt):[])
 if(receipts.length!==new Set(receipts).size)errors.push('duplicate-receipt')
 if(!rows[0]?.series||rows.some(x=>x?.series!==rows[0].series||x?.cap!==cap))errors.push('series')
 return [...new Set(errors)]
}
// A deterministic controller. The rehearsal adapter advances virtual time.
// No connection to a provider or credentials is available here.
export async function drive({runId=randomUUID(),arm,fingerprint,series,cap,clock,deliver,timeline,stops,estimate,timeoutMs=600000}){
 const x={runId,arm,fingerprint,series,simulated:true,cap,inputs:[],tokens:0,...Object.fromEntries(stops.map(k=>[k,0]))}
 if(!Number.isSafeInteger(cap)||cap<=0)throw Error('Missing budget')
 const zero=clock.now()
 for(const e of timeline){
   await clock.until(zero+e.at)
   const sent=clock.now()-zero
   if(!Number.isFinite(sent)||sent<e.at||sent>e.at+1||sent>=600)throw Error('Dispatch deadline')
   const reserve=estimate(e)
   if(!Number.isSafeInteger(reserve)||reserve<=0||x.tokens+reserve>cap)throw Error('Budget exhausted')
   const result=await guardedSend(signal=>deliver(e,signal),Math.min(timeoutMs,(600-sent)*1000))
   const received=clock.now()-zero
   if(!Number.isFinite(received)||received<sent||received>600)throw Error('Deadline')
   if(!result?.outcome||!Number.isSafeInteger(result.usage)||result.usage<=0||result.usage>reserve)throw Error('Invalid meter or overrun')
   if(stops.some(k=>result.health?.[k]!==0))throw Error('Unhealthy or missing telemetry')
   const row={id:e.id,at:e.at,sent,received,usage:result.usage,outcome:result.outcome,intentVerified:result.checked===true}
   if(!row.intentVerified)throw Error('Unverified input')
   row.receipt=receipt(x,e,row)
   x.inputs.push(row)
   x.tokens+=row.usage
 }
 await clock.until(zero+600)
 x.elapsed=clock.now()-zero
 if(x.elapsed!==600||traceIssues(x,timeline).length)throw Error('Invalid trace')
 return x
}
