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

import {classify,target,view} from './r48-view.mjs'
test('bounded task view excludes aliases, hidden and unassigned entries and never counts as a read',async t=>{
 const {root,f,begin}=setup(t)
 for(const path of ['.','./','././.'])assert.equal(target(root,path),'directory')
 for(const path of ['..','./../','/','./x.txt','x.txt/','.env','secret.txt','key.txt',null])
   assert.equal(target(root,path),'unsafe')
 assert.equal(classify(root,{path:'README.md'}),'unavailable')
 assert.equal(classify(root,{path:'a.txt',file_path:'b.txt'}),'unsafe')
 assert.equal(classify(root,{path:'a.txt',cwd:'.'}),'unsafe')
 assert.equal(classify(root,{path:'Secret.md'}),'unsafe')
 const put=name=>fs.writeFileSync(join(root,name),'fixture')
 for(const name of ['x.txt','other.txt','.hidden','secret.txt','a.txt'])put(name)
 fs.symlinkSync('other.txt',join(root,'b.txt'))
 fs.linkSync(join(root,'a.txt'),join(root,'c.txt'))
 assert.deepEqual(view(root,['.hidden','secret.txt','b.txt','a.txt','c.txt','x.txt','missing.txt']),{directory:'.',files:['x.txt']})
 const many=Array.from({length:40},(_,i)=>'f'+i+'.txt')
 many.forEach(put)
 assert.equal(view(root,many).files.length,32)
 assert.equal(f.locks.active.size,0)
 await assert.rejects(begin(1,['x.txt']),/regenerate/)
 assert.equal(f.tickets.size,0)
})
