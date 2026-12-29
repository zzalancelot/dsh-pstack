import test from 'node:test'
import assert from 'node:assert/strict'
import {comparePool} from './r-elastic-replay.mjs'

test('r16 shared writers wait before launch without slowing independent or bound work',async()=>{
 const before=await comparePool('r15')
 const after=await comparePool(process.env.TEAM_R_STAGE||'r16')
 for(const [kind,row] of Object.entries(after)){
   assert.deepEqual(row.fixed,before[kind].fixed)
   assert.ok(row.elastic.retained>=before[kind].elastic.retained)
   assert.ok(row.elastic.peakWriters<=3)
 }
 assert.equal(after.shared.elastic.blockedTicks,0)
 assert.ok(after.shared.elastic.started<before.shared.elastic.started)
})
test('r16 feedback uses recent retained units and losses across trees and leaves a progress slot',async()=>{
 const {windowLimit}=await import('./r-feedback.mjs')
 const tick=90000
 const goal=(status,at=tick)=>({status,productVerdict:'PASS',lifecycle:[{state:'verified',at},...status==='verified'?[]:[{state:status,at}]]})
 const data={goals:[goal('verified')],tasks:[]}
 const peer={goals:[goal('failed')],tasks:[]}
 assert.equal(windowLimit([data],4,tick),4)
 assert.equal(windowLimit([data,peer],4,tick),3)
 assert.equal(windowLimit([data,peer],4,tick+61000),4)
 peer.tasks.push({role:'acceptance',status:'queued'})
 assert.equal(windowLimit([peer],1,tick),1)
 assert.equal(windowLimit([peer],4,tick),2)
})
