import {hostCases} from './r-host-tests.mjs'
hostCases('r45',8,`
const data45=async f=>JSON.parse(await readFile(join(f.cwd,'.pstack/workspace-tasks/root.json')))
const start45=async(f,name)=>f.started((await teamBatch(f,name,[{id:name,prompt:name}])).tasks[0],f.tasks)
const put45=(f,t,p,body)=>f.tasks.withWriteLease(f.agents.get(t.sessionId).session,f.cwd,{path:p},async()=>{await writeFile(join(f.cwd,p),body);return {isError:false}})
test('r45 native long alternation',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'alpha'),b=await start45(f,'beta')
 let body=''
 for(const task of [a,b,a,b,a,b]){
 const agent=f.agents.get(task.sessionId),args={path:'x'}
 if(body)await f.tasks.observeRead(agent.session,f.cwd,{agent,arguments:args},async()=>({isError:false,value:await readFile(join(f.cwd,'x'),'utf8')}))
 body+=task.id
 await f.tasks.withWriteLease(agent.session,f.cwd,args,async()=>{await writeFile(join(f.cwd,'x'),body);return {isError:false}},()=>({visible:true,callId:body}),{agent,name:'write'})
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),body)
 }
})
test('r45 human change before new agent read',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'alpha'),b=await start45(f,'beta')
 await put45(f,a,'x','A')
 await writeFile(join(f.cwd,'x'),'Human')
 const agent=f.agents.get(b.sessionId),args={path:'x'}
 await f.tasks.observeRead(agent.session,f.cwd,{agent,arguments:args},async()=>({isError:false,value:await readFile(join(f.cwd,'x'),'utf8')}))
 try{await f.tasks.withWriteLease(agent.session,f.cwd,args,async()=>{await writeFile(join(f.cwd,'x'),'B');return {isError:false}},()=>({visible:true,callId:'b'}),{agent,name:'write'})}catch(err){console.log(err.message)}
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),'Human')
})
test('r45 case alias requires read',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'alpha'),b=await start45(f,'beta')
 await put45(f,a,'x','A')
 if(!(await readFile(join(f.cwd,'X'),'utf8').catch(()=>null)))return t.skip()
 const agent=f.agents.get(b.sessionId),args={path:'X'}
 try{console.log(await f.tasks.withWriteLease(agent.session,f.cwd,args,async()=>{await writeFile(join(f.cwd,'X'),'B');return {isError:false}},()=>({visible:true,callId:'b'}),{agent,name:'write'}))}catch(e){console.log(e.message)}
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),'A')
})

const group=(f,x,files)=>f.work(x,{action:'acquire-files',revision:1,writeScopes:files})
const drop=(f,x)=>f.work(x,{action:'release-files',revision:1})
async function observe(f,t,file){
 const agent=f.agents.get(t.sessionId)
 await f.tasks.observeRead(agent.session,f.cwd,{agent,arguments:{path:file}},async()=>({isError:false,value:await readFile(join(f.cwd,file),'utf8')}))
}
async function queueEvent(id,fn){
 const channel=(await import('node:diagnostics_channel')).channel('pstack.persist')
 const gate=deferred(),on=({data})=>{if(data.tasks.find(t=>t.id===id)?.fileWaits?.length)gate.resolve()}
 channel.subscribe(on)
 const done=fn()
 try{await Promise.race([gate.promise,done.then(()=>assert.fail('not queued'))])}
 finally{channel.unsubscribe(on)}
 return {done}
}
test('r45 two workers reverse file sets, no partial grant, fresh reads',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'a'),b=await start45(f,'b')
 const first=await group(f,a,['x','y'])
 assert.ok(first.acquired)
 const {done}=await queueEvent(b.id,()=>group(f,b,['z','y','x']))
 const d=await data45(f)
 assert.deepEqual(d.tasks[1].fileWaits[0].files,['x','y','z'])
 assert.deepEqual(d.todoBoard.resources.find(r=>r.task===b.id).grant,[])
 assert.deepEqual(d.todoBoard.resources.find(r=>r.task===a.id).grant,['x','y'])
 await assert.rejects(put45(f,a,'z','bad'),/Outside/)
 await put45(f,a,'x','A')
 await put45(f,a,'y','B')
 assert.equal((await done).state,'reread')
 await assert.rejects(group(f,b,['y','x']),/Read current/)
 for(const path of ['x','y'])await observe(f,b,path)
 assert.ok((await group(f,b,['y','x'])).acquired)
 await put45(f,b,'y','BB')
 await put45(f,b,'x','AA')
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),'AA')
 assert.equal((await data45(f)).tasks[1].fileSet,undefined)
})
test('r45 invalid set, manual grant, cancellation and failed member protect remaining files',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'a'),b=await start45(f,'b')
 await f.plan(a,'dir')
 for(const files of [['dir/x','out'],['dir/x','../z'],['dir/a','dir/A'],['.git/index']])
   await assert.rejects(group(f,a,files))
 await group(f,b,['x','y'])
 await writeFile(join(f.cwd,'x'),'Human')
 await assert.rejects(put45(f,b,'x','bad'),/changed/)
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),'Human')
 assert.ok((await group(f,b,['y','z'])).acquired)
 await drop(f,b)
 assert.equal((await data45(f)).tasks[1].fileSet,undefined)
})
test('r45 cold active queue restores priority, FIFO, sessions and actual writes',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const holder=await start45(f,'holder')
 const late=await start45(f,'late')
 const first=await start45(f,'first')
 const high=await f.started((await teamBatch(f,'high',[{id:'high',prompt:'urgent',priority:9}])).tasks[0])
 const jobs=[high,first,late,holder]
 await group(f,holder,['x','y'])
 const pending=[]
 for(const job of [first,late,high]){
   const {done}=await queueEvent(job.id,()=>group(f,job,['y','x']))
   pending.push(assert.rejects(done,/cancelled|abort/i))
 }
 const before=await data45(f)
 assert.equal(before.tasks.filter(x=>x.fileWaits?.length).length,3)
 await f.unload()
 await Promise.all(pending)
 for(const job of jobs)f.states.get(job.sessionId).running=false
 const stale=f.tasks
 f.tasks=f.make()
 await f.tasks.list(f.root)
 const restored=await data45(f)
 assert.equal(restored.tasks.filter(x=>x.reclaim).length,4)
 assert.ok(['starting','running'].includes(restored.tasks.find(t=>t.id===high.id).status),JSON.stringify(restored.tasks.map(t=>[t.id,t.status,t.priority,t.error])))
 await assert.rejects(stale.withWriteLease(f.agents.get(first.sessionId).session,f.cwd,{path:'x'},()=>assert.fail('late')),/Stale/)
 let prior=''
 for(const job of jobs){
   await f.tasks.list(f.root)
   const active=await f.started(f.tasks.get(f.root,job.id),f.tasks)
   assert.equal(active.status,'running',JSON.stringify((await data45(f)).tasks.map(t=>[t.id,t.status,t.error])))
   assert.equal(active.sessionId,job.sessionId)
   const d=await data45(f),row=d.tasks.find(t=>t.id===job.id)
   assert.equal(row.generation,before.tasks.find(t=>t.id===job.id).generation)
   assert.deepEqual(row.reclaim.files,['x','y'])
   await assert.rejects(put45(f,active,'x','unapproved retry'),/Reacquire/)
   if(prior){
     await assert.rejects(group(f,active,['y','x']),/Read current/)
     for(const name of ['x','y'])await observe(f,active,name)
   }
   assert.ok((await group(f,active,['y','x']).catch(async e=>{throw Error(e.message+JSON.stringify((await data45(f)).tasks.map(t=>[t.id,t.status,t.role,t.granted,t.blockers,t.waitCause,t.reclaim?.order]))) })).acquired)
   prior+=job.id
   await put45(f,active,'x',prior)
   await put45(f,active,'y',prior)
   assert.equal((await data45(f)).tasks.find(t=>t.id===job.id).snapshots.length,2)
   await f.check(active)
   await f.work(active,{action:'report',verdict:'PASS',evidence:'files checked'})
   f.stop(active)
   await f.tasks.list(f.root)
   assert.equal((await f.tasks.get(f.root,active.id)).status,'completed')
   const review=(await data45(f)).tasks.findLast(x=>x.goalId===row.goalId&&x.role==='acceptance')
   const v=await f.started(f.tasks.get(f.root,review.id),f.tasks)
   assert.equal(v.status,'running',JSON.stringify((await data45(f)).tasks.map(t=>[t.id,t.status,t.granted,t.blockers,t.reclaim?.order])))
   const check=await f.check(v)
   await f.work(v,{action:'report',verdict:'PASS',evidence:'independent',coverage:Object.fromEntries(review.criteria.map((_,i)=>['C'+(i+1),[check.id]]))})
   finishChild(f,v);f.stop(v)
   await f.tasks.list(f.root)
   assert.equal((await data45(f)).goals.find(g=>g.id===row.goalId).status,'verified')
 }
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),prior)
 assert.equal(await readFile(join(f.cwd,'y'),'utf8'),prior)
})
test('r45 Standard set requires approval and journaled writes, waiter cancellation releases no partial lease',async t=>{
 const f=await fullFixture(t,{team:'standard'})
 const start=async id=>{
   const r=await teamBatch(f,id,[{id,prompt:id}])
   const row=(await data45(f)).tasks.find(t=>t.id===r.tasks[0].id)
   assert.ok(row.approvalId)
   assert.equal(row.sessionId,undefined)
   await f.control(r.goalId,{action:'decide',answer:'approve',approvalId:row.approvalId},'user')
   const job=await f.started(f.tasks.get(f.root,row.id))
   return {...job,goalId:r.goalId}
 }
 const a=await start('alpha'),b=await start('beta')
 await group(f,a,['x','y'])
 const {done}=await queueEvent(b.id,()=>group(f,b,['y','z']))
 const cancelled=assert.rejects(done,/cancelled|stale/i)
 await f.control(b.goalId,{action:'cancel',taskId:b.id},'user')
 await cancelled
 await put45(f,a,'x','first')
 const agent=f.agents.get(a.sessionId)
 for(const name of ['apply_patch','rename','delete','bash'])
   await assert.rejects(f.tasks.withWriteLease(agent.session,f.cwd,{path:'y'},()=>assert.fail(),undefined,{name,agent}),/Unsupported/)
 await put45(f,a,'y','second')
 const d=await data45(f)
 assert.deepEqual(d.tasks[0].snapshots.map(s=>s.file),['x','y'])
 assert.equal(d.tasks[1].fileWaits,undefined)
 assert.equal(d.tasks[1].fileSet,undefined)
})
test('r45 group with missing receipt never replays the unconfirmed file',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'one'),b=await start45(f,'two')
 await group(f,a,['x','y'])
 const agent=f.agents.get(a.sessionId)
 let count=0
 await assert.rejects(f.tasks.withWriteLease(agent.session,f.cwd,{path:'x'},async()=>{count++;await writeFile(join(f.cwd,'x'),'once');return {}},()=>({visible:true,callId:'native'}),{name:'write',agent}),/Unconfirmed/)
 await assert.rejects(put45(f,b,'x','again'),/Unconfirmed/)
 await put45(f,b,'y','safe')
 assert.equal(await readFile(join(f.cwd,'y'),'utf8'),'safe')
 assert.equal(count,1)
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),'once')
 assert.equal((await data45(f)).tasks[0].pendingWrite.file,'x')
})
`)
