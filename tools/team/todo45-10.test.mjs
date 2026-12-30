import {hostCases} from './r-host-tests.mjs'
hostCases('r45',1,`
test('r45 progress push without status queries and gap recovery',async t=>{
 const f=await fullFixture(t,{team:'standard'})
 const seen=[]
 const off=await f.tasks.full.subscribeProgress('root',e=>seen.push(e))
 assert.equal(seen[0].kind,'snapshot')
 const r=await teamBatch(f,'one',[{id:'job',prompt:'one'}])
 const cursor=seen.at(-1)
 assert.ok(cursor.stream)
 assert.equal(cursor.rows[0].id,r.goalId)
 off()
 await teamBatch(f,'two',[{id:'job',prompt:'two'}])
 assert.equal(seen.at(-1),cursor)
 const replay=[]
 const end=await f.tasks.full.subscribeProgress('root',e=>replay.push(e),cursor)
 assert.equal(replay[0].kind,'delta')
 assert.ok(replay[0].rows.every(x=>x.seq>cursor.seq))
 assert.ok(replay[0].rows.some(x=>x.id!==r.goalId))
 end()
})
`)