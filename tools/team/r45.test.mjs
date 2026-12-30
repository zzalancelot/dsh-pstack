import test from 'node:test'
import assert from 'node:assert/strict'
import {timeline,due,issues,stops,rehearse} from './r45.mjs'
test('ten minute virtual clock emits each input exactly once',()=>{
 let cursor=0
 const seen=[]
 for(let now=0;now<600;now++){
   for(const event of due(now,cursor)){
     assert.equal(event.at,now)
     seen.push(event.id)
     cursor=event.cursor
   }
 }
 assert.deepEqual(seen,timeline.map(x=>x.id))
 assert.throws(()=>[...due(600)])
})
test('synthetic stop gates do not issue an approval',()=>{
 const row={arm:'todo',fingerprint:'93af63301407c81257c7df38f101c298e516c2e48e8cf8d89b3f4d13c82aae4a',elapsed:600,tokens:12,isolated:true,independent:true,reviewed:true,actualContention:true,
    inputs:timeline.map(({id,at})=>({id,at,intentVerified:true,receipt:id})),...Object.fromEntries(stops.map(k=>[k,0]))}
 assert.deepEqual(issues(row,12),[])
 for(const k of stops)for(const v of [1,undefined])assert.ok(issues({...row,[k]:v},12).includes(k))
 for(const change of [{tokens:null},{elapsed:601},{inputs:[]},{arm:'old'},{isolated:false},{reviewed:false},{tokens:13}])assert.ok(issues({...row,...change},12).length)
 assert.ok(issues(row).includes('cost'))
 assert.ok(issues().length)
})
test('trusted local oracle rejects missing wiring and stale withdrawn files',rehearse)
