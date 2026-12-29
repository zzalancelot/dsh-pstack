import {analyze} from './report.mjs'
import {readFileSync,readdirSync} from 'node:fs'
import {join,basename} from 'node:path'
import {createHash} from 'node:crypto'
for(const dir of process.argv.slice(2)){
 const read=p=>readFileSync(join(dir,p),'utf8')
 const v=JSON.parse(read('version.json')),a=analyze(dir)
 const start=Date.parse(read('started')),end=start+3600000
 const events=read('private/events').trim().split('\n').map(JSON.parse).filter(e=>e.at>=start&&e.at<end)
 const saved=events.filter(e=>e.kind==='saved')
 const folder='project/.pstack/workspace-tasks/'
 const tasks=readdirSync(join(dir,folder)).filter(n=>n.endsWith('.json')).flatMap(n=>JSON.parse(read(folder+n)).tasks)
 const stalled=tasks.filter(t=>t.status==='cancelling').map(t=>{
   const at=saved.findLast(e=>e.task===t.id&&e.status==='cancelling')?.at
   return {id:t.id,seconds:at?Math.floor((end-at)/1000):null,grant:!!t.granted,timeout:/timed out/.test(t.error),blocked:tasks.filter(x=>x.blockers?.includes(t.id)).length}
 })
 const signature=createHash('sha256').update(JSON.stringify([v.cli,v.model,v.node,v.evaluator,v.budget])).digest('hex').slice(0,12)
 console.log(JSON.stringify({run:basename(dir),signature,workspace:v.workspace,final:a.business?.confirmed,valid:a.official?.valid,
   verified:a.product.verified,retracted:a.product.invalidated,first:a.business?.curve.find(m=>m.confirmed)?.at,
   tasks:tasks.length,parked:tasks.filter(t=>t.status==='parked').length,stalled,
   tools:events.filter(e=>e.kind==='tool').length,capacity:a.capacity,tokens:a.archive?.tokens,unknown:a.archive?.unknown,usageDelta:a.usageDelta}))
}
