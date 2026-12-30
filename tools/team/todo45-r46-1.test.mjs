import test from 'node:test'
import assert from 'node:assert/strict'
import {boundary} from './r458-boundary.mjs'
import {diagnostic} from './r46-notice.mjs'
test('trusted receipts only project a finite diagnostic before accounting',()=>{
 const state={identity:[0,0,0,0,['/private/tmp/synthetic/project']]}
 let reservations=0,sends=0
 const send=content=>{
   const safe=boundary({messages:[{role:'tool',content}]},state)
   reservations++
   sends++
   return safe.messages[0].content
 }
 for(const [output,kind] of [['TypeError at file:///private/tmp/check.mjs:3:7','TypeError'],["AssertionError\n operator: 'strictEqual'\n at /Users/example/test.test.js:9:2",'AssertionError']]){
   const v={suite:'node',id:'a',output,terminal:true,passed:false,exitCode:1}
   const text=send(JSON.stringify(diagnostic(v)))
   assert.equal(v.output,output)
   assert.ok(text.includes(kind)&&text.includes('line')&&!text.includes('/'))
 }
 for(const raw of ['file://./bad','/Users/example/private','LOCAL_ONLY_KEY','Bearer abcdef']){
   assert.throws(()=>send(raw),/blocked payload/)
   assert.ok(!JSON.stringify(state.denial).includes(raw))
 }
 assert.deepEqual([reservations,sends],[2,2])
})
