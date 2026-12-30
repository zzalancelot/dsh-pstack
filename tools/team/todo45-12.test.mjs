import {test} from 'node:test'
import assert from 'node:assert/strict'
import {canReclose,deliveryFacts} from './todo-proof.mjs'
import {hostCases} from './r-host-tests.mjs'
test('no inferred business verdict or stale closeout',()=>{
 const g={todo:true,revision:2,status:'failed'}
 const t={revision:2,sessionId:'s',todoOwner:true,checks:[{passed:true,fingerprint:'v'}],status:'failed',report:{verdict:'PASS'}}
 assert.ok(canReclose(t,g,'v'))
 for(const x of [{reclose:{}},{pendingWrite:{}},{revision:1},{paused:true},{stopReason:'budget'}])assert.ok(!canReclose({...t,...x},g,'v'))
 assert.ok(!canReclose(t,g,'changed'))
 assert.equal(deliveryFacts(g,[t]).conclusion,'unconfirmed')
 assert.equal(deliveryFacts(g,[{...t,checks:[{passed:false,terminal:true}]}]).evidence[0].check,'failed')
})
hostCases('r45',1,`
test('r45 invalidate late tool and permit one closeout-only turn',async t=>{
 const f=await fullFixture(t,{team:'standard'})
 const r=await teamBatch(f,'build',[{id:'job',prompt:'build'}])
 const approval=(await f.view()).goals[0].approvals[0]
 await f.control(r.goalId,{action:'decide',answer:'approve',approvalId:approval.id},'user')
 const a=await f.started(f.tasks.get(f.root,r.tasks[0].id))
 await f.check(a)
 await f.work(a,{action:'report',verdict:'PASS',evidence:'tests passed'})
 const late=async()=>{
   finishChild(f,a)
   f.agents.get(a.sessionId).session.events.splice(-2,0,{type:'tool/call',data:{name:'read',callId:'late'}})
   f.states.get(a.sessionId).running=false
   await f.sync()
 }
 await late()
 const b=await f.started(f.tasks.get(f.root,a.id))
 assert.equal(b.sessionId,a.sessionId)
 assert.ok((await savedR(f)).tasks[0].reclose)
 await late()
 assert.equal((await savedR(f)).tasks[0].status,'failed')
})
`)