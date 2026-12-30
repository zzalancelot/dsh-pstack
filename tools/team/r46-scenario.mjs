// Local-only sequential worker fixture. No access to the oracle or project store.
const spec=n=>{
 const index='index.mjs',counter='counter.mjs'
 const label='export const version=1,label=s=>s.trim()'
 const slug=label+'.toUpperCase(),slug=s=>s.trim().toLowerCase().replace(/\\s+/g,"-")'
 const count='export const count=xs=>xs.length'
 return ({
   1:[[index,label]],
   2:[[counter,count]],
   3:[[index,label+'.toUpperCase()']],
   4:[[index,slug]],
   5:[['badge.mjs','export const badge=()=>"ready"']],
   9:[[counter,count+',sum=xs=>xs.reduce((x,y)=>x+y,0)']],
   10:[[index,slug+';export * from "./counter.mjs"'],['combined.test.mjs','import {count,sum,slug,label} from "./index.mjs";import assert from "node:assert/strict";assert.equal(count([1]),1);assert.equal(sum([]),0);assert.equal(slug(" A B "),"a-b");assert.equal(label(" a "),"A")']],
   11:[]
 })[n]
}
export function scenarioTurn(state,tools,issue,receipt,msg){
 const n=state.inputs.length
 const row=(state.steps??={})[n]??={}
 const files=spec(n)
 const send=(name,args)=>{(row.calls??=[]).push(name);issue(name,args)}
 if(tools.includes('pstack_task_parallel')){
   if(row.sent||n===6)return
   row.sent=true
   if(n===7)return send('pstack_task_control',{action:'withdraw',goalId:'G-4',revision:1,operationId:'withdraw'})
   if(n===3)return send('pstack_task_control',{action:'revise',goalId:'G-1',revision:1,operationId:'revision',taskIds:['task-1'],prompt:'Uppercase the trimmed label.'})
   if(n===9)return send('pstack_task_control',{action:'resume',goalId:'hold-1',revision:1,operationId:'resume'})
   if(files)return send('pstack_task_parallel',{tasks:[{id:'unit'+n,prompt:'Complete the current request',priority:n===5?10:0,readOnly:n===11}]})
   return
 }
 if(!files||!tools.includes('pstack_work')&&!tools.includes('pstack_closeout'))return
 if(row.ready){
   if(!row.check){row.check=true;return send('pstack_check',{suite:'node'})}
   if(!row.report&&receipt?.terminal&&receipt.passed){
     row.report=true
     const evidence='Node suite passed for this synthetic fixture'
     return send('pstack_work',{action:'report',verdict:'PASS',evidence,coverage:[evidence]})
   }
   if(!row.close&&receipt?.accepted&&receipt.verdict==='PASS'){
     row.close=true;return send('pstack_closeout',{kind:'read-only'})
   }
   if(receipt?.verdict==='VERIFIED')msg.content='PASS\nSandbox check completed.'
   return
 }
 const i=row.put??0
 if(i<files.length){
   const [path,content]=files[i]
   if(!row.read){row.read=true;const source=[2,5].includes(n)?'index.mjs':path;return send('read',{path:source,file_path:source})}
   if(!tools.includes('write'))return
   row.put=i+1
   return send('write',{path,file_path:path,content})
 }
 row.ready=true
 send('pstack_work',{action:'ready',revision:n===3?2:1,evidence:'Ready for independent review'})
}
