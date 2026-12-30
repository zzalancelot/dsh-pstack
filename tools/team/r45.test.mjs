import test from 'node:test'
import assert from 'node:assert/strict'
import {drive,receipt,pairing} from './r45-controller.mjs'
import {timeline,due,issues,stops,rehearse,pins} from './r45.mjs'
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
 const row={arm:'todo',runId:'unit',series:'unit',simulated:false,
    overlap:{writer:'one',waiter:'two',file:'index.mjs',held:120,queued:120.1,released:120.2,resumed:120.3},
    assist:{owner:'one',child:'two',joined:true},fingerprint:pins.todo,elapsed:600,tokens:11,isolated:true,independent:true,reviewed:true,actualContention:true,
    inputs:timeline.map(({id,at})=>({id,at,sent:at,received:at+1,usage:1,outcome:id,intentVerified:true})),...Object.fromEntries(stops.map(k=>[k,0]))}
 row.inputs.forEach((r,i)=>r.receipt=receipt(row,timeline[i],r))
 assert.deepEqual(issues(row,12),[])
 assert.ok(issues({...row,assist:null},12).includes('assist'))
 assert.ok(issues({...row,overlap:{...row.overlap,queued:122}},12).includes('contention'))
 assert.ok(issues({...row,elapsed:1},12).includes('clock'))
 assert.ok(issues({...row,inputs:row.inputs.map(t=>({...t,receipt:'same'}))},12).includes('duplicate-receipt'))
 for(const prop of ['sent','received','usage','receipt','id','outcome']){
   const changed=structuredClone(row)
   changed.inputs[1][prop]=changed.inputs[0][prop]===1?42:changed.inputs[0][prop]
   assert.ok(issues(changed,12).length)
 }
 const trio=Object.keys(pins).map(arm=>{
   const r={...structuredClone(row),arm,fingerprint:pins[arm],series:'case',cap:12,runId:arm,home:arm,project:arm}
   r.inputs.forEach((item,i)=>item.receipt=receipt(r,timeline[i],item))
   return r
 })
 assert.deepEqual(pairing(trio,12,issues),[])
 trio[1].elapsed=1
 assert.ok(pairing(trio,12,issues).includes('clock'))
 for(const k of stops)for(const v of [1,undefined])assert.ok(issues({...row,[k]:v},12).includes(k))
 for(const change of [{tokens:null},{elapsed:601},{inputs:[]},{arm:'old'},{isolated:false},{reviewed:false},{tokens:13}])assert.ok(issues({...row,...change},12).length)
 assert.ok(issues(row).includes('cost'))
 assert.ok(issues().length)
})
test('controller stops before unfunded dispatch and immediately on faults',async()=>{
 const attempt=async(cap,fault={})=>{
   let now=0,calls=0
   const deliver=async()=>{
     calls++
     return {outcome:'test',usage:1,checked:true,health:Object.fromEntries(stops.map(k=>[k,0])),...fault}
   }
   await assert.rejects(drive({arm:'todo',fingerprint:pins.todo,series:'test',cap,clock:{now:()=>now,until:async n=>{now=n}},deliver,timeline,stops,estimate:()=>1}))
   return calls
 }
 assert.equal(await attempt(2),2)
 assert.equal(await attempt(null),0)
 for(const fault of [{usage:null},{usage:2},{health:{}},{checked:false},{health:{...Object.fromEntries(stops.map(k=>[k,0])),replay:1}}])
   assert.equal(await attempt(100,fault),1)
})
test('trusted local oracle rejects missing wiring and stale withdrawn files',rehearse)
