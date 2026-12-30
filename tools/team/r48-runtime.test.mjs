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
