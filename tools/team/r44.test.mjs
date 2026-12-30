import {hostCases} from './r-host-tests.mjs'
import {Locks} from './todo-locks.mjs'
import {projectTodos} from './todo-board.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
test('100 agents, 10000 group handoffs, 1000 sequenced notifications',async()=>{
 const locks=new Locks(),busy=new Set()
 const data={goals:[{id:'g',todo:true,revision:1}],tasks:[{goalId:'g',revision:1,id:'t'}]}
 let count=0
 await Promise.all(Array.from({length:100},async(_,i)=>{
   const agent='a'+i
   for(let k=0;k<100;k++){
     const lease=await locks.acquire('.',[(i+k)%11+'.tmp',(i*7+k)%11+'.tmp'],{agent,task:agent,revision:1,coordinator:'root',generation:1,priority:i%5})
     for(const key of lease.paths){assert.ok(!busy.has(key));busy.add(key)}
     await Promise.resolve()
     if(++count%10===0){
       data.tasks[0].priority=count%11-5
       projectTodos(data);projectTodos(data)
     }
     for(const key of lease.paths)assert.ok(busy.delete(key))
     lease.finish()
   }
 }))
 assert.equal(count,10000)
 assert.equal(data.todoBoard.sequence,1000)
 assert.equal(locks.queue.length+locks.active.size+busy.size,0)
})
hostCases('r44',2,`
test('r44 bounded model handoff with two pending children',async()=>{
 const {createBudget}=await import('../lib/team-budget.mjs')
 const shutdown=new AbortController()
 const b=createBudget({teamGovernance:true,teamModels:2},shutdown.signal,()=>{})
 const take=id=>b.acquire('models',id)
 await Promise.all(['a','b'].map(take))
 const granted=[]
 const children=['x','y'].map(id=>take(id).then(()=>granted.push(id)))
 await Promise.resolve()
 assert.deepEqual(granted,[])
 b.end('a')
 await children[0]
 assert.deepEqual(granted,['x'])
 b.end('b')
 await children[1]
 assert.deepEqual(granted,['x','y'])
 b.end('x');b.end('y')
 shutdown.abort()
})
test('r44 no automatic scope for read-only or explicit restricted grants',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 for(const readOnly of [true,false]){
   const a=await f.started((await teamBatch(f,'assignment'+readOnly,[{id:'task',prompt:'x',readOnly}])).tasks[0])
   if(!readOnly)await f.plan(a,'allowed.txt')
   let calls=0
   await assert.rejects(f.tasks.withWriteLease(f.agents.get(a.sessionId).session,f.cwd,{path:'denied.txt'},()=>{calls++}))
   assert.equal(calls,0)
 }
})
`)
if(process.env.TODO_NATIVE==='1')hostCases('r44',1,`
test('r44 installed DSH native Todo automatic scope and external edit',async t=>{
 const root=required(process.env.DSH_HOST_MODULE_ROOT)
 const {fileOperation}=await import(pathToFileURL(join(root,'dsh-util-file-operations/lib/index.js')).href)
 const fs=await import('node:fs/promises'),path=await import('node:path')
 const f=await fullFixture(t,{team:'lite'})
 const a=await f.started((await teamBatch(f,'publish',[{id:'x',prompt:'x'}])).tasks[0])
 const target=join(f.cwd,'app.txt'),session=f.agents.get(a.sessionId).session
 let calls=0
 const publish=(content,version)=>f.tasks.withWriteLease(session,f.cwd,{file_path:target},()=>{
   calls++
   return fileOperation({op:'write',path:target,content,display:'app.txt',basisMaxBytes:1024,
    options:{createMode:0o600,expected:version?{kind:'replaceIfVersion',version}:{kind:'createIfAbsent'}}},{cwd:f.cwd,fs,path,platform:process.platform})
 })
 const one=await publish('one')
 const two=await publish('two',one.version)
 await writeFile(target,'Human')
 await assert.rejects(publish('overwritten',two.version),/changed/i)
 assert.equal(calls,2)
 assert.equal(await readFile(target,'utf8'),'Human')
 assert.equal((await savedR(f)).tasks[0].snapshots.length,2)
})
`)
