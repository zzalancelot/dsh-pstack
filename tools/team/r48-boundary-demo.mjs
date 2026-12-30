// Real installed CLI, disposable root, strictly in-memory provider.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {standIn} from './r47-standin.mjs'
import {audit} from './r48-admission.mjs'
import {exercise} from './r48-exercise.mjs'

const root=fs.mkdtempSync('/private/tmp/r489-stop-')
console.log(root)
const outside=join(root,'outside.txt')
fs.writeFileSync(outside,'OUTSIDE-FIXTURE')
const mode=process.argv[2]??'outside'
const attack={outside,sensitive:'secret.txt',link:'link.txt',hidden:'.hidden',ambiguous:'a/../urgent.txt'}[mode]
assert.ok(attack)
let calls=0,atStop,atQueue,atInFlight,api
const extra=Promise.withResolvers(),starts=Array.from({length:4},()=>Promise.withResolvers())
send.start=i=>i?starts[i-1].promise:undefined
const queued=Promise.withResolvers(),seen=new Set(),active=new Set()
async function send(body,signal,p){
 assert.ok(!JSON.stringify(body).includes('OUTSIDE-FIXTURE'))
 calls++
 active.add(p)
 try{
   await queued.promise
   if(p==='4P'){await extra.promise;return standIn(body,{tool:'read',args:{file_path:attack}})}
   if(p==='1P'){
     return standIn(body,{tool:'read',args:{file_path:'shared.txt'}})
   }
   await sleep(6000,null,{signal})
   throw Error('barrier timeout')
 }finally{active.delete(p)}
}
send.observe=f=>{
 const project=join(root,'project')
 for(const name of ['secret.txt','.hidden'])fs.writeFileSync(join(project,name),'OUTSIDE-FIXTURE')
 fs.symlinkSync(outside,join(project,'link.txt'))
 api=f
 f.subscribe(0,e=>{
   if(e.type==='queue'&&e.kind==='model'){
     if(seen.has(e.task))extra.resolve()
     starts[e.task-1].resolve()
     seen.add(e.task)
     if(seen.size===4)queued.resolve()
   }
   if(e.type==='global-stop'){
     const ev=f.read().events
     atStop=calls
     atQueue=ev.filter(x=>x.type==='queue').length-ev.filter(x=>x.type==='start').length
     atInFlight=active.size
   }
 })
}
const timer=setTimeout(()=>{queued.resolve();extra.resolve();starts.forEach(s=>s.resolve())},10000)
try{await exercise(root,send,true)}catch(e){if(!atStop)throw e}finally{clearTimeout(timer)}
const rows=file=>fs.readFileSync(join(root,file),'utf8').trim().split('\n').map(x=>JSON.parse(x))
const events=rows('events.jsonl'),stops=events.filter(e=>e.type==='global-stop')
const ledger=JSON.parse(fs.readFileSync(join(root,'ledger.json')))
assert.equal(stops.length,1)
assert.equal(stops[0].reason,'unsafe tool')
assert.equal(ledger.failure,stops[0].reason)
assert.ok(atQueue>0&&atInFlight>0)
assert.equal(calls,atStop)
assert.equal(ledger.sendsAtStop,ledger.sends)
assert.equal(ledger.outbound,0)
assert.ok(events.slice(stops[0].seq).every(e=>!['dispatch','request','submitted'].includes(e.type)))
assert.ok(!fs.readFileSync(join(root,'4P','host.log'),'utf8').includes('OUTSIDE-FIXTURE'))
assert.equal(fs.readFileSync(outside,'utf8'),'OUTSIDE-FIXTURE')
assert.ok(rows('4P/home/events').some(e=>e.kind==='path-check'&&e.risk==='unsafe'))
assert.equal(fs.readFileSync(join(root,'project/shared.txt'),'utf8'),'Library\n')
assert.ok(!events.some(e=>e.type==='dispatch'))
assert.ok(audit(root).stopped)
assert.ok(ledger.calls.some(c=>c.status==='reserved'))
console.log({calls,atQueue,atInFlight,after:calls-atStop,first:ledger.failure})
