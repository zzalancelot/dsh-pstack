import {hostCases} from './r-host-tests.mjs'
hostCases('r45',5,`
const data45=async f=>JSON.parse(await readFile(join(f.cwd,'.pstack/workspace-tasks/root.json')))
const start45=async(f,name)=>f.started((await teamBatch(f,name,[{id:name,prompt:name}])).tasks[0])
const put45=(f,t,p,body)=>f.tasks.withWriteLease(f.agents.get(t.sessionId).session,f.cwd,{path:p},async()=>{await writeFile(join(f.cwd,p),body);return {isError:false}})
test('r45 same file A then B then A with reread',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'alpha'), b=await start45(f,'beta')
 await put45(f,a,'x.js','A')
 const one=await readFile(join(f.cwd,'x.js'),'utf8')
 await put45(f,b,'x.js',one+'B')
 const two=await readFile(join(f.cwd,'x.js'),'utf8')
 await put45(f,a,'x.js',two+'A')
 assert.equal(await readFile(join(f.cwd,'x.js'),'utf8'),'ABA')
})
test('r45 auto file from two tasks, separate files',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'alpha'), b=await start45(f,'beta')
 await Promise.all([put45(f,a,'x.js','A'),put45(f,b,'y.js','B')])
 await put45(f,a,'z.js','C')
 console.log('scope', (await data45(f)).todoBoard.resources)
})
test('r45 standard roundtrip alternating writes',async t=>{
 const f=await fullFixture(t,{team:'standard'})
 const start=async name=>{
   const r=await teamBatch(f,name,[{id:name,prompt:name}])
   const approvalId=(await f.view()).goals.find(g=>g.id===r.goalId).approvals[0].id
   await f.control(r.goalId,{action:'decide',answer:'approve',approvalId},'user')
   return f.started(f.tasks.get(f.root,r.tasks[0].id))
 }
 const a=await start('one'),b=await start('two')
 for(const [who,s] of [[a,'A'],[b,'B'],[a,'A']]){
   const content=await readFile(join(f.cwd,'api.js'),'utf8').catch(()=>'')
   console.log('write',who.id,content,s)
   await put45(f,who,'api.js',content+s)
 }
 assert.equal(await readFile(join(f.cwd,'api.js'),'utf8'),'ABA')
})
test('r45 scope history is not active ownership',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'A')
 await put45(f,a,'x','1')
 await put45(f,a,'z','2')
 const row=(await data45(f)).todoBoard.resources[0]
 assert.deepEqual(row.grant,['z'])
 assert.deepEqual(row.scope,['x','z'])
 assert.equal(row.history.length,2)
})
test('r45 dispatch requires fresh per-agent read after another writer',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await start45(f,'alpha'),b=await start45(f,'beta')
 const actor=f.agents.get(a.sessionId),args={path:'x'}
 const run=()=>f.tasks.withWriteLease(actor.session,f.cwd,args,async()=>{
   await writeFile(join(f.cwd,'x'),'ABA');return {isError:false}
 },()=>({visible:true,callId:'write'}),{agent:actor,name:'write'})
 await put45(f,a,'x','A')
 await put45(f,b,'x','AB')
 assert.equal((await run()).value.state,'reread')
 await f.tasks.observeRead(actor.session,f.cwd,{agent:actor,arguments:args},async()=>({isError:false,value:await readFile(join(f.cwd,'x'),'utf8')}))
 await run()
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),'ABA')
 await writeFile(join(f.cwd,'x'),'Human')
 await assert.rejects(run(),/changed/i)
})
`)
