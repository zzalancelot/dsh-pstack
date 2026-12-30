import {hostCases} from './r-host-tests.mjs'
hostCases('r45',1,`
test('r45 deferred requirement does not start any worker and resumes once',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const input=(rpcId,text)=>{
   const message={source:{kind:'user',rpcId},content:[{type:'text',text}]}
   f.root.session.append('user/message',message)
   f.ctx.hooks.get('agent/inbox/claimed')({agent:f.root,message})
 }
 const submit=id=>teamBatch(f,id,[{id:'owner',prompt:'job'}])
 const hold='Hold the new extension combine(xs) for arrays until I resume it. Keep length.'
 await writeFile(join(f.cwd,'existing'),'human')
 input('h',hold)
 const step=f.ctx.hooks.get('agent/pre-step')
 assert.deepEqual((await step({agent:f.root,step:1,messages:[f.root.session.events.at(-1).data]},()=>assert.fail('unnecessary model'))).messages,[])
 await Promise.all([submit('a'),submit('b')])
 assert.equal((await savedR(f)).tasks.length,0)
 assert.equal(f.calls.filter(x=>x[0]==='prompt').length,0)
 input('r','Resume combine(xs) now.')
 await Promise.all([submit('c'),submit('d')])
 const data=await savedR(f)
 assert.equal(data.tasks.length,1)
 assert.match(data.tasks[0].prompt,/Keep length/)
 assert.equal(data.todoHolds[0].status,'resumed')
 input('x','Hold other() until I resume.')
 await submit('x')
 input('cancel','Cancel other()')
 await submit('cancel')
 input('late','Resume other()')
 await submit('late')
 assert.equal((await savedR(f)).tasks.length,1)
 assert.equal(await readFile(join(f.cwd,'existing'),'utf8'),'human')
})
`)