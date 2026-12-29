import test from 'node:test'
import assert from 'node:assert/strict'
import {comparePool,deliveryRate} from './r-elastic-replay.mjs'

test('R11 measures accepted output, not starts, retries or retracted versions',()=>{
 const rows=[{id:'a',revision:1,status:'verified',passes:true},{id:'a',revision:2,status:'failed'},
  {id:'a',revision:1,status:'verified',passes:true},{id:'b',revision:1,status:'verified',passes:false},
  {id:'c',revision:1,status:'verified',passes:true},{id:'c',revision:1,status:'verified',passes:true}]
 assert.equal(deliveryRate(rows,20).retained,1)
 assert.throws(()=>deliveryRate(rows,0))
})

test('R11 elasticity helps movable work but cannot buy a shared lock or bypass a bound owner',async()=>{
 const results=await comparePool()
 for(const [kind,{fixed,elastic}] of Object.entries(results)){
   assert.ok(elastic.peak<=4)
   assert.ok(elastic.peakChecks<=2)
   assert.ok(elastic.peakWriters<=3)
   if(kind==='independent'){
     assert.ok(elastic.retained>fixed.retained)
     assert.ok(elastic.queueTicks<fixed.queueTicks)
   }else{
     assert.equal(elastic.retained,fixed.retained)
     assert.equal(elastic.peak,1)
   }
 }
 assert.deepEqual(await comparePool(),results)
})
