import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {full} from './r48-full.mjs'
import {runtime} from './r48-runtime.mjs'
function setup(t,max){
 const dir=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'runtime48-')))
 const root=join(dir,'project')
 fs.mkdirSync(root)
 const api=full(join(dir,'db'),root)
 const rt=runtime(root,api,max)
 t.after(()=>{api.close();fs.rmSync(dir,{recursive:true,force:true})})
 const ps=[1,2,3,4].map(i=>api.bind(i+'P',{kind:'input',primary:true,session:'s'+i},root))
 const open=(i,deps=[])=>{
   const x=api.control({action:'create',text:'work',op:'o'+i,deps})
   return rt.open(ps[i-1],api.claim(ps[i-1],x.id,1,'c'),['f'+i+'.txt'])
 }
 return {api,rt,open,root}
}
test('local loss quarantines only the file, independent submission survives',async t=>{
 const {api,rt,open,root}=setup(t)
 const a=open(1),b=open(2),c=open(3)
 await rt.io.begin(a.t,a.t.session,'lost',a.scope,a.scope,a.check,a.signal)
 a.fail('lost receipt')
 assert.throws(()=>rt.io.finish('lost',true),/late/)
 assert.throws(()=>open(4,[1]),/dependency/)
 b.fail('blocked')
 await c.model('c',()=>({tokens:9}))
 await rt.io.begin(c.t,c.t.session,'ok',c.scope,c.scope,c.check,c.signal)
 fs.writeFileSync(join(root,'f3.txt'),'work')
 rt.io.finish('ok',true)
 await c.deliver(v=>v['f3.txt']==='work')
 assert.deepEqual(api.read().todos.map(t=>t.state),['blocked','blocked','submitted','open'])
 assert.deepEqual([...rt.io.quarantine],['f1.txt'])
 assert.equal(rt.resources.residual,0)
})
test('internal agents share the same two model permits and distinct ledger entries',async t=>{
 const {rt,open,api}=setup(t)
 const a=open(1),b=open(2)
 const gate=Promise.withResolvers()
 const wait=async()=>{await gate.promise;return {tokens:9}}
 const calls=[a.model('a',wait),a.model('a-child',wait,'child'),b.model('b',wait)]
 await Promise.resolve()
 assert.equal(api.snapshot().slots.length,2)
 assert.equal(api.snapshot().queue.length,1)
 gate.resolve()
 await Promise.all(calls)
 assert.equal(rt.stats().used,3)
 assert.equal(rt.stats().peak.model,2)
 assert.equal(api.read().events.filter(e=>e.type==='request'&&e.agent==='child').length,1)
})
test('explicit confirmation cannot accept changed evidence, append preserves original text',async t=>{
 const {api,rt,root,open}=setup(t)
 const j=open(1),f=j.scope[0]
 await rt.io.begin(j.t,j.t.session,'x',[f],j.scope,j.check,j.signal)
 fs.writeFileSync(join(root,f),'valid')
 rt.io.finish('x',true)
 await j.deliver(value=>value[f]==='valid')
 const confirm={id:1,revision:1,action:'confirm',op:'yes'}
 assert.equal(api.control(confirm).state,'accepted')
 fs.writeFileSync(join(root,f),'Human')
 assert.throws(()=>api.control({...confirm,op:'late'}))
 assert.equal(api.snapshot().todos[0].state,'stale')
 assert.deepEqual(api.control({action:'append',text:'  <DSML>  ',op:'append',id:1,revision:1}).inputs,['work','  <DSML>  '])
 assert.equal(fs.readFileSync(join(root,f),'utf8'),'Human')
})
test('failed check does not publish, other work may use the freed slot',async t=>{
 const {rt,api,root,open}=setup(t)
 const j=open(1)
 await rt.io.begin(j.t,j.t.session,'x',j.scope,j.scope,j.check,j.signal)
 fs.writeFileSync(join(root,j.scope[0]),'bad')
 rt.io.finish('x',true)
 await assert.rejects(j.deliver(()=>false),/check failed/)
 j.fail('check failed')
 assert.equal(api.snapshot().todos[0].state,'blocked')
 assert.equal(rt.resources.residual,0)
 await open(2).model('other',()=>({tokens:9}))
 assert.equal(rt.stats().used,1)
})
test('in-flight pause/resume fences old settlement and duplicate replies',async t=>{
 const {api,rt,open,root}=setup(t)
 const p=open(1),gate=Promise.withResolvers(),entered=Promise.withResolvers()
 const call=p.model('held',()=>{entered.resolve();return gate.promise})
 await entered.promise
 const ctrl=action=>api.control({action,id:1,op:action,revision:1})
 ctrl('pause')
 const r=ctrl('resume')
 assert.deepEqual(ctrl('resume'),r)
 assert.ok(r.draining)
 assert.throws(()=>api.claim(p.h,1,1,'early'),/draining/)
 assert.equal(rt.stats().reserved,1)
 gate.resolve({tokens:9})
 await assert.rejects(call,/inactive/)
 assert.equal(rt.stats().reserved,0)
 const next=rt.open(p.h,api.claim(p.h,1,1,'next'),p.scope)
 p.fail('late')
 assert.equal(rt.active.get(1),next)
 await rt.io.begin(next.t,next.t.session,'lock',next.scope,next.scope,next.check,next.signal)
 api.control({action:'pause',id:1,op:'pause2',revision:1})
 api.control({action:'resume',id:1,op:'resume2',revision:1})
 assert.throws(()=>api.claim(p.h,1,1,'busy'),/draining/)
 assert.equal(rt.io.finish('lock',true),false)
 assert.equal(rt.active.size,0)
 assert.equal(rt.resources.residual,0)
 assert.deepEqual(api.snapshot().quarantine,next.scope)
})
test('queued revise and cancel drop old work, unsuccessful activation leaves no running task',async t=>{
 const {api,rt,open}=setup(t)
 const a=open(1),b=open(2),c=open(3)
 const release=await rt.resources.acquire('check',a.t)
 const stale=[b,c].map(j=>j.deliver(()=>true))
 api.control({action:'revise',id:2,revision:1,op:'rev',text:'new'})
 api.control({action:'cancel',id:3,revision:1,op:'cancel'})
 await Promise.all(stale.map(p=>assert.rejects(p,/cancelled/)))
 release()
 assert.equal(rt.resources.residual,0)
 assert.throws(()=>rt.open(b.h,api.claim(b.h,2,2,'claim-new'),null))
 assert.deepEqual(api.read().todos.map(t=>t.state),['running','blocked','cancelled'])
})
for(const reason of ['meter','budget','external'])test('no new requests after '+reason,async t=>{
 const {rt,open}=setup(t,1)
 const p=open(1),q=open(2)
 if(reason==='external')rt.stop(reason)
 else if(reason==='meter')await assert.rejects(p.model('a',()=>({tokens:0})))
 else{await p.model('a',()=>({tokens:9}));await assert.rejects(p.model('b',()=>({tokens:9})))}
 let calls=0
 await assert.rejects(q.model('q',()=>{calls++}))
 assert.equal(calls,0)
 assert.equal(rt.stats().reserved,reason==='meter'?1:0)
})
