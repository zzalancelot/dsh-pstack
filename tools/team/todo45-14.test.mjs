import test from 'node:test'
import assert from 'node:assert/strict'
import {replay} from './todo-replay.mjs'
import {publish,subscribe} from './todo-feed.mjs'
import {hostCases} from './r-host-tests.mjs'

test('sanitized history pushes six failures before progress question, no stale replacements',()=>{
 const history=[1,2,3,4,5,6].flatMap((id,i)=>['parked','failed'].map(status=>({
  task:'t'+id,goal:'g'+[1,2,1,3,4,5][i],revision:id===3?2:1,role:'worker',generation:2,status,state:status
 })))
 history.push({...history[0]},{...history.at(-1),status:'running',generation:1})
 assert.equal(replay(history).failed,6)
 const tree={session:{id:'s'},data:{todoBoard:{sequence:8,stream:'new',todos:[],events:[]}}}
 const received=[]
 const stop=subscribe(tree,x=>received.push(x),{session:'s',stream:'old',seq:8})
 for(const sequence of [7,8,9,9])publish(tree,{sequence,stream:'new',todos:[],events:[{seq:sequence}]})
 publish({...tree},{sequence:10,stream:'new'})
 stop()
 assert.deepEqual(received.map(x=>[x.kind,x.seq]),[['snapshot',8],['delta',9]])
})
hostCases('r45',2,`
test('r45 cold service reconciles acknowledged revision after response loss',async t=>{
 const f=await fullFixture(t,{team:'standard'})
 const input=(rpcId,text)=>{
  const message={source:{kind:'user',rpcId},content:[{type:'text',text}]}
  f.root.session.append('user/message',message)
  f.ctx.hooks.get('agent/inbox/claimed')({agent:f.root,message})
 }
 input('r1','build')
 const r=await teamBatch(f,'build',[{id:'one',prompt:'build'}])
 input('r2','revise behavior')
 const args={action:'revise',goalId:r.goalId,revision:1,taskIds:[r.tasks[0].id],prompt:'revise behavior'}
 await f.control(r.goalId,args)
 const before=await savedR(f)
 await f.unload()
 const cold=f.make()
 const result=await cold.full.control('root',args)
 assert.equal(result.replayed,true)
 assert.equal(result.revision,2)
 const after=await savedR(f)
 assert.equal(after.goals.length,1)
 assert.equal(after.tasks.length,before.tasks.length)
 assert.equal(after.todoBoard.stream,before.todoBoard.stream)
})
test('r45 read-only status and hold then resume to owner with helper and independent verification',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const send=(rpcId,text)=>{
   f.root.session.append('user/message',{source:{kind:'user',rpcId},content:[{type:'text',text}]})
   return teamBatch(f,text,[{id:'a',prompt:text}])
 }
 await send('query','Report progress and blockers only.')
 await send('hold','Hold the new extension combine(xs) until I resume it.')
 assert.equal((await savedR(f)).tasks.length,0)
 const r=await send('resume','Resume combine(xs) now.')
 const a=await f.started(r.tasks[0])
 const {taskId}=await f.work(a,{action:'assist',key:'part',message:'implement part',revision:1})
 await f.plan(a,'main.mjs')
 await f.work(a,{action:'join',revision:1,to:[taskId],condition:'all-completed'})
 f.stop(a);await f.sync()
 const write=async(t,path,text)=>{
   await f.tasks.withWriteLease(f.agents.get(t.sessionId).session,f.cwd,{path},()=>writeFile(join(f.cwd,path),text))
   await f.finish(t)
 }
 await write(await f.started(f.tasks.get(f.root,taskId)),'part.mjs','export const combine=xs=>xs.join("")')
 await f.sync()
 const owner=await f.started(f.tasks.get(f.root,a.id))
 await write(owner,'main.mjs','export {combine} from "./part.mjs"')
 const {pathToFileURL}=await import('node:url')
 const actual=await import(pathToFileURL(join(f.cwd,'main.mjs')).href)
 assert.equal(actual.combine(['a','b']),'ab')
 const review=(await savedR(f)).tasks.at(-1)
 assert.equal(review.role,'acceptance')
 const v=await f.started(f.tasks.get(f.root,review.id))
 assert.notEqual(v.sessionId,owner.sessionId)
 const check=await f.check(v)
 await f.work(v,{action:'report',verdict:'PASS',evidence:'checked',coverage:Object.fromEntries(review.criteria.map((_,i)=>['C'+(i+1),[check.id]]))})
 finishChild(f,v);f.stop(v);await f.sync()
 assert.equal((await savedR(f)).goals[0].status,'verified')
})
`)