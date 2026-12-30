import {hostCases} from './r-host-tests.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {statusSignal,commitSignal} from './todo-signal.mjs'
test('restricted progress data and generation fence',()=>{
 const sample=text=>statusSignal({content:[{type:'thinking',text:'module finished'},{type:'text',text}]})
 assert.equal(sample('private key: secret; module finished'),undefined)
 assert.deepEqual(sample('next test; waiting for approval'),{next:'verification',blocked:'approval'})
 const data={goals:[{id:'g',revision:1,todo:true}]},key={id:'a',revision:1,generation:3,seq:8,session:'a'}
 const t={...key,goalId:'g',sessionId:'a'}
 assert.ok(commitSignal(data,t,key,{current:'verification'}))
 for(const change of [{},{seq:7},{generation:2,seq:10},{session:'b',seq:11}])
   assert.equal(commitSignal(data,t,{...key,...change},{}),false)
})
hostCases('r45',3,`
const setup4514=async t=>{
 const f=await fullFixture(t,{team:'lite'}), packets=[]
 const off=await f.tasks.full.subscribeProgress('root',x=>packets.push(x));t.after(off)
 const a=await f.started((await teamBatch(f,'alpha',[{id:'a',prompt:'alpha'}])).tasks[0])
 const latest=()=>packets.flatMap(p=>p.rows).at(-1)
 return {f,a,packets,latest}
}
test('r45 qa4514 resource change only',async t=>{
 const {f,a,latest,packets}=await setup4514(t)
 const work=files=>f.work(a,{action:'acquire-files',revision:1,writeScopes:files})
 await work(['x','y'])
 const n=packets.length
 const db=async()=>JSON.parse(await readFile(join(f.cwd,'.pstack/workspace-tasks/root.json')))
 const prev=(await db()).todoBoard.resources[0].grant
 await f.work(a,{action:'release-files',revision:1})
 assert.deepEqual(prev,['x','y'])
 assert.deepEqual((await db()).todoBoard.resources[0]?.grant,[])
 assert.ok(packets.length>n)
 assert.deepEqual(latest().tasks[0].files.grant,[])
 assert.ok(packets.flatMap(p=>p.rows).some(g=>g.tasks[0]?.files.grant.length===2))
})
test('r45 qa4514 worker message only',async t=>{
 const {f,a,packets}=await setup4514(t)
 const n=packets.length,session=f.agents.get(a.sessionId).session
 const txt='alpha component finished; investigating edge cases'
 const data={message:{content:[{type:'text',text:txt}]}}
 session.append('assistant/message',data)
 f.ctx.hooks.get('session/event')(session,{type:'assistant/message',data})
 for(let i=0;i<100&&packets.length===n;i++)await new Promise(r=>setTimeout(r,10))
 assert.ok(packets.length>n)
 const summary=packets.at(-1).rows.at(-1).tasks[0].progress
 assert.equal(summary.done,'component')
 assert.equal(summary.current,'investigation')
 assert.ok(f.tasks.full.notice(f.root,[]).includes(JSON.stringify(summary)))
 assert.ok(!JSON.stringify(packets).includes(txt))
 assert.equal(packets.length,n+1)
 await f.check(a)
 const raw=JSON.parse(await readFile(join(f.cwd,'.pstack/workspace-tasks/root.json')))
 assert.deepEqual(raw.tasks[0].publicProgress.value,summary)
 assert.notEqual(raw.tasks[0].progress,txt)
})

test('r45 queued file wake and automatic lease expiry push',async t=>{
 const {locks}=await import('../lib/todo-locks.mjs')
 const {f,a,packets}=await setup4514(t)
 const b=await f.started((await teamBatch(f,'beta',[{id:'b',prompt:'beta'}])).tasks[0])
 const request=x=>f.work(x,{action:'acquire-files',revision:1,writeScopes:['x','y']})
 const files=x=>packets.flatMap(p=>p.rows).flatMap(g=>g.tasks).findLast(r=>r.id===x.id)?.files
 await request(a)
 const waiting=request(b)
 for(let i=0;i<100&&!files(b)?.waiting.length;i++)await new Promise(r=>setTimeout(r,10))
 assert.deepEqual(files(b).waiting,['x','y'])
 await f.work(a,{action:'release-files',revision:1})
 await waiting
 assert.deepEqual(files(b).grant,['x','y'])
 await f.work(b,{action:'release-files',revision:1})
 const idle=locks.idle
 t.after(()=>{locks.idle=idle})
 locks.idle=80
 await f.tasks.withWriteLease(f.agents.get(a.sessionId).session,f.cwd,{path:'x'},async()=>{await writeFile(join(f.cwd,'x'),'ok');return {isError:false}})
 assert.deepEqual(files(a).grant,['x'])
 for(let i=0;i<100&&files(a).grant.length;i++)await new Promise(r=>setTimeout(r,10))
 assert.deepEqual(files(a).grant,[])
})
`,[])
