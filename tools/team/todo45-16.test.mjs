import {currentProgress} from './todo-feed.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
test('bound Full facts and prioritize recent commits',()=>{
 const todos=Array.from({length:200},(_,i)=>({id:String(i),tasks:[{id:'t',phase:'check'}]}))
 const facts=currentProgress({todos,events:[{id:'99',seq:101}],sequence:101})
 assert.ok(facts.length<6100)
 const view=JSON.parse(facts.slice('PSTACK_FACTS '.length))
 assert.equal(view.rows[0].goal,'99')
 assert.ok(view.omitted>0)
})
import {hostCases} from './r-host-tests.mjs'
hostCases('r45',2,`
const setup4514=async t=>{
 const f=await fullFixture(t,{team:'lite'}), packets=[]
 const off=await f.tasks.full.subscribeProgress('root',x=>packets.push(x));t.after(off)
 const a=await f.started((await teamBatch(f,'alpha',[{id:'a',prompt:'alpha'}])).tasks[0])
 const latest=()=>packets.flatMap(p=>p.rows).at(-1)
 return {f,a,packets,latest}
}
test('r45 qa4514 push write and agent blocked despite green',async t=>{
 const {f,a,packets,latest}=await setup4514(t)
 const w=f.agents.get(a.sessionId)
 await f.tasks.withWriteLease(w.session,f.cwd,{path:'unit.js'},async()=>{await writeFile(join(f.cwd,'unit.js'),'x');return {isError:false}})
 await f.check(a)
 assert.ok(latest().tasks[0].checks[0].passed)
 assert.ok(packets.flatMap(p=>p.rows).some(g=>g.tasks[0]?.pending))
 assert.equal(latest().tasks[0].pending,false)
 assert.equal(latest().delivery.conclusion,'unconfirmed')
 await f.work(a,{action:'report',verdict:'BLOCKED',evidence:'cannot verify contract'})
 assert.equal(latest().tasks[0].report,'BLOCKED')
 const notice=f.tasks.full.notice(f.root,[])
 assert.match(notice,/"agentVerdict":"BLOCKED"/)
 assert.match(notice,/"conclusion":"unconfirmed"/)
})
test('r45 qa4514 protocol stop',async t=>{
 const {f,a,packets,latest}=await setup4514(t)
 await f.check(a)
 for(let i=0;i<2;i++)await f.definitions.get('pstack_check').definition.execute({suite:'custom'},{agent:f.agents.get(a.sessionId),callId:'bad'+i})
 f.stop(a);await f.sync()
 const notice=f.tasks.full.notice(f.root,[])
 const facts=latest().delivery.evidence[0]
 assert.equal(facts.protocol,2)
 assert.equal(facts.stop,'protocol')
 assert.equal(facts.execution,'failed')
 assert.equal(facts.check,'recorded')
 assert.equal(facts.recovery,'review')
 assert.ok(notice.includes(JSON.stringify(facts)),notice)
 assert.deepEqual((await savedR(f)).todoBoard.todos[0].delivery,latest().delivery)
 assert.equal(latest().delivery.conclusion,'unconfirmed')
 assert.equal(latest().delivery.evidence[0].agentVerdict,undefined)
})

`,["isolated-node"])
