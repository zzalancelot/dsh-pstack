import test from 'node:test'
import assert from 'node:assert/strict'
import {boardAction,waitingForPost} from '../../lib/workspace-board.mjs'

test('board freezes group membership and rechecks paused waits after restart',()=>{
  const goal={parallel:true,id:'g',revision:1}
  const task=id=>({id,goalId:'g',revision:1,parallelId:id,status:'running',writeScopes:[]})
  const a=task('a'), b=task('b'), c=task('c'), tasks=[a,b,c]
  boardAction(goal,tasks,a,{action:'wait-message',revision:1,to:['b']})
  a.status='parked'
  delete a.park
  boardAction(goal,tasks,b,{action:'post',revision:1,to:['*'],key:'x',kind:'finding',message:'ok'})
  tasks.push(task('later'))
  const restored=JSON.parse(JSON.stringify(goal))
  assert.deepEqual(restored.board[0].to,['a','c'])
  a.paused=true
  assert.equal(waitingForPost(restored,tasks,a),false)
  assert.ok(a.boardWait)
  a.paused=false
  assert.equal(waitingForPost(restored,tasks,a),false)
  assert.equal(a.boardWait,undefined)
  c.revision=2
  restored.revision=2
  assert.deepEqual(boardAction(restored,tasks,c,{action:'inbox',revision:2}).messages,[])
})
