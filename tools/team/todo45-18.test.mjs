import {hostCases} from './r-host-tests.mjs'
hostCases('r45',1,`
test('r45 offline restart catches up restricted worker status after disconnect',async t=>{
 const f=await fullFixture(t,{team:'lite'}), packets=[]
 const off=await f.tasks.full.subscribeProgress('root',p=>packets.push(p))
 const a=await f.started((await teamBatch(f,'alpha',[{id:'a',prompt:'alpha'}])).tasks[0])
 const cursor=packets.at(-1)
 off()
 const session=f.agents.get(a.sessionId).session
 const data={message:{content:[{type:'text',text:'已完成模块；下一步测试；等待审批'}]}}
 session.append('assistant/message',data)
 f.ctx.hooks.get('session/event')(session,{type:'assistant/message',data})
 for(let i=0;i<100&&!(await savedR(f)).tasks[0].publicProgress;i++)await new Promise(r=>setTimeout(r,10))
 assert.ok((await savedR(f)).tasks[0].publicProgress)
 await f.unload()
 const cold=f.make(),received=[]
 await cold.list(f.root)
 t.after(await cold.full.subscribeProgress('root',p=>received.push(p),cursor))
 const p=received[0]
 assert.equal(p.kind,'delta')
 assert.ok(p.seq>cursor.seq)
 assert.equal(p.stream,cursor.stream)
 const signal={done:'component',next:'verification',blocked:'approval'}
 assert.ok(p.rows.some(r=>r.tasks.some(x=>x.id===a.id&&x.progress?.blocked==='approval')))
 const snapshots=[]
 t.after(await cold.full.subscribeProgress('root',p=>snapshots.push(p),{...p,session:'wrong'}))
 assert.equal(snapshots[0].kind,'snapshot')
 assert.deepEqual(snapshots[0].rows[0].tasks[0].progress,signal)
 assert.ok(!JSON.stringify([received,snapshots]).includes('已完成模块'))
})
`,['isolated-node'])
