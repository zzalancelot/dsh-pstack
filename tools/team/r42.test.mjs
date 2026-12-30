import {hostCases} from './r-host-tests.mjs'
import {outcome} from './todo-join.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
test('terminal wait predicates',()=>{
 const rows=['failed','completed'].map((status,id)=>({id,status,revision:1,todoChild:'p',report:{verdict:'PASS'}}))
 const run=condition=>outcome(rows,{id:'p'},{from:[0,1],revision:1,condition})
 assert.equal(run('all-completed'),'impossible')
 assert.equal(run('any-completed'),'ready')
 assert.equal(run('all-settled'),'ready')
 rows[1].status='running'
 assert.equal(run('any-settled'),'ready')
 assert.equal(run('any-completed'),'waiting')
})
hostCases('r42',1,`
test('r42 two parents park and children take both slots',async t=>{
 const f=await fullFixture(t,{team:'lite',concurrency:2})
 const start=async id=>f.started((await teamBatch(f,id,[{id,prompt:id}])).tasks[0])
 const parents=[await start('alpha'),await start('beta')]
 const ids=[]
 const request={action:'assist',key:'more',message:'Implement helper',revision:1}
 for(const p of parents){
   const {taskId}=await f.work(p,request)
   assert.ok((await f.work(p,request)).duplicate)
   ids.push(taskId)
 }
 await f.sync()
 for(const id of ids)assert.notEqual((await f.tasks.get(f.root,id)).status,"running")
 for(const [i,p] of parents.entries()){
   assert.ok((await f.work(p,{action:'join',revision:1,to:[ids[i]],condition:'all-completed'})).parked)
   f.stop(p)
 }
 await f.sync()
 for(const id of ids){
   const child=await f.started(f.tasks.get(f.root,id))
   assert.equal(child.status,'running')
   await assert.rejects(f.work(child,request),/owner/)
 }
 assert.equal(f.calls.filter(([k])=>k==='wait').length,0)
})
`)