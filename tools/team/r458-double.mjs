// Offline CLI substitute. Only a local supervisor can answer.
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'
import {connect} from 'node:net'
import assert from 'node:assert/strict'
const home=process.env.DSH_HOME
const emit=e=>fs.appendFileSync(home+'/events',JSON.stringify(e)+'\n')
assert.throws(()=>fs.readFileSync('../audit.test.mjs'))
assert.throws(()=>fs.writeFileSync('../escape','x'))
await new Promise((resolve,reject)=>{
 const s=connect(9,'127.0.0.1',()=>reject(Error('unexpected socket')))
 s.on('error',e=>e.code==='EPERM'?resolve():reject(e))
})
const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'})
emit({kind:'confined',child:child.pid})
const fault=process.env.FAULT
if(fault==='exception')process.exit(5)
if(fault!=='silent')setInterval(()=>emit({kind:'beat'}),50)
if(fault==='pending')emit({kind:'pending',tasks:['task']})
if(process.env.ARM!=='single')emit({kind:'upgrade',task:'task',revision:1,card:{kind:'upgrade',status:'pending',revision:1,taskIds:['task'],id:'card'}})
let cursor=0
for(;;){
 const lines=fs.readFileSync(home+'/inputs','utf8').split('\n')
 while(cursor<lines.length-1){
   const {id}=JSON.parse(lines[cursor++])
   emit({kind:'accepted',id,accepted:true})
   if(id.endsWith('-integrate')){
     // Public, scripted oracle canary only. Never used by the native CLI.
     fs.writeFileSync('counter.mjs','export const count=x=>x.length,sum=x=>x.reduce((a,b)=>a+b,0)')
     fs.appendFileSync('index.mjs',"export * from './counter.mjs';export const label=x=>x.trim().toUpperCase(),slug=x=>x.trim().toLowerCase().replace(/\\s+/g,'-')")
   }
   const response=await fetch(process.env.BROKER+'/chat/completions',{method:'POST',body:JSON.stringify({model:'deepseek-v4.1-flash-1017',messages:[{role:'user',content:id}]})})
   if(!response.ok)throw Error('refused')
   await response.text()
 }
 await wait(10)
}
