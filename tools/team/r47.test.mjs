import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sessions} from './r47-sessions.mjs'
function fixture(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'pool47-')))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const registry=sessions()
 const ps=['1P','2P','3P','4P','5P'].map(id=>{
   mkdirSync(join(dir,id))
   return registry.bind(id,join(dir,id),{kind:'input',session:id+'-root',primary:true})
 })
 return {dir,registry,ps,h:registry.human}
}
test('only distinct primary sessions can represent a P',t=>{
 const {dir,registry:r,ps:[a]}=fixture(t)
 const event={kind:'input',session:'child',primary:true,parent:'1P-root'}
 assert.throws(()=>r.bind('6P',dir,event),/primary/)
 delete event.parent
 assert.throws(()=>r.bind('6P',dir,event),/in use/)
 assert.throws(()=>r.who({...a}),/unbound/)
 r.detach(a)
 assert.throws(()=>r.who(a),/unbound/)
 assert.equal(r.who(r.bind('1P',join(dir,'1P'),event)).id,'1P')
})

import {pool} from './r47-pool.mjs'
const op=(action,id,extra={})=>({action,id,revision:1,operation:action+id,...extra})
function start(t){
 const f=fixture(t),file=join(f.dir,'state.db')
 const open=()=>pool(file,f.registry,proof)
 const api=open()
 t.after(api.close)
 const {ps:[a],h}=f
 api.run(h,op('offer',null,{title:'package',priority:1}))
 api.run(a,op('claim',1))
 return {...f,api,open}
}
test('single winner, replay, cascade, fencing and restart',async t=>{
 const {api,open,h,ps:[a,b,c]}=start(t)
 const offer=op('offer',1,{title:'page'})
 const send=api.run
 assert.deepEqual(send(a,offer),send(a,offer))
 assert.throws(()=>send(a,{...offer,title:'another'}),/collision/)
 assert.throws(()=>send(a,op('claim',2)),/cycle/)
 const votes=await Promise.allSettled([b,c].map(p=>Promise.resolve().then(()=>send(p,op('claim',2)))))
 assert.deepEqual(votes.map(v=>v.status),['fulfilled','rejected'])
 assert.throws(()=>send(c,op('pause',2)),/requester/)
 send(h,op('pause',1))
 assert.throws(()=>send(b,op('offer',2,{title:'leaf'})),/inactive/)
 const next=open()
 t.after(next.close)
 assert.throws(()=>send(h,op('resume',1)),/fenced/)
 next.run(h,op('resume',1))
 next.run(b,op('offer',2,{title:'leaf'}))
 assert.throws(()=>next.run(a,op('claim',3)),/cycle/)
 next.run(a,op('revise',2,{title:'new'}))
 assert.equal(next.read().todos[2].state,'cancelled')
 assert.throws(()=>next.run(b,op('offer',2,{title:'late',operation:'late'})),/revision/)
 assert.equal(next.run(a,op('cancel',2,{revision:2})).state,'cancelled')
})

import {writeFileSync,readFileSync} from 'node:fs'
const proof=(p,t,stage,submission,kids)=>{
 const body=submission?.proof.body??readFileSync(join(p.path,'result.txt'),'utf8')
 return {body,passed:!!body&&kids.every(k=>body.includes(k.proof.body)),stage}
}
test('nested requester only, rework, immutable history, integration and stale',t=>{
 const {api,ps:[a,b,c],h,registry}=start(t)
 const send=api.run
 const put=(p,value)=>writeFileSync(join(registry.who(p).path,'result.txt'),value)
 send(a,op('offer',1,{title:'page'}));send(b,op('claim',2))
 send(b,op('offer',2,{title:'section'}));send(c,op('claim',3))
 put(c,'draft')
 const submit=(p,id,tag='')=>{
   send(p,op('verify',id,{operation:'v'+id+tag}))
   return send(p,op('submit',id,{operation:'s'+id+tag})).current
 }
 const decide=(p,id,submissionId,decision,reason='')=>{
   send(p,op('review',id,{submissionId,operation:'r'+submissionId}))
   return send(p,op(decision,id,{submissionId,reason,operation:'d'+submissionId}))
 }
 const first=submit(c,3)
 assert.throws(()=>decide(a,3,first,'accept'),/requester/)
 assert.throws(()=>decide(c,3,first,'accept'),/requester/)
 assert.throws(()=>decide(b,3,first,'return'),/reason/)
 assert.equal(decide(b,3,first,'return','expand').state,'changes_requested')
 put(c,'full')
 const second=submit(c,3,'new')
 assert.notEqual(first,second)
 assert.throws(()=>send(b,op('accept',3,{submissionId:first})),/submission/)
 decide(b,3,second,'accept')
 put(b,'wrong')
 assert.throws(()=>submit(b,2),/check/)
 put(b,'full page')
 decide(a,2,submit(b,2),'accept')
 put(a,'full page package')
 submit(a,1)
 assert.equal(api.read().todos[0].state,'submitted')
 assert.equal(api.read().todos[2].history.length,2)
 put(c,'changed')
 api.refresh()
 assert.deepEqual(api.read().todos.map(t=>t.state),['stale','stale','stale'])
 assert.throws(()=>decide(h,1,api.read().todos[0].current,'accept'),/submission/)
})

import {capacity} from './r47-capacity.mjs'
test('wait survives restart, Full intake remains live, no duplicate wake',async t=>{
 const {api,open,h,ps:[a,b],registry}=start(t)
 api.run(a,op('offer',1,{title:'page'}))
 const slots=capacity(1)
 await slots.turn(a,()=>api.run(a,op('wait',1)))
 assert.equal(slots.active,0)
 const cursor=api.snapshot().cursor
 const next=open()
 t.after(next.close)
 const seen=[]
 const stop=next.subscribe(cursor,e=>seen.push(e))
 next.run(h,op('offer',null,{operation:'urgent',title:'other',priority:10}))
 next.run(b,op('claim',2))
 writeFileSync(join(registry.who(b).path,'result.txt'),'body')
 await slots.turn(b,()=>next.run(b,op('verify',2)))
 next.run(b,op('submit',2))
 next.run(b,op('submit',2))
 stop()
 assert.equal(seen.filter(e=>e.type==='wake').length,1)
 assert.equal(seen[0].type,'offer')
 const replay=[]
 next.subscribe(cursor,e=>replay.push(e))()
 assert.deepEqual(seen,replay)
 assert.equal(next.snapshot().todos[0].waiting,false)
 await Promise.all([slots.turn(a,()=>1),slots.turn(b,()=>2)])
 assert.equal(slots.peak,1)
 assert.equal(slots.active,0)
})

import {textChecks} from './r47-checks.mjs'
import {symlinkSync} from 'node:fs'
test('non-function project gate, missing proof, aliases, drift and Human confirmation',t=>{
 const {dir,registry,h,ps:[a]}=fixture(t)
 const policy={'1/1':{file:'guide.txt',required:['Safety'],review:['Read first']}}
 const api=pool(join(dir,'project.db'),registry,textChecks(policy))
 t.after(api.close)
 const send=api.run,path=join(dir,'1P','guide.txt')
 send(h,op('offer',null,{title:'guide'}))
 send(a,op('claim',1))
 assert.throws(()=>send(a,op('submit',1)),/verification/)
 assert.throws(()=>send(a,op('verify',1)),/ENOENT/)
 writeFileSync(join(dir,'other'),'Safety')
 symlinkSync(join(dir,'other'),path)
 assert.throws(()=>send(a,op('verify',1)),/ELOOP/)
 rmSync(path)
 writeFileSync(path,'Safety')
 send(a,op('verify',1))
 const submissionId=send(a,op('submit',1)).current
 send(h,op('review',1,{submissionId}))
 assert.throws(()=>send(h,op('accept',1,{submissionId})),/review failed/)
 writeFileSync(path,'Safety: Read first')
 assert.throws(()=>send(h,op('accept',1,{submissionId})),/submission/)
 send(a,op('verify',1,{operation:'again'}))
 const next=send(a,op('submit',1,{operation:'again2'})).current
 send(h,op('review',1,{operation:'again3',submissionId:next}))
 assert.equal(api.snapshot().todos[0].state,'submitted')
 assert.equal(send(h,op('accept',1,{submissionId:next})).state,'accepted')
 send(h,op('revise',1,{title:'guide updated'}))
 assert.throws(()=>send(a,op('verify',1,{revision:2,operation:'v2'})),/missing policy/)
})

import {bridge} from './r47-bridge.mjs'
test('rework can delegate and resume, reviews remain session bound, invalid batch is atomic',async t=>{
 const {api,ps:[a,b],registry,dir}=start(t)
 const send=(p,action,id,extra={})=>api.run(p,op(action,id,{...extra,operation:crypto.randomUUID()}))
 const agent={handle:a,turn:async()=>JSON.stringify({action:'offer',items:['valid',' ']})}
 await assert.rejects(bridge(api,capacity(1))(agent,api.read().todos[0],'batch',[]),/title/)
 assert.equal(api.snapshot().todos.length,1)
 send(a,'offer',1,{title:'chapter'});send(b,'claim',2)
 writeFileSync(join(dir,'2P','result.txt'),'draft')
 send(b,'verify',2)
 const submissionId=send(b,'submit',2).current
 send(a,'review',2,{submissionId})
 registry.detach(a)
 const next=registry.bind('1P',join(dir,'1P'),{primary:true,kind:'input',session:'replacement'})
 assert.throws(()=>send(next,'accept',2,{submissionId}),/review required/)
 send(next,'review',2,{submissionId})
 send(next,'return',2,{submissionId,reason:'fix'})
 const snap=api.snapshot().todos[1]
 assert.equal(snap.current,submissionId)
 api.turn(b,'repair',snap,'repair')
 api.turn(b,'repair',snap,'repair','response')
 assert.equal(send(b,'offer',2,{title:'correct section'}).requester,'2P')
})
test('lost reply quarantined across takeover, no model replay or late mutations',async t=>{
 const {api,open,ps:[a,b,c]}=start(t)
 const root=api.read().todos[0]
 const offer=api.run(a,op('offer',1,{title:'appendix'}))
 api.turn(b,'lost',offer,'claim')
 const next=open()
 t.after(next.close)
 assert.throws(()=>api.turn(b,'lost',offer,'claim','{}'),/fenced/)
 assert.throws(()=>next.turn(b,'lost',offer,'claim'),/unconfirmed/)
 assert.throws(()=>next.turn(b,'new',offer,'claim'),/unconfirmed/)
 let calls=0
 const dispatch=bridge(next,capacity(1))
 const agent={handle:c,turn:async()=>{calls++;return '{"action":"claim"}'}}
 const first=await dispatch(agent,offer,'claim',[],'stable')
 assert.deepEqual(await dispatch(agent,offer,'claim',[],'stable'),first)
 assert.equal(calls,1)
 await assert.rejects(dispatch(agent,offer,'other',[],'stable'),/collision/)
 next.run(a,op('cancel',2))
 await assert.rejects(dispatch(agent,first,'write',[],'late'),/inactive/)
 assert.equal(calls,1)
 assert.throws(()=>next.turn(c,'foreign',root,'write'),/authority/)
})
