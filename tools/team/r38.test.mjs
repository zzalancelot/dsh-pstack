import {hostCases} from './r-host-tests.mjs'
hostCases('r38',1,`
test('r38 one original request has one owner and no language mandate',async t=>{
 const f=await fullFixture(t,{team:'standard'})
 const text='Design a library, implement modules, integrate, test and document'
 await writeFile(join(f.cwd,'README.md'),'Every module must export quote(x)')
 const r=await teamBatch(f,text,[{id:'x',prompt:'split'},{id:'y',prompt:'more'}])
 const d=await savedR(f)
 assert.equal(r.tasks.length,1)
 assert.equal(d.tasks[0].prompt,text)
 assert.equal(d.goals[0].contract,undefined)
 assert.ok(d.tasks[0].todoOwner)
 assert.equal(d.goals[0].approvals.length,1)
 assert.equal(d.tasks[0].sessionId,undefined)
})
`)