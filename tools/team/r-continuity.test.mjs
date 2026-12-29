import {hostCases} from './r-host-tests.mjs'

hostCases('r21',3,`
test('r21 restore cold dropped input and retain unconfirmed submission across restart',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const session=f.root.session
 const requests=[]
 f.services.sessionController.prompt=async req=>{requests.push(req);throw Error('connection lost')}
 session.append('user/message',{source:{kind:'user',rpcId:'before-restart'},content:[{type:'text',text:'start'}]})
 session.append('turn/end',{reason:{kind:'max-tokens'}})
 await f.unload()
 const restored=f.make()
 await restored.list(f.root)
 await restored.full.recoverIntake(session)
 assert.equal(requests.length,1)
 assert.equal((await savedR(f)).delivery.inputs[0].recovery.state,'unknown')
 await f.unload()
 const again=f.make()
 await again.list(f.root)
 await again.full.recoverIntake(session)
 assert.equal(requests.length,1)
 assert.deepEqual((await again.full.center('root')).delivery.unmatched,['before-restart'])
})
for(const cancel of [false,true])test('r21 queued recovery with Standard approval and intervening withdrawal='+cancel,async t=>{
 const f=await fullFixture(t,{team:'standard'})
 const session=f.root.session
 const input=(rpcId,text)=>session.append('user/message',{source:{kind:'user',rpcId},content:[{type:'text',text}]})
 input('initial','first')
 const first=await teamBatch(f,'first',[{id:'first',prompt:'create',outputFile:'first'}])
 session.append('turn/end',{reason:{kind:'completed'}})
 const requests=[]
 f.services.sessionController.prompt=async req=>{requests.push(req);return {accepted:true}}
 input('next','combine')
 session.append('tool/call',{name:'pstack_task_status',callId:'only-read'})
 session.append('tool/result',{message:{toolCallId:'only-read',isError:false}})
 session.append('turn/end',{reason:{kind:'max-tokens'}})
 await f.tasks.full.recoverIntake(session)
 assert.equal(requests.length,1)
 assert.equal((await savedR(f)).delivery.inputs.at(-1).recovery.state,'queued')
 if(cancel)await f.control(first.goalId,{action:'withdraw',revision:1},'user')
 input(requests[0].requestId,'combine')
 const submit=()=>teamBatch(f,'second',[{id:'second',prompt:'combine',outputFile:'second',upstream:[first.tasks[0].id]}])
 if(cancel){
   await assert.rejects(submit(),/Stale|withdrawn|upstream/i)
   const data=await savedR(f)
   assert.equal(data.goals.length,1)
   assert.equal(data.goals[0].withdrawal.state,'withdrawn')
   assert.equal(data.delivery.inputs.at(-1).links.length,0)
 }else{
   const second=await submit()
   const data=await savedR(f)
   assert.equal(data.goals.length,2)
   assert.equal(data.goals[1].requestId,'next')
   assert.equal(data.goals[1].id,second.goalId)
   assert.deepEqual(data.goals.map(g=>g.approvals[0].status),['pending','pending'])
   assert.ok(data.tasks.every(task=>!task.sessionId&&!task.granted))
 }
})
`)
