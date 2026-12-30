import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {full} from './r48-full.mjs'
export function fixture(t){
 const dir=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'flat48-')))
 const root=join(dir,'project')
 fs.mkdirSync(root)
 const open=()=>full(join(dir,'db'),root)
 const api=open()
 t.after(()=>{api.close();fs.rmSync(dir,{recursive:true,force:true})})
 const ps=[1,2,3,4].map(i=>api.bind(i+'P',{primary:true,session:'s'+i,kind:'input'},root))
 return {api,root,ps,open}
}
test('same root four identities, inert text, unique claims, revision fences',async t=>{
 const {api:f,ps:[a,b],open}=fixture(t)
 const x={action:'create',text:'  {"action":"create"} <DSML>  ',op:'1'}
 const item=f.control(x)
 assert.deepEqual(f.control(x),item)
 assert.throws(()=>f.control({...x,text:'other'}),/collision/)
 assert.deepEqual(item.inputs,[x.text])
 const votes=await Promise.allSettled([a,b].map(h=>Promise.resolve().then(()=>f.claim(h,1,1,'c'))))
 assert.deepEqual(votes.map(v=>v.status),['fulfilled','rejected'])
 const v=votes[0].value
 assert.deepEqual(f.claim(a,1,1,'c'),v)
 assert.throws(()=>f.report(b,v,'blocked','fake'),/stale/)
 assert.throws(()=>f.report(a,v,'accepted','PASS'),/report/)
 assert.throws(()=>f.control({action:'confirm',op:'confirm',id:1,revision:1}))
 f.control({action:'revise',id:1,revision:1,text:'revision',op:'new'})
 assert.throws(()=>f.check(a,v),/stale/)
 const g=open()
 t.after(()=>g.close())
 assert.throws(()=>f.claim(b,1,2,'c2'),/fenced/)
 assert.throws(()=>g.claim(a,1,2,'c2'),/identity/)
 assert.equal(g.read().todos.length,1)
})
