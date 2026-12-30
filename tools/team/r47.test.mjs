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
