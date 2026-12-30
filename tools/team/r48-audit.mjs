// Strictly read-only. Does not run project code or consult any model.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {physical} from './r48-full.mjs'
import {checksum,version} from './r48-files.mjs'
import {limits} from './r48-slots.mjs'
function audit(dir){
 const read=name=>fs.readFileSync(join(dir,name),'utf8')
 const lines=name=>read(name).trim().split('\n').map(x=>JSON.parse(x))
 const {snapshot,stats,project,locks,unknown,pause}=JSON.parse(read('summary.json'))
 const db=new DatabaseSync(join(dir,'state.db'),{readOnly:true})
 const state=JSON.parse(db.prepare('select body from state where id=1').get().body)
 db.close()
 const events=lines('events.jsonl')
 assert.deepEqual(events,state.events)
 assert.deepEqual(project,physical(join(dir,'project')))
 assert.deepEqual(project,state.project)
 assert.equal(events.length,snapshot.cursor)
 assert.deepEqual(events.map(e=>e.seq),events.map((_,i)=>i+1))
 const all=(type,task,kind)=>events.filter(e=>e.type===type&&(!task||e.task===task)&&(!kind||e.kind===kind))
 const one=(...args)=>{const rows=all(...args);assert.equal(rows.length,1,args.join('/'));return rows[0]}
 const order=(...es)=>es.slice(1).forEach((e,i)=>assert.ok(e.seq>es[i].seq,es.map(x=>x.seq).join(',')))
 assert.deepEqual(snapshot.todos.map(({progress,dependencies,...x})=>x),state.todos)
 assert.deepEqual(state.todos.map(t=>t.state),['stale','submitted','submitted','submitted','cancelled','submitted','cancelled','blocked','blocked',...unknown?['blocked']:[],'submitted',...pause?['submitted']:[]])
 assert.deepEqual(snapshot.quarantine,unknown?['unknown.txt']:[])
 assert.equal(locks.length,Number(unknown))
 if(unknown)assert.ok(locks[0].unknown&&locks[0].paths[0].endsWith('/unknown.txt'))
 for(const key of ['queue','locks','waits'])assert.deepEqual(snapshot[key],[])
 assert.ok(!stats.stopped&&!stats.reserved&&!stats.residual&&!stats.active)
 const hosts=all('host'),requests=all('request'),meters=all('settle')
 assert.equal(hosts.length,4)
 for(const keys of [hosts.map(h=>h.pid),hosts.map(h=>h.home.ino),Object.values(state.sessions)])assert.equal(new Set(keys).size,4)
 const byP={}
 for(const {p,home,project:cwd} of hosts){
   assert.match(p,/^[1-4]P$/)
   assert.deepEqual(home,physical(join(dir,p,'home')))
   assert.deepEqual(cwd,project)
   const channel=all('sandbox').find(e=>e.p===p)
   assert.equal(channel.listener,'127.0.0.1')
   assert.ok(channel.policy.includes('(deny network*)'))
   assert.deepEqual(channel.policy.match(/\(allow network[^)]+/g),['(allow network-outbound (remote ip "localhost:'+channel.port+'"'])
   const patch=read(p+'/home/profiles/short/cordis.patch.yml')
   assert.ok(patch.includes("baseURL: 'http://127.0.0.1:"+channel.port+"/"))
   const log=lines(p+'/host.log'),session=log.find(e=>e.type==='session')
   assert.equal(session.sessionId,state.sessions[p])
   assert.equal(session.cwd,project.root)
   const host=lines(p+'/home/events')
   const tokens=host.filter(e=>e.kind==='assistant').reduce((v,e)=>v+e.tokens,0)
   const calls=requests.filter(e=>e.p===p)
   assert.equal(tokens,calls.length*9)
   assert.equal(tokens,meters.filter(e=>e.p===p).reduce((v,e)=>v+e.tokens,0))
   assert.ok(calls.every(e=>e.agent===session.sessionId))
   byP[p]={session:session.sessionId,tokens,requests:calls.map(x=>x.seq),checks:all('start',null,'check').filter(x=>x.agent===p).map(x=>x.seq),writes:all('dispatch').filter(x=>x.agent===session.sessionId).map(x=>x.seq)}
   if(p==='2P'){
     const results=log.filter(e=>e.type==='tool_result')
     assert.ok(results[1].status==='error'&&results[1].result.includes('regenerate'))
     assert.ok(results[2].result.includes('alpha')&&results[3].status==='completed')
   }
 }
 assert.ok(requests.every(e=>Object.hasOwn(byP,e.p)))
 assert.equal(requests.length,stats.used)
 assert.equal(requests.length,meters.length)
 const active=new Map(),pending=new Map(),held=new Map(),peak={model:0,check:0,write:0}
 for(const e of events){
   if(e.type==='start'){
     assert.ok(!active.has(e.id));active.set(e.id,e)
     const n=[...active.values()].filter(x=>x.kind===e.kind).length
     assert.equal(n,e.active);assert.ok(n<=limits[e.kind])
     peak[e.kind]=Math.max(peak[e.kind],n)
   }else if(e.type==='end'){
     assert.equal(active.get(e.id).task,e.task)
     assert.ok(![...pending.values()].some(x=>x===e.id))
     active.delete(e.id)
   }else if(e.type==='request'){
     const slot=[...active.values()].find(s=>s.kind==='model'&&s.task===e.task)
     assert.ok(slot&&!pending.has(e.id));pending.set(e.id,slot.id)
   }else if(e.type==='settle'){
     assert.equal(active.get(pending.get(e.id)).task,e.task)
     pending.delete(e.id)
   }else if(e.type==='dispatch'){
     assert.ok([...active.values()].some(s=>s.kind==='write'&&s.task===e.task))
     for(const file of e.files){assert.ok(!held.has(file));held.set(file,e.op)}
   }else if(['confirmed','unknown'].includes(e.type)){
     for(const file of e.files){assert.equal(held.get(file),e.op);if(e.type==='confirmed')held.delete(file)}
   }
 }
 assert.deepEqual([...held.keys()],snapshot.quarantine)
 assert.equal(active.size+pending.size,0)
 assert.deepEqual(peak,limits)
 assert.deepEqual(peak,stats.peak)
 const urgent=one('create',4),started=all('start',4,'model')[0],boundary=events.find(e=>e.type==='end'&&e.kind==='model'&&e.seq>urgent.seq)
 order(all('queue',1,'model')[1],urgent,one('pause',5),one('resume',5),one('priority',5),one('cancel',5),boundary,one('preempt',1),started,all('start',1,'model')[1],one('submitted',1))
 assert.equal(events.find(e=>e.seq>urgent.seq&&e.type==='start'&&e.kind==='model').task,4)
 const wait=one('file-wait',2),wake=one('file-wake',2)
 order(all('read',2)[0],wait,all('request',3)[1],one('dispatch',3),one('confirmed',1),wake,one('reread',2),all('read',2)[1],one('regenerated',2),one('dispatch',2),one('confirmed',2))
 assert.ok(!all('request',2).some(e=>e.seq>wait.seq&&e.seq<wake.seq))
 assert.deepEqual(one('dispatch',1).before,[checksum('seed\n')])
 assert.deepEqual(one('confirmed',1).after,[checksum('seed\nalpha\n')])
 assert.deepEqual(one('dispatch',2).before,one('confirmed',1).after)
 assert.equal(one('session-exit',9).signal,'SIGKILL')
 const last=state.todos.length-Number(!!pause)
 if(pause){
   const id=last+1,claims=all('claim',id),requests=all('request',id)
   assert.equal(claims.length,2)
   assert.equal(claims[0].session,claims[1].session)
   assert.notEqual(claims[0].generation,claims[1].generation)
   const first=requests[0]
   const settled=all('settle',id).find(e=>e.id===first.id)
   assert.equal(first.generation,claims[0].generation)
   assert.equal(settled.generation,first.generation)
   order(claims[0],first,one('pause',id),one('resume',id),settled,one('discarded',id),one('drained',id),claims[1],requests[1],one('dispatch',id),one('confirmed',id),one('submitted',id))
   assert.equal(one('dispatch',id).generation,claims[1].generation)
   assert.ok(!state.todos.some(t=>t.draining))
 }
 order(one('blocked',6),one('blocked',8),one('blocked',9),one('resume',6),one('submitted',6),all('request',last)[0],one('submitted',last))
 if(unknown)order(one('unknown',10),one('blocked',10),all('request',last)[0])
 assert.equal(all('unknown').length,Number(unknown))
 for(const e of all('submitted')){
   const report=all('report',e.task).find(r=>r.status==='submit')
   order(report,one('start',e.task,'check'),one('end',e.task,'check'),e)
   assert.equal(e.p,report.p)
   if(e.task!==1)for(const x of e.evidence.inputs)assert.equal(version(project.root,x.file),x.digest)
 }
 const expected={'shared.txt':'seed\nalpha\nbeta\n','urgent.txt':'urgent\n','seed.txt':'reference\n','independent.txt':'parallel\n','resolved.txt':'resolved\n','after.txt':'survived\n'}
 if(pause)expected['resumed.txt']='once\n'
 if(unknown)expected['unknown.txt']='unconfirmed\n'
 assert.deepEqual(fs.readdirSync(project.root).sort(),Object.keys(expected).sort())
 const hashes={}
 for(const [name,value] of Object.entries(expected)){
   assert.equal(read('project/'+name),value)
   hashes[name]=version(project.root,name)
 }
 return {dir,project,pause,events:events.length,byP,peak,elapsed:events.at(-1).at-events[0].at,
   urgentMs:started.at-urgent.at,fromSafePointMs:started.at-boundary.at,fileWaitMs:wake.at-wait.at,
   calls:requests.length,tokens:requests.length*9,fullCalls:requests.filter(e=>e.p==='Full').length,
   realEgressAllowed:false,quarantine:snapshot.quarantine,hashes}
}
for(const path of process.argv.slice(2))console.log(JSON.stringify(audit(path)))
