// Independent read-only reconciliation of the synthetic five-session exercise.
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {digest} from './r47-pool.mjs'

const root=process.argv[2]
const file=name=>readFileSync(join(root,name),'utf8')
const rows=name=>file(name).trim().split('\n').map(x=>JSON.parse(x))
const summary=JSON.parse(file('summary.json'))
const db=new DatabaseSync(join(root,'pool.db'),{readOnly:true})
const s=JSON.parse(db.prepare('SELECT data FROM pool WHERE id=1').get().data)
db.close()
const events=rows('events.jsonl')
assert.deepEqual(events,s.events.map(({review,...event})=>event))
assert.deepEqual(events.map(e=>e.seq),events.map((_,i)=>i+1))
assert.ok(Object.values(s.turns).every(t=>t.response))
assert.equal(summary.active,0)
assert.equal(summary.pending,0)
assert.equal(summary.peak,3)
assert.deepEqual(s.todos.map(t=>t.state),['submitted','accepted','accepted','accepted','cancelled','accepted'])
const sessions=new Map()
let tokens=0,writes=0
for(const stat of summary.stats){
 assert.match(stat.id,/^[1-5]P$/)
 const log=rows(stat.id+'/single/home/events')
 const inputs=log.filter(e=>e.kind==='input')
 assert.ok(inputs.length&&inputs.every(e=>e.primary&&e.session===stat.session))
 assert.equal(inputs.length,log.filter(e=>e.kind==='end'&&e.reason==='completed').length)
 const cost=log.filter(e=>e.kind==='assistant').reduce((a,e)=>a+e.tokens,0)
 assert.equal(cost,stat.requests*9)
 tokens+=cost
 const calls=new Map()
 for(const e of log.filter(e=>e.kind==='write-state')){
   if(e.phase==='dispatch'){assert.ok(!calls.has(e.op));calls.set(e.op,false)}
   else{assert.equal(e.phase,'confirmed');assert.equal(calls.get(e.op),false);calls.set(e.op,true)}
 }
 assert.ok([...calls.values()].every(Boolean))
 writes+=calls.size
 sessions.set(stat.id,{session:stat.session,log})
}
assert.equal(new Set([...sessions.values()].map(v=>v.session)).size,5)
assert.equal(writes,6)
const overlap=rows('overlap.jsonl')
assert.equal(overlap.length,2)
for(const sample of overlap){
 assert.equal(new Set(sample.ids).size,3)
 for(const id of sample.ids){
   const last=sessions.get(id).log.filter(e=>e.at<=sample.at&&['input','end'].includes(e.kind)).at(-1)
   assert.equal(last.kind,'input')
 }
}
const ids=new Set()
for(const t of s.todos){
 const stream=events.filter(e=>e.id===t.id)
 assert.equal(stream.filter(e=>e.type==='claim').length,t.executor?1:0)
 assert.equal(stream.filter(e=>e.type==='wait').length,stream.filter(e=>e.type==='wake').length)
 for(const v of t.history){
   assert.ok(!ids.has(v.submissionId))
   ids.add(v.submissionId)
   assert.equal(v.session,sessions.get(t.executor).session)
   assert.equal(v.proof.version,digest(v.proof.body))
   assert.equal(v.proof.passed,true)
   const flow=stream.filter(e=>e.submissionId===v.submissionId)
   assert.deepEqual(flow.map(e=>e.type),t.id===1?['submit']:['submit','review',v===t.history.at(-1)?'accept':'return'])
   assert.ok(flow.slice(1).every(e=>e.actor===t.requester))
   if(t.id!==1)assert.equal(s.events[flow[1].seq-1].review.proof.passed,flow[2].type==='accept')
   if(v.submissionId===t.current){
     assert.match(v.proof.file,/^[a-z]+\.(txt|md)$/)
     assert.equal(file(t.executor+'/single/project/'+v.proof.file),v.proof.body)
     const children=s.todos.filter(c=>c.parent===t.id)
     assert.deepEqual(v.children,children.map(c=>c.current))
     for(const child of children)assert.ok(v.proof.body.includes(child.history.at(-1).proof.body))
   }
 }
 console.log(t.id,t.executor,t.state,stream.map(e=>e.seq+'-'+e.type).join(' '))
}
assert.equal(ids.size,6)
console.log({tokens,writes,overlap,events:events.length})
