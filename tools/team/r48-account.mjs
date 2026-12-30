import fs from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {hash} from './r48-full.mjs'
import {version} from './r48-files.mjs'

export function receipts(ledger,events,logs){
 const result=[],ids=new Set(),indices=new Set()
 for(const [p,row] of Object.entries(ledger.rows)){
   const log=logs[p]
   let sum=0
   for(const [k,r] of row.requests.entries()){
     const {id,n,offset}=r
     assert.ok(!ids.has(id)&&!indices.has(n)&&Number.isSafeInteger(offset)&&offset>=0)
     ids.add(id);indices.add(n)
     const call=ledger.calls[n-1]
     const starts=events.filter(e=>e.type==='request'&&e.p===p&&e.id===id)
     const ends=events.filter(e=>e.type==='settle'&&e.p===p&&e.id===id)
     const host=log.slice(offset,row.requests[k+1]?.offset).filter(e=>e.kind==='assistant')
     const tokens=call.i+call.o
     const status=call.status==='reserved'?'uncertain':
       starts.length>1||ends.length>1||host.length>1?'duplicate':
       !starts.length||!ends.length||!host.length||!r.provider?'missing':
       host[0].session!==starts[0].session||host[0].tokens!==tokens||ends[0].tokens!==tokens||
       r.provider.input!==call.i||r.provider.output!==call.o||r.provider.total!==tokens?'mismatch':
       row.reported===undefined?'abnormal-settled':'settled'
     if(call.status==='settled')sum+=tokens
     result.push({p,id,n,status,seq:host[0]?.seq})
   }
   assert.equal(row.tokens,sum)
   if(row.reported!==undefined&&row.reported!==sum)result.push({p,status:'mismatch'})
   if(log.filter(e=>e.kind==='assistant').length>row.requests.length)result.push({p,status:'duplicate'})
 }
 assert.equal(indices.size,ledger.calls.length)
 for(const e of events)if(e.type==='request'&&!ids.has(e.id))result.push({p:e.p,id:e.id,status:'not-reserved'})
 const unresolved=result.filter(r=>!['settled','abnormal-settled','not-reserved'].includes(r.status)).length
 return {result,unresolved}
}
export function account(root,ledger,state){
 const logs={},digests={}
 for(const p of ['1P','2P','3P','4P']){
   const raw=fs.readFileSync(join(root,p,'home/events'),'utf8')
   digests[p]=hash(raw)
   logs[p]=raw.split('\n').slice(0,-1).map(x=>JSON.parse(x))
 }
 const project=join(root,'project')
 const files=Object.fromEntries(['shared.txt','notice.txt','urgent.txt'].map(f=>[f,version(project,f)]))
 return {digests,files,...receipts(ledger,state.events,logs)}
}
