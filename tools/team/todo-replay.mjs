import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {subscribe,publish} from './todo-feed.mjs'
import {projectTodos} from './todo-board.mjs'

// Replay in the order committed. No model output, absolute paths or prompts in the report.
export function replay(rows){
 const tree={session:{id:'coordinator'},data:{goals:[],tasks:[]}}
 const {data}=tree,seen=new Map()
 let packets=0
 const off=subscribe(tree,p=>{
   packets++
   for(const row of p.rows)for(const t of row.tasks)seen.set(t.id,t.status)
 })
 for(const e of rows){
   const last=data.goals.find(x=>x.id===e.goal)
   if(last&&last.revision>e.revision)continue
   if(!last)data.goals.push({id:e.goal,revision:e.revision,todo:true,status:e.state})
   else Object.assign(last,{revision:e.revision,status:e.state})
   const t=data.tasks.find(x=>x.id===e.task)
   if(t&&t.generation>e.generation)continue
   const item={id:e.task,goalId:e.goal,revision:e.revision,role:e.role,phase:e.phase,
     status:e.status,generation:e.generation,checks:e.checks?.map(([id,passed])=>({id,passed}))}
   if(t)Object.assign(t,item)
   else data.tasks.push(item)
   publish(tree,projectTodos(data))
 }
 off()
 return {packets,tasks:seen.size,failed:[...seen.values()].filter(x=>x==='failed').length}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const w=JSON.parse(readFileSync(process.argv[2]))
 assert.equal(w.simulated,false)
 assert.ok(w.aborted&&Math.abs(w.elapsed-302.446)<0.01)
 const inputs=w.events.filter(e=>e.kind==='input'&&e.primary)
 const first=w.events.filter(e=>e.kind==='saved'&&e.at<=inputs[5].at)
 const beforeQuery=replay(first)
 assert.equal(beforeQuery.failed,6)
 const all=replay(w.events.filter(e=>e.kind==='saved'))
 assert.ok(w.meter.calls.every(c=>c.status==='settled'))
 assert.equal(w.meter.calls.reduce((n,c)=>n+c.i+c.o,0),w.meter.arm.tokens)
 console.log(JSON.stringify({historical:{elapsed:w.elapsed,inputs:inputs.length,requests:w.outbound,tokens:w.meter.arm.tokens,stop:w.stopReason},offlineReplay:{beforeQuery,all}}))
}
