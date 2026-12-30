import {hostCases} from './r-host-tests.mjs'
hostCases('r45',4,`
test('r45 urgent agent yields only at confirmed write, wakes once and regenerates',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const start=async(id,priority)=>f.started((await teamBatch(f,id,[{id,prompt:id,priority}])).tasks[0])
 const a=await start('writer',0), b=await start('waiting',0), c=await start('urgent',10)
 const gate=deferred(),entered=deferred(),seq=[],wake=[],seen=new Map()
 const packets=[]
 t.after(await f.tasks.full.subscribeProgress('root',packet=>{
   packets.push(packet)
   for(const g of packet.rows)for(const row of g.tasks){
     if(row.wait==='file')seen.get(row.id)?.resolve()
   }
 }))
 const write=(t,fn)=>f.tasks.withWriteLease(f.agents.get(t.sessionId).session,f.cwd,{path:'shared.js'},fn)
 const held=write(a,async()=>{entered.resolve();await gate.promise;await writeFile(join(f.cwd,'shared.js'),'A');return {isError:false}})
 await Promise.race([held,entered.promise])
 const wait=async job=>{
   const ticket=deferred()
   seen.set(job.id,ticket)
   const promise=write(job,()=>assert.fail('stale edit')).then(result=>{
     assert.equal(result.value.state,'reread')
     wake.push(job.id)
   })
   await Promise.race([ticket.promise,promise.then(()=>assert.fail('no wait'))])
   return {promise}
 }
 const low=await wait(b),high=await wait(c)
 assert.deepEqual(wake,[])
 gate.resolve()
 await Promise.all([held,low.promise,high.promise])
 assert.deepEqual(wake,[c.id,b.id])
 for(const job of [c,b]){
   const agent=f.agents.get(job.sessionId)
   const prior=await readFile(join(f.cwd,'shared.js'),'utf8')
   await f.tasks.observeRead(agent.session,f.cwd,{agent,arguments:{path:'shared.js'}},async()=>({isError:false,value:prior}))
   await write(job,async()=>{await writeFile(join(f.cwd,'shared.js'),prior+(job===c?'C':'B'));return {isError:false}})
 }
 assert.equal(await readFile(join(f.cwd,'shared.js'),'utf8'),'ACB')
 const db=await savedR(f)
 assert.ok(db.tasks.every(t=>!t.fileWaits?.length&&!t.pendingWrite))
 for(const p of packets){if(seq.length)assert.ok(p.seq>seq.at(-1));seq.push(p.seq)}
 assert.equal(seq.at(-1),db.todoBoard.sequence)
 assert.ok(db.tasks.every(t=>t.snapshots?.length===1))
 const log=process.env.R46_QUEUE_TRACE
 if(log)await writeFile(log+'-'+process.env.TEAM_R_STAGE+'-'+process.pid+'.json',JSON.stringify({wake,seq,events:packets.flatMap(p=>p.rows.map(g=>[g.seq,g.id,g.tasks.map(t=>[t.id,t.wait])])),versions:db.tasks.flatMap(t=>t.snapshots.map(s=>[s.seq,s.before,s.after]))}),{flag:'wx',mode:0o600})
})
for(const mode of ['missing','failure','issues'])test('r45 ready negative '+mode,async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await f.started((await teamBatch(f,'negative',[{id:'one',prompt:'verify'}])).tasks[0])
 const ready=()=>f.work(a,{action:'ready',revision:1,evidence:'please review'})
 if(mode==='issues'){
   await ready()
   f.stop(a);await f.sync()
   const v=await f.started(f.tasks.get(f.root,(await savedR(f)).tasks.at(-1).id))
   await f.check(v)
   await f.work(v,{action:'report',verdict:'ISSUES',taskId:a.id,evidence:'missing integration'})
   f.stop(v);await f.sync()
   assert.ok((await savedR(f)).tasks.some(t=>t.report?.verdict==='ISSUES'))
 }else{
   f.services.tools.execute=async()=>mode==='missing'?{results:[]}:{results:[{result:{isError:true,value:{exitCode:1,stdout:{text:'AssertionError'}}}}]}
   const result=await ready().catch(e=>({error:e.message}))
   assert.ok(result.accepted===false||/terminal test result/.test(result.error),JSON.stringify(result))
   assert.equal((await savedR(f)).tasks.length,1)
 }
 const db=await savedR(f)
 assert.notEqual(db.goals[0].status,'verified')
 assert.notEqual(db.todoBoard.todos[0].delivery.conclusion,'verified')
})
`)
