import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {transport,recover} from './r458-connect.mjs'
import {wallet} from './r458-meter.mjs'
import {fake,receiveOnce} from './r458.mjs'

function fixture(sequence,ms=5000){
 const log={opened:0,posted:0,retries:[]},controller=new AbortController()
 const send=transport('https://invalid.local','placeholder',(_,options,respond)=>{
   assert.equal(options.agent,false)
   assert.equal(options.rejectUnauthorized,true)
   const code=sequence[log.opened++]
   const req=new EventEmitter(),socket=new EventEmitter()
   socket.authorized=true
   req.destroy=()=>{}
   req.end=()=>{
     req.headersSent=true
     log.posted++
     if(code==='reset')req.emit('error',Object.assign(Error(),{code:'ECONNRESET'}))
     else respond(Object.assign(new EventEmitter(),{statusCode:200,complete:code!=='partial',async *[Symbol.asyncIterator](){yield Buffer.from('ok')}}))
   }
   queueMicrotask(()=>{
     req.emit('socket',socket)
     if(code?.startsWith('E'))req.emit('error',Object.assign(Error(),{code}))
     socket.emit('secureConnect')
   })
   return req
 })
 const execute=()=>recover(()=>receiveOnce(send,{},controller.signal),controller.signal,()=>ms,e=>log.retries.push(e))
 return {log,execute,controller}
}
test('concurrent transient pre-TLS faults back off independently with one POST each',async()=>{
 await Promise.all(Array.from({length:4},async()=>{
   const {log,execute}=fixture(['EAI_AGAIN','ECONNREFUSED','ok'])
   assert.equal(await execute(),'ok')
   assert.deepEqual(log.retries.map(x=>x.delay),[250,500])
   assert.equal(log.posted,1)
   assert.equal(log.opened,3)
 }))
})
test('ambiguous delivery, partial responses and TLS policy failures retain the reservation',async()=>{
 for(const code of ['reset','partial','ERR_TLS_CERT_ALTNAME_INVALID']){
   const {log,execute}=fixture([code])
   const w=wallet(fake),settle=w.arm().reserve()
   await assert.rejects(execute(),e=>{assert.throws(()=>settle.unsent(e));return true})
   assert.equal(log.opened,1)
   assert.equal(w.total.tokens,80)
 }
})
test('deadline, abort and exhausted connect attempts cannot produce late POSTs',async()=>{
 for(const ms of [100,5000]){
   const {log,execute}=fixture(Array(3).fill('ECONNRESET'),ms)
   const w=wallet(fake),settle=w.arm().reserve()
   await assert.rejects(execute(),e=>{settle.unsent(e);assert.throws(()=>settle.unsent(e));return true})
   assert.equal(log.opened,ms===100?1:3)
   assert.equal(log.posted,0)
   assert.equal(w.total.tokens,0)
 }
 const f=fixture(['EAI_AGAIN'])
 const pending=f.execute()
 setTimeout(()=>f.controller.abort(),10)
 await assert.rejects(pending)
 assert.equal(f.log.opened,1)
})
