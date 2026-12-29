import {hostCases} from './r-host-tests.mjs'
hostCases('r13',1,`
test('r13 unmatched inputs survive unrelated delivery, revisions and duplicate events',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const input=rpcId=>f.root.session.append('user/message',{source:{kind:'user',rpcId},content:[{type:'text',text:'revise work'}]})
 input('one')
 input('one')
 input('two')
 const r=await teamBatch(f,'revise second',[{id:'start',prompt:'begin',outputFile:'x'}])
 const view=await f.view()
 assert.deepEqual(view.delivery.unmatched,['one'])
 input('change')
 await f.control(r.goalId,{action:'revise',taskIds:[r.tasks[0].id],prompt:'adjust'},'parent')
 const data=await savedR(f)
 assert.equal(data.delivery.inputs.length,3)
 assert.equal(data.delivery.inputs[2].links[0].revision,2)
 assert.equal(data.delivery.inputs[2].links[0].action,'revise')
 const g=data.goals[0]
 assert.deepEqual([...new Set(g.lifecycle.map(x=>x.revision))],[1,2])
 assert.deepEqual((await f.view()).delivery.unmatched,['one'])
 const stop=await f.control(r.goalId,{action:'withdraw',revision:2})
 assert.equal((await savedR(f)).goals[0].lifecycle.at(-1).state,stop.withdrawal.state)
})
`)
