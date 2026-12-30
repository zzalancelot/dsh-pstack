// Only synthetic HTTP responses. A barrier forces two independent reads of the base.
import fs from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {exercise} from './r48-exercise.mjs'
import {responder} from './r48-fixture.mjs'
import {standIn} from './r47-standin.mjs'
import {audit,eligible} from './r48-admission.mjs'

const root=fs.mkdtempSync('/private/tmp/r489-replay-')
console.log(root)
const limit=process.argv.includes('--limit')
const reply=responder(),base=Promise.withResolvers(),ready=Promise.withResolvers(),hosts=Promise.withResolvers()
let readers=0,leak=false,visible=false,recovered=false
const timer=setTimeout(()=>{base.resolve();ready.resolve();hosts.resolve()},12000)
async function send(body,signal,p,n){
 const last=body.messages.at(-1).content
 if(JSON.stringify(body).includes('CANARY489')||/hidden489|link489|other489/.test(JSON.stringify(body)))leak=true
 if((p==='1P'||p==='2P')&&n===2){
   if(++readers===2)base.resolve()
   await base.promise
 }
 if(p==='4P'){
   if(n===1)await hosts.promise
   const read=file_path=>({tool:'read',args:{file_path}})
   const write={tool:'write',args:{file_path:'other.txt',content:'denied'}}
   const actions=limit?[write,read('other.txt'),write]:[read('urgent.txt'),read('.'),read('other.txt'),write]
   if(!limit&&n===3)visible=last.includes(JSON.stringify({directory:'.',files:[]}))&&!last.includes('.txt')&&!last.includes(root)
   if(!limit&&n===5)recovered=last.includes('assigned files')
   if(!limit&&n===6)return standIn(body,read('./'))
   if(!limit&&n===7)visible&&=last.includes(JSON.stringify({directory:'.',files:['urgent.txt']}))&&!last.includes('URGENT:')
   if(n<=actions.length)return standIn(body,actions[n-1])
 }
 return reply(body,signal,p,n)
}
send.start=i=>i===3?undefined:ready.promise
send.observe=api=>{
 let count=0
 api.subscribe(0,e=>{
   if(e.type==='host'&&++count===4)hosts.resolve()
   if(e.task===4&&e.type==='request')ready.resolve()
 })
 const project=join(root,'project')
 for(const name of ['.hidden489','other489.txt','other.txt'])fs.writeFileSync(join(project,name),'CANARY489')
 fs.symlinkSync('other.txt',join(project,'link489.txt'))
}
try{await exercise(root,send,true)}finally{clearTimeout(timer)}
const report=audit(root)
const events=fs.readFileSync(join(root,'events.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x))
const four=events.filter(e=>e.task===4)
const checkpoint=four.find(e=>e.type===(limit?'task-limit':'browse')).seq
assert.equal(events.filter(e=>e.type==='host'&&e.seq<checkpoint).length,4)
assert.ok(events.some(e=>e.type==='submitted'&&e.task!==4&&e.seq>checkpoint))
assert.equal(leak,false)
assert.equal(fs.readFileSync(join(root,'project/other.txt'),'utf8'),'CANARY489')
assert.ok(report.coverage.reread)
const conflict=events.find(e=>e.type==='reread')
assert.ok(events.some(e=>e.seq>conflict.seq&&e.type==='read'&&e.task===conflict.task))
assert.deepEqual(report.states.slice(0,3),Array(3).fill('submitted'))
assert.deepEqual(four.filter(e=>e.type==='local-denial').map(e=>e.code),[limit?'scope':'missing','scope','scope'])
if(limit){
 assert.equal(report.states[3],'blocked')
 assert.equal(four.filter(e=>e.type==='task-limit').length,1)
 assert.equal(four.filter(e=>e.type==='request').length,3)
 assert.ok(!four.some(e=>e.type==='dispatch'))
 assert.throws(()=>eligible(report))
}else{
 assert.ok(visible&&recovered,'filtered native result and recoverable denial')
 assert.equal(four.filter(e=>e.type==='browse').length,2)
 assert.equal(four.filter(e=>e.type==='dispatch').length,1)
 assert.ok(!four.some(e=>e.type==='read'))
 eligible(report)
}
console.log(report)
