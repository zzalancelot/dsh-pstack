import {hostCases} from './r-host-tests.mjs'
hostCases('r45',1,`
test('r45 isolated node schema plus direct execution guard',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const r=await teamBatch(f,'checks',[{id:'one',prompt:'check'}])
 const worker=await f.started(r.tasks[0])
 const def=f.definitions.get('pstack_check').definition
 assert.deepEqual(Object.keys(def.parameters.properties),['suite'])
 assert.deepEqual(def.parameters.properties.suite.enum,['node'])
 const ctx={agent:f.agents.get(worker.sessionId),callId:'bad'}
 for(const args of [{suite:'custom',script:'file://fixture'},{suite:'runtime'},{suite:'node',script:'false'}])
   assert.equal((await def.execute(args,ctx)).kind,'unavailable')
 assert.equal((await f.check(worker)).passed,true)
})
`,['isolated-node'])