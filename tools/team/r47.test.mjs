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
 const open=()=>pool(file,f.registry)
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
