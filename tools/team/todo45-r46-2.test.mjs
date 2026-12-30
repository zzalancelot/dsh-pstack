import {hostCases} from './r-host-tests.mjs'
hostCases('r45',2,`
for(const explicit of [false,true])test('r45 scoped output with approved tests '+explicit,async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await f.started((await teamBatch(f,'alpha',[{id:'a',prompt:'alpha',outputFile:'unit.mjs',testFiles:['unit.test.mjs']}])).tasks[0])
 const agent=f.agents.get(a.sessionId)
 let writes=0
 const write=path=>f.tasks.withWriteLease(agent.session,f.cwd,{path},async()=>{writes++;await writeFile(join(f.cwd,path),'A');return {isError:false}})
 if(explicit)await f.work(a,{action:'acquire-files',revision:1,writeScopes:['unit.test.mjs','unit.mjs']})
 await write('unit.mjs')
 await write('unit.test.mjs')
 await assert.rejects(write('other.js'),/scope-request/)
 await assert.rejects(write('../outside'))
 await assert.rejects(f.plan(a,'extra.js'))
 assert.equal(writes,2)
 assert.deepEqual((await savedR(f)).tasks[0].snapshots.map(s=>s.file).sort(),['unit.mjs','unit.test.mjs'])
})
`)
