import fs from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {native} from './r48-native.mjs'
import {account} from './r48-account.mjs'
import {full,physical,hash} from './r48-full.mjs'
import {runtime} from './r48-runtime.mjs'
import {guard} from './r48-guard.mjs'

const tasks=[
 ['shared.txt','ALPHA','Add a short English welcome for a public library.'],
 ['shared.txt','BETA','Add a short English borrowing tip for a public library.'],
 ['notice.txt','NOTICE','Write a short English quiet reading notice.'],
 ['urgent.txt','URGENT','Write a short English notice about an early closing.']
]
function matches(body,label){
 return body.split('\n').some(line=>line.startsWith(label+': ')&&line.slice(label.length+2).trim().length>=8)
}
export async function exercise(root,send,offline){
 const project=join(root,'project')
 fs.mkdirSync(project,{mode:0o700})
 fs.writeFileSync(join(project,'shared.txt'),'Library\n',{flag:'wx'})
 const api=full(join(root,'state.db'),project),rt=runtime(project,api,256,true)
 const gateway=guard(root,project,rt,send,offline)
 const actors=[]
 api.subscribe(0,e=>fs.appendFileSync(join(root,'events.jsonl'),JSON.stringify(e)+'\n',{mode:0o600}))
 const writes=new Map()
 const stopWatch=api.subscribe(0,e=>{
   if(e.type==='dispatch')writes.set(e.op,performance.now())
   if(e.type==='confirmed')writes.delete(e.op)
   if(e.type==='unknown')gateway.stop('unknown write')
 })
 const monitor=setInterval(()=>{
   if([...writes.values()].some(at=>performance.now()-at>=5000))gateway.stop('pending write timeout')
   try{gateway.check()}catch{for(const p of actors)p.close()}
 },100)
 try{
   for(let n=1;n<=4;n++)actors.push(await native(join(root,n+'P'),project,n+'P',api,rt,gateway))
   if(offline)send.observe?.(api,gateway)
   const jobs=actors.map(async(actor,i)=>{
     const [file,label,task]=tasks[i]
     const text=[task,'Use only '+file+'. Each new line must start with '+label+': followed by a space and at least eight characters of useful prose.',
       i<2?'Read shared.txt first, preserve Library and all existing contributions. Add your line only. If rejected as stale, read again and regenerate.':'Create this new file using write.',
       'Use native read/write/edit only. After completing the work call pstack_delivery with status submit and a reason, or blocked with the blocker. No tool calls afterwards. Never use shell.'].join(' ')
     const t=api.control({op:randomUUID(),action:'create',text,priority:i===3?9:0})
     // Keep credential-free meter calibration reproducible. Forced contention
     // is tested by r48-demo; actual requests have no artificial ordering.
     if(offline&&!send.observe&&i===1)await new Promise((resolve,reject)=>{
       let unsubscribe
       const timer=setTimeout(()=>{unsubscribe?.();reject(Error('fixture submission timeout'))},15000)
       unsubscribe=api.subscribe(0,e=>{
         if(e.type==='submitted'&&e.task===1){clearTimeout(timer);unsubscribe?.();resolve()}
       })
     })
     if(offline)await send.start?.(i)
     await actor.run(t,[file],null,v=>matches(v[file],label)&&(i>=2||v[file].startsWith('Library\n')),{contribution:i<2?label:undefined})
   })
   const results=await Promise.allSettled(jobs)
   await rt.drainReviews()
   clearInterval(monitor)
   await Promise.all(actors.map(p=>p.drain()))
   const preliminary=api.snapshot()
   if(preliminary.quarantine.length||preliminary.locks.length||rt.stats().residual||rt.stats().active)gateway.stop('unresolved')
   const accounting=account(root,gateway.state,api.read())
   if(accounting.unresolved)gateway.stop('receipt mismatch')
   try{gateway.finish()}catch{gateway.stop('incomplete accounting')}
   gateway.close()
   const snapshot=api.snapshot()
   const events=api.read().events
   const coverage={preemption:events.some(e=>e.type==='preempt'),wait:events.some(e=>e.type==='file-wait'),
     reread:events.some(e=>e.type==='reread'),overlap:events.some(e=>e.type==='start'&&e.kind==='write'&&e.active===2)}
   const business=tasks.map(([file,label])=>fs.existsSync(join(project,file))&&matches(fs.readFileSync(join(project,file),'utf8'),label))
   const summary={accounting,project:physical(project),snapshot,coverage,business,stats:rt.stats(),outcomes:results.map(x=>x.status)}
   fs.writeFileSync(join(root,'summary.json'),JSON.stringify(summary))
   fs.writeFileSync(join(root,'seal.json'),JSON.stringify({digest:hash([summary,gateway.state,api.read()])}),{flag:'wx'})
   if(gateway.state.failure)throw Error(gateway.state.failure)
   if(offline&&!send.observe){
     assert.ok(results.every(x=>x.status==='fulfilled')&&business.every(Boolean))
     assert.equal(events.filter(e=>e.type==='submitted').length,4)
   }
 }finally{
   clearInterval(monitor)
   stopWatch()
   for(const p of actors)p.close()
   if(!fs.existsSync(join(root,'seal.json')))gateway.close()
   rt.unsubscribe()
   api.close()
 }
}
