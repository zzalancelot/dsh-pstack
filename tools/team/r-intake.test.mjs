import {hostCases} from './r-host-tests.mjs'
hostCases('r20',1,`
test('r20 status-only truncation resumes once and binds original through second truncation',async t=>{
 const f=await fullFixture(t,{team:'lite'}), session=f.root.session, requests=[]
 f.services.sessionController.prompt=async r=>{requests.push(r);return {accepted:true}}
 const emit=(type,data)=>{
   session.append(type,data)
   f.tasks.full.observeIntake(session,session.events.at(-1))
 }
 const truncate=rpcId=>{
   emit('user/message',{source:{kind:'user',rpcId},content:[{type:'text',text:'work'}]})
   emit('tool/call',{name:'pstack_task_status'})
   emit('turn/end',{reason:{kind:'max-tokens'}})
   f.tasks.full.observeIntake(session,session.events.at(-1))
 }
 const wait=async n=>{
   const until=Date.now()+1500
   while(requests.length<n&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,10))
   assert.equal(requests.length,n)
   assert.equal(requests[n-1].sessionId,session.id)
   assert.equal(requests[n-1].mode,'queue')
 }
 truncate('original')
 await wait(1)
 truncate(requests[0].requestId)
 await wait(2)
 emit('user/message',{source:{kind:'user',rpcId:requests[1].requestId},content:requests[1].content})
 const a=await teamBatch(f,'first',[{id:'x',prompt:'do work',outputFile:'x'}])
 const b=await teamBatch(f,'again',[{id:'x',prompt:'do work',outputFile:'x'}])
 assert.equal(a.goalId,b.goalId)
 const data=await savedR(f)
 assert.equal(data.goals.length,1)
 assert.equal(data.goals[0].requestId,'original')
 assert.deepEqual(data.delivery.inputs.map(x=>x.id),['original'])
})
`)
