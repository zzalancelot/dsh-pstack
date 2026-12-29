import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,rmSync} from 'node:fs'
import {edition} from './r-edition.mjs'
import {hostCases} from './r-host-tests.mjs'

hostCases('r17',2,`
test('r17 stale integration on restart cannot dispatch or erase evidence',async t=>{
 const f=await fullFixture(t,{team:'standard'})
 await teamBatch(f,'compose',[{id:'entry',prompt:'combine',integration:true,outputFile:'main'}])
 await f.unload()
 const data=await savedR(f)
 data.goals[0].integrations[0].revision++
 const path=join(f.cwd,'.pstack/workspace-tasks/root.json')
 const corrupt=JSON.stringify(data)
 await writeFile(path,corrupt)
 const count=f.calls.length
 const restored=f.make()
 await assert.rejects(restored.list(f.root),/Unsafe delivery checkpoint/)
 assert.equal(await readFile(path,'utf8'),corrupt)
 assert.ok(!f.calls.slice(count).some(([name])=>name==='prompt'))
})
test('r17 restart fences delayed writes even when an older checkpoint claims withdrawal',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'unit',[{id:'entry',prompt:'create',outputFile:'entry'}])
 const job=await f.started(r.tasks[0])
 await f.plan(job,'entry')
 await assert.rejects(f.tasks.withWriteLease(f.agents.get(job.sessionId).session,f.cwd,{path:'entry'},async()=>{throw Error('timeout')}))
 await f.control(r.goalId,{action:'withdraw',revision:1})
 await f.unload()
 const data=await savedR(f)
 Object.assign(data.goals[0].withdrawal,{state:'withdrawn',reserved:[],unresolved:[]})
 const path=join(f.cwd,'.pstack/workspace-tasks/root.json')
 await writeFile(path,JSON.stringify(data))
 await writeFile(join(f.cwd,'entry'),'user')
 const restored=f.make()
 for(let i=0;i<4;i++)await restored.list(f.root)
 const snapshot=await savedR(f)
 assert.equal(snapshot.goals[0].withdrawal.state,'pending')
 assert.deepEqual(snapshot.goals[0].withdrawal.reserved,['entry'])
 assert.equal(await readFile(join(f.cwd,'entry'),'utf8'),'user')
 assert.equal(snapshot.tasks.length,1)
})
`)

test('r17 long intake replay and checkpoint corruption',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'r17-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const cwd=join(dir,'export')
 edition('.',cwd,[process.env.TEAM_R_STAGE||'r17'])
 const {observe}=await import(join(cwd,'lib/r-ledger.mjs'))
 const {restore}=await import(join(cwd,'lib/r-restart.mjs'))
 let data={team:{id:'team',enabled:true},tasks:[],goals:[]}
 for(let batch=0;batch<10;batch++){
   for(let i=0;i<2000;i++)observe(data,'rpc-'+(batch*2000+i))
   data=JSON.parse(JSON.stringify(data))
   restore(data)
   assert.equal(observe(data,'rpc-1'),false)
 }
 assert.equal(data.delivery.inputs.length,20000)
 data.tasks=[{id:'a',retriedBy:'b'},{id:'b',retriedBy:'a'}]
 assert.throws(()=>restore(data),/Unsafe delivery checkpoint/)
 data.tasks=[]
 data.delivery.inputs.push(data.delivery.inputs[0])
 assert.throws(()=>restore(data),/Unsafe delivery checkpoint/)
})
