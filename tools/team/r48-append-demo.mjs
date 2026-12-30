// Installed CLI, synthetic transport. Hold the final 2P model reply, never a file lock.
import fs from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {exercise} from './r48-exercise.mjs'
import {responder} from './r48-fixture.mjs'
import {audit,eligible} from './r48-admission.mjs'
const root=fs.mkdtempSync('/private/tmp/r488-append-')
console.log(root)
const beta=Promise.withResolvers(),alpha=Promise.withResolvers(),reply=responder()
async function send(body,signal,p,n){
 if(p==='2P'&&n===4)await alpha.promise
 return reply(body,signal,p,n)
}
send.observe=api=>api.subscribe(0,e=>{
 if(e.type==='report'&&e.task===2)beta.resolve()
 if(e.type==='confirmed'&&e.task===1)alpha.resolve()
})
send.start=i=>i===0?beta.promise:undefined
const timer=setTimeout(()=>{beta.resolve();alpha.resolve()},15000)
try{await exercise(root,send,true)}finally{clearTimeout(timer)}
const events=fs.readFileSync(join(root,'events.jsonl'),'utf8').trim().split('\n').map(l=>JSON.parse(l))
const get=(type,task)=>events.find(e=>e.type===type&&e.task===task)
const before=get('confirmed',2),report=get('report',2),append=get('confirmed',1),after=get('submitted',2)
assert.ok(before.seq<report.seq&&report.seq<append.seq&&append.seq<after.seq)
assert.deepEqual(after.evidence.contribution.ops,[before.op,append.op])
assert.equal(events.filter(e=>e.type==='dispatch').length,4)
const result=audit(root)
eligible(result)
console.log([before.seq,report.seq,append.seq,after.seq],result)
