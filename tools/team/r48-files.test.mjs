import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {files,version} from './r48-files.mjs'
import {slots} from './r48-slots.mjs'
function setup(t){
 const root=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'files48-')))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const events=[],record=(type,e)=>events.push({type,...e})
 const s=slots(record),f=files(root,s,record),scope=['x.txt','y.txt','z.txt']
 const job=id=>({id,owner:'p'+id,revision:1,generation:1})
 const begin=(id,names,signal)=>f.begin(job(id),'p'+id,id,names,scope,()=>{},signal)
 return {root,s,f,events,job,begin}
}
test('reverse group wait holds no partial lease, cancellation and unknown quarantine',async t=>{
 const {root,s,f,events,begin}=setup(t)
 const pair=['x.txt','y.txt']
 await begin(1,pair)
 const ac=new AbortController(),wait=begin(2,[...pair].reverse(),ac.signal)
 assert.equal(f.locks.queue.length,1)
 assert.equal(new Set(f.locks.active.values()).size,1)
 ac.abort()
 await assert.rejects(wait,/Cancelled/)
 const pending=begin(3,['x.txt'])
 f.lost(1)
 await assert.rejects(pending,/Unconfirmed/)
 assert.throws(()=>f.finish(1,true),/late/)
 assert.equal(s.residual,0)
 const cold=files(root,s,()=>{},events)
 assert.deepEqual([...cold.quarantine],pair)
 await assert.rejects(cold.begin({id:1},'P',3,['x.txt'],pair,()=>{}),/quarantine/)
 await begin(4,['z.txt'])
 f.lost(4)
})
test('external edit and aliases never granted',async t=>{
 const {root,f,job,begin,s}=setup(t)
 const x=join(root,'x.txt')
 fs.writeFileSync(x,'old')
 f.observe(job(1),'p1','x.txt',version(root,'x.txt'))
 fs.writeFileSync(x,'Human')
 await assert.rejects(begin(1,['x.txt']),/regenerate/)
 for(const path of ['../x.txt','./x.txt','X.txt'])await assert.rejects(begin(1,[path]))
 fs.symlinkSync(x,join(root,'y.txt'))
 await assert.rejects(begin(1,['y.txt']),/alias/)
 assert.equal(fs.readFileSync(x,'utf8'),'Human')
 assert.equal(s.residual,0)
})
