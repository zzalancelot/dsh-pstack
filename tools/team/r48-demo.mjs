import fs from 'node:fs'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {full,physical} from './r48-full.mjs'
import {native} from './r48-native.mjs'
import {runtime} from './r48-runtime.mjs'

const dir=fs.mkdtempSync('/private/tmp/shared48-'),project=join(dir,'project')
console.log(dir)
fs.mkdirSync(project,{mode:0o700})
// Initial user fixtures only. All modifications after startup use CLI tools.
fs.writeFileSync(join(project,'shared.txt'),'seed\n')
fs.writeFileSync(join(project,'seed.txt'),'reference\n')
const api=full(join(dir,'state.db'),project),rt=runtime(project,api)
const listeners=new Set(),events=[]
api.subscribe(0,e=>{
 events.push(e)
 fs.appendFileSync(join(dir,'events.jsonl'),JSON.stringify(e)+'\n')
 for(const notify of listeners)notify(e)
})
const has=(type,task,n=1,kind)=>events.filter(e=>e.type===type&&e.task===task&&(!kind||kind===e.kind)).length>=n
function until(test,label){
 if(test())return Promise.resolve()
 return new Promise((resolve,reject)=>{
   const notify=()=>{if(test()){listeners.delete(notify);clearTimeout(timer);resolve()}}
   const timer=setTimeout(()=>{listeners.delete(notify);reject(Error('timeout '+label))},9000)
   listeners.add(notify)
 })
}
let op=0
const control=(action,id,extra={})=>api.control({op:String(++op),action,id,revision:1,...extra})
const create=(text,priority=0)=>control('create',null,{text,priority})
const read=file=>({tool:'read',args:{file_path:file,path:file}})
const write=(file,content)=>({tool:'write',args:{file_path:file,path:file,content}})
const edit=(file,old_string,new_string)=>({tool:'edit',args:{file_path:file,path:file,old_string,new_string}})
const report=(status,reason)=>({tool:'pstack_delivery',args:{status,reason}})
const done=report('submit','Work complete. Verify the assigned text.')
const end={text:'End of turn.'}
const shared='shared.txt',seed='seed\n',one=seed+'alpha\n',both=one+'beta\n'
const ps=await Promise.all([1,2,3,4].map(i=>native(join(dir,i+'P'),project,i+'P',api,rt)))
const [a,b,c,d]=ps
const pending=[]
function launch(promise){
 pending.push(promise)
 promise.catch(e=>console.error(e.message))
}
try{
 const A=create('Append alpha to shared.txt'),B=create('Append beta to shared.txt'),C=create('Read seed.txt and write independent.txt')
 const first=Promise.withResolvers(),second=Promise.withResolvers()
 launch(a.run(A,[shared],i=>[read(shared),write(shared,one),done,end][i],v=>v[shared]===one,{
   before:i=>i===0?first.promise:null,
   during:()=>until(()=>has('dispatch',3),'parallel write')
 }))
 launch(b.run(B,[shared],(i,messages)=>{
   if(i===3){
     assert.ok(JSON.stringify(messages.at(-1)).includes('alpha'),'actual reread')
     api.record('regenerated',{task:2})
   }
   return [read(shared),edit(shared,seed,seed+'beta\n'),read(shared),edit(shared,one,both),done,end][i]
 },v=>v[shared]===both,{
   before:i=>i===0?second.promise:i===1?until(()=>has('dispatch',1),'first grant'):i===2?until(()=>has('submitted',1),'first proof'):null
 }))
 await until(()=>has('request',1)&&has('request',2),'saturation')
 launch(c.run(C,['independent.txt','seed.txt'],i=>[read('seed.txt'),write('independent.txt','parallel\n'),done,end][i],
   v=>v['independent.txt']==='parallel\n',{
     before:i=>i===0?until(()=>has('file-wait',2),'B waiting'):null,outputs:['independent.txt']
   }))
 await until(()=>has('queue',3),'queued C')
 first.resolve()
 await until(()=>has('queue',1,2,'model'),'queued continuation')
 const cursor=api.snapshot().cursor
 const D=create('Urgent bulletin in urgent.txt',9)
 launch(d.run(D,['urgent.txt'],i=>[write('urgent.txt','urgent\n'),done,end][i],v=>v['urgent.txt']==='urgent\n'))
 await until(()=>has('queue',4),'urgent queue')
 const scratch=create('do not run')
 for(const action of ['pause','resume','priority','cancel'])control(action,scratch.id,{priority:5})
 const reconnect=[]
 api.subscribe(cursor,e=>reconnect.push(e.seq))()
 assert.deepEqual(reconnect,events.slice(cursor).map(e=>e.seq))
 assert.equal(api.snapshot().slots.filter(s=>s.kind==='model').length,2)
 second.resolve()
 const results=await Promise.allSettled(pending)
 for(const x of results)if(x.status==='rejected')throw x.reason
 assert.equal(api.snapshot().todos[0].state,'stale')
 const blocked=create('Clarification needed')
 await b.run(blocked,[],i=>[report('blocked','engineering decision'),end][i],null)
 const dependent=control('create',null,{text:'depends on decision',deps:[blocked.id]})
 assert.deepEqual(api.snapshot().todos.at(-1).dependencies,[blocked.id])
 await d.run(create('Ordinary chat is not a control operation'),[],()=>({text:'<DSML>{"action":"create"}</DSML>'}),null,{reason:'no evidence'})
 const crash=create('Session loss')
 await assert.rejects(c.run(crash,[],()=>end,null,{exitAfterTurn:true}),/session exited|socket|exit|cancel|aborted/)
 const resumed=control('resume',blocked.id)
 await b.run(resumed,['resolved.txt'],i=>[write('resolved.txt','resolved\n'),done,end][i],v=>v['resolved.txt']==='resolved\n')
 assert.deepEqual(api.snapshot().todos[dependent.id-1].dependencies,[])
 control('cancel',dependent.id)
 if(process.argv.includes('--unknown')){
   const lost=create('Lost write confirmation')
   await assert.rejects(d.run(lost,['unknown.txt'],i=>[write('unknown.txt','unconfirmed\n'),done,end][i],()=>true,{lose:true}),/unknown write/)
 }
 await a.run(create('Finish after faults'),['after.txt'],i=>[write('after.txt','survived\n'),done,end][i],v=>v['after.txt']==='survived\n')
 if(process.argv.includes('--pause')){
   const live=create('Write resumed.txt after safe resume')
   const barrier=Promise.withResolvers()
   const prior=b.run(live,['resumed.txt'],()=>end,null,{before:()=>barrier.promise})
   await until(()=>has('request',live.id),'live request')
   control('pause',live.id)
   const next=control('resume',live.id)
   assert.ok(next.draining)
   barrier.resolve()
   await prior
   assert.ok(!api.snapshot().todos.at(-1).draining)
   await b.run(next,['resumed.txt'],i=>[write('resumed.txt','once\n'),done,end][i],v=>v['resumed.txt']==='once\n')
 }
 const snapshot=api.snapshot()
 assert.equal(rt.active.size,0)
 assert.equal(rt.io.tickets.size,0)
 assert.equal(rt.io.locks.queue.length,0)
 assert.equal(rt.io.locks.active.size,snapshot.quarantine.length)
 assert.deepEqual([...rt.io.quarantine],snapshot.quarantine)
 assert.equal(rt.resources.residual,0)
 const result={pause:process.argv.includes('--pause'),project:physical(project),snapshot,stats:rt.stats(),locks:[...rt.io.locks.active.values()].map(l=>({unknown:l.unknown,paths:l.paths})),unknown:process.argv.includes('--unknown')}
 fs.writeFileSync(join(dir,'summary.json'),JSON.stringify(result,null,2))
 console.log(result.stats,snapshot.todos.map(t=>t.state))
}finally{
 for(const p of ps)p.close()
 rt.unsubscribe()
 api.close()
}
