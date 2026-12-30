import {hostCases} from './r-host-tests.mjs'
import {projectTodos,boardView} from './todo-board.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
test('100 todos survive serialization without duplicate notifications',()=>{
 const goals=Array.from({length:100},(_,id)=>({id,revision:1,todo:true}))
 const data={goals,tasks:goals.map(g=>({...g,goalId:g.id,todoOwner:true,status:'queued'}))}
 projectTodos(data)
 const cold=JSON.parse(JSON.stringify(data))
 assert.equal(projectTodos(cold).sequence,100)
 cold.tasks[98].priority=10
 assert.equal(projectTodos(cold).sequence,101)
 assert.equal(boardView(cold).events.at(-1).id,98)
})
hostCases('r41',1,`
test('r41 durable owner and resources',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await f.started((await teamBatch(f,'request',[{id:'a',prompt:'x'}])).tasks[0])
 await f.plan(a,'x.js')
 const b=(await savedR(f)).todoBoard
 assert.equal(b.todos[0].owner,a.id)
 assert.equal(b.workers[0].task,a.id)
 assert.deepEqual(b.resources[0].grant,['x.js'])
})
`)