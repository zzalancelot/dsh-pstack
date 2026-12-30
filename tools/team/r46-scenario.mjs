// Local-only sequential worker fixture. No access to the oracle or project store.
import {conditions,source} from './r467-cases.mjs'
const probe=(id,symbol,args,expected,file='index.mjs')=>({id,file,symbol,args:JSON.stringify(args),expected:JSON.stringify(expected)})
export function obligations(n){
 const direct='counter.mjs'
 const label=probe('label','label',['  New Tag '],n===1?'New Tag':'NEW TAG')
 const count=probe('length','count',[[9,7,5,3]],4,direct)
 const slug=probe('slug','slug',[' MIX   Words  '],'mix-words')
 const sum=probe('total','sum',[[7,-3,2]],6,direct)
 const empty=probe('empty','sum',[[]],0,direct)
 const preserve={...probe('entry-version','version',[],1),property:true}
 const withdrawn={...probe('entry-withdrawn','badge',[],null),absent:'badge.mjs'}
 const all=[label,count,slug,sum,empty,preserve,withdrawn,probe('entry-length','count',[[2,4]],2),probe('entry-total','sum',[[6,-8]],-2)]
 return ({1:[label],2:[count],3:[label],4:[slug],5:[probe('badge','badge',[],'ready','badge.mjs')],9:[count,sum,empty],10:all,11:all})[n]
}
export const claimsFor=(items,checkId)=>conditions(items).map(c=>({id:c.id,assertion:c.name,verdict:'PASS',checkId}))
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
 const files=spec(n),items=obligations(n)
 if(files&&n!==11)for(const c of conditions(items)){
   if(n===9&&c.id==='length'||n===10&&!c.id.startsWith('entry-'))continue
   files.push([c.test,source(c)])
 }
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
     return send('pstack_work',{action:'report',verdict:'PASS',evidence,coverage:[evidence],claims:claimsFor(items,receipt.id)})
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
   if(n===3&&i===1&&!row.secondRead){row.secondRead=true;return send('read',{path,file_path:path})}
   if(!tools.includes('write'))return
   row.put=i+1
   return send('write',{path,file_path:path,content})
 }
 row.ready=true
 send('pstack_work',{action:'ready',conditions:items,revision:n===3?2:1,evidence:'Ready for independent review'})
}
