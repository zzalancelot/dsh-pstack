import {Locks,canonical} from './todo-locks.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const root=process.cwd(),owner=(agent,priority=0)=>({agent,priority,task:agent,coordinator:'root',revision:1,generation:1})
test('R39 handoff, FIFO, starvation, no stealing, atomic groups and quarantine',async()=>{
 let now=0
 const l=new Locks({now:()=>now}),k=canonical(root,'a')
 const acquire=(id,p=0,files=['a'])=>l.acquire(root,files,owner(id,p))
 const first=await acquire('one')
 first.finish('confirmed')
 const hot=await acquire('one')
 assert.equal(hot.lease,first.lease)
 assert.throws(()=>first.finish())
 assert.throws(()=>acquire('one',0,['b']))
 const slow=acquire('slow',-3,['a','b'])
 assert.equal(l.level(k),2)
 now=15000;assert.equal(l.level(k),3)
 now=60001
 const next=acquire('two',7),last=acquire('three',7)
 assert.equal(l.active.size,1)
 hot.finish('confirmed')
 const s=await slow
 assert.equal(l.active.size,2)
 s.finish()
 ;(await next).finish()
 ;(await last).finish()
 assert.equal(l.level(k),0)
 const u=await acquire('unknown')
 u.finish('unknown')
 await assert.rejects(acquire('blocked'),/Unconfirmed/)
 assert.throws(()=>u.finish())
 assert.throws(()=>canonical(root,'../x'))
})
test('R39 cancelling a group releases its queue position',async()=>{
 const l=new Locks(),c=new AbortController()
 const a=await l.acquire(root,['a'],owner('one'))
 const b=l.acquire(root,['b','a'],owner('two'),c.signal)
 c.abort()
 await assert.rejects(b)
 a.finish()
 assert.equal(l.queue.length,0)
})