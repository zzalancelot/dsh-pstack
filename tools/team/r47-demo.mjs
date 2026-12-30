import fs from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {sessions} from './r47-sessions.mjs'
import {pool} from './r47-pool.mjs'
import {standard} from './r47-native.mjs'
import {bridge} from './r47-bridge.mjs'
import {capacity} from './r47-capacity.mjs'
import {textChecks} from './r47-checks.mjs'

const root=fs.mkdtempSync('/private/tmp/pool47-')
console.log(root)
const registry=sessions(),slots=capacity(3,60),agents=[],events=[]
const rule=(file,required,review=required)=>({file,required:[required],review:[review]})
const policies={'1/1':rule('guide.md','# Guide'),'2/1':rule('intro.txt','Welcome'),
 '3/1':rule('safety.txt','Safety'),'4/1':rule('exit.txt','Exit','Exit safely'),'6/1':rule('notice.txt','Unplug')}
const pool47=pool(join(root,'pool.db'),registry,textChecks(policies))
const dispatch=bridge(pool47,slots)
const human=(action,id,title)=>pool47.run(registry.human,{id,action,title,revision:1,operation:randomUUID()})
const reply=(action,extra={})=>({text:JSON.stringify({action,...extra})})
const save=(file,content)=>({tool:'write',args:{path:file,file_path:file,content}})
const read=file=>({tool:'read',args:{path:file,file_path:file}})
const stop=pool47.subscribe(0,e=>{events.push(e);fs.appendFileSync(join(root,'events.jsonl'),JSON.stringify(e)+'\n')})
function barrier(n){
 const ids=[],gate=Promise.withResolvers()
 return async id=>{
   ids.push(id)
   if(ids.length===n){
     assert.equal(new Set(ids).size,n)
     assert.equal(slots.active,n)
     fs.appendFileSync(join(root,'overlap.jsonl'),JSON.stringify({at:Date.now(),ids,active:slots.active})+'\n')
     gate.resolve()
   }
   const timer=setTimeout(()=>gate.reject(Error('no overlap')),5000)
   try{await gate.promise}finally{clearTimeout(timer)}
 }
}
async function judge(p,t){
 const result=pool47.run(p.handle,{action:'review',id:t.id,revision:t.revision,submissionId:t.current,operation:randomUUID()})
 const check=result.review.proof
 // Deterministic local stand-in chooses based on a real independent inspection.
 return dispatch(p,t,{inspect:check},[check.passed?reply('accept'):reply('return',{reason:'Missing safe exit instruction'})])
}
const snapshot=()=>pool47.snapshot().todos
async function park(p,t){
 const cursor=pool47.snapshot().cursor
 await dispatch(p,t,'Wait for child submissions',[reply('wait')])
 assert.equal(slots.active,0)
 const result=Promise.withResolvers()
 const unsubscribe=pool47.subscribe(cursor,e=>{
   if(e.id===t.id&&e.type==='wake'&&e.actor===p.id)result.resolve(e)
 })
 return async()=>{
   const timer=setTimeout(()=>result.reject(Error('lost wake')),5000)
   try{assert.equal((await result.promise).revision,t.revision)}
   finally{clearTimeout(timer);unsubscribe()}
 }
}
try{
 const starts=await Promise.allSettled(['1P','2P','3P','4P','5P'].map(id=>slots.turn(id,async()=>{
   const p=await standard(root,id,registry)
   agents.push(p)
   return p
 })))
 for(const x of starts)if(x.status==='rejected')throw x.reason
 const [a,b,c,d,e]=starts.map(x=>x.value)
 const intake=human('offer',null,'Assemble a guide with welcome, safety and safe exit')
 const claim=(p,t,gate)=>dispatch(p,t,t.title,[{...reply('claim'),gate}])
 const owner=await claim(a,intake)
 const items=await dispatch(a,owner,owner.title,[reply('offer',{items:['Welcome','Safety with notice','Exit safely']})])
 const resumeOwner=await park(a,owner)
 assert.equal(slots.active,0)
 const gate=barrier(3)
 const workers=[b,c,d]
 const work=Promise.all(workers.map((p,i)=>claim(p,items[i],()=>gate(p.id))))
 assert.equal(snapshot()[0].waiting,true)
 const calls=a.frames.length
 const other=human('offer',null,'Separate pending request')
 human('cancel',other.id)
 const [intro,safety,exit]=await work
 const [notice]=await dispatch(c,safety,safety.title,[reply('offer',{items:['Unplug']})])
 const resumeSafety=await park(c,safety)
 const leaf=await claim(e,notice)
 const publish=(p,t,body,extra=[],gate)=>dispatch(p,t,{task:t.title,body},[...extra,
   {...save(policies[t.id+'/1'].file,body),gate},reply('ready')])
 const simultaneous=barrier(3)
 const [first,second,third]=await Promise.all([[b,intro,'Welcome'],[e,leaf,'Unplug'],[d,exit,'Exit']].map(
   ([p,t,body])=>publish(p,t,body,[],()=>simultaneous(p.id))))
 assert.throws(()=>pool47.run(a.handle,{id:6,action:'review',revision:1,submissionId:second.current,operation:'ancestor'}),/requester/)
 await resumeSafety()
 const acceptedLeaf=await judge(c,second)
 const middle=await publish(c,safety,'Safety: '+acceptedLeaf.history.at(-1).proof.body)
 await resumeOwner()
 assert.equal(a.frames.length,calls)
 assert.equal(snapshot()[0].waiting,false)
 const ok1=await judge(a,first),ok2=await judge(a,middle),rework=await judge(a,third)
 assert.equal(rework.state,'changes_requested')
 const resumeRevision=await park(a,owner)
 const fixed=await publish(d,rework,'Exit safely',[read('exit.txt')])
 await resumeRevision()
 const ok3=await judge(a,fixed)
 assert.equal(ok3.history.length,2)
 const body=['# Guide',...[ok1,ok2,ok3].map(t=>t.history.at(-1).proof.body)].join('\n')
 const delivery=await publish(a,owner,body)
 assert.equal(delivery.state,'submitted')
 assert.deepEqual(snapshot().map(t=>t.state),['submitted','accepted','accepted','accepted','cancelled','accepted'])
 assert.equal(events.filter(e=>e.type==='claim').length,5)
 assert.equal(events.filter(e=>e.type==='wake').length,3)
 assert.equal(slots.active,0)
 assert.equal(Object.values(pool47.read().turns).filter(t=>!t.response).length,0)
 const stats=agents.map(p=>{
   const rows=p.read()
   const tokens=rows.filter(e=>e.kind==='assistant').reduce((n,e)=>n+e.tokens,0)
   assert.equal(tokens,p.frames.length*9)
   assert.equal(p.pending.size,0)
   return {id:p.id,session:registry.who(p.handle).session,requests:p.frames.length,tokens,
     writes:rows.filter(e=>e.phase==='confirmed').length,tools:p.frames[0].tools}
 })
 assert.equal(new Set(stats.map(s=>s.session)).size,5)
 assert.equal(stats.reduce((n,s)=>n+s.writes,0),6)
 const result={todos:snapshot(),stats,peak:slots.peak,turns:slots.spent,active:slots.active,
   events:events.length,pending:agents.reduce((n,p)=>n+p.pending.size,0),delivery:delivery.current}
 fs.writeFileSync(join(root,'summary.json'),JSON.stringify(result,null,2))
 console.log(result)
}finally{
 stop()
 for(const p of agents)p.close()
 pool47.close()
}
