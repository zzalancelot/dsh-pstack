import {hostCases} from './r-host-tests.mjs'
hostCases('r25',1,`
test('r25 pins module and entry exports and rejects comments without evaluating code',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 await writeFile(join(f.cwd,'README.md'),'每个业务模块导出同步纯函数 quote(item)，入口 gateway.mjs 导出同步 route(key,item)。')
 const r=await teamBatch(f,'price',[{id:'tax',prompt:'tax',outputFile:'tax.mjs'},{id:'entry',prompt:'connect',outputFile:'gateway.mjs',dependencies:['tax'],integration:true}])
 const first=await f.started(r.tasks[0])
 const spec=(await savedR(f)).goals[0].contract
 assert.equal(spec.module,'quote')
 assert.equal(spec.files['gateway.mjs'],'route')
 await f.plan(first,'tax.mjs')
 const publish=body=>f.tasks.withWriteLease(f.agents.get(first.sessionId).session,f.cwd,{path:'tax.mjs'},()=>writeFile(join(f.cwd,'tax.mjs'),body))
 await publish('// export function quote(){}\\nexport const other=1')
 await f.check(first)
 const res=await f.work(first,{action:'report',verdict:'PASS',evidence:'pass'})
 assert.equal(res.accepted,false)
 assert.match(res.reason,/Missing named export quote/)
 await publish('throw Error("never evaluate");function price(x){return x};export {price as quote}')
 await f.finish(first)
 const next=await f.started(await f.tasks.get(f.root,r.tasks[1].id))
 assert.equal(next.status,'running')
})
`)
