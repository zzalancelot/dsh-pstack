import test from 'node:test'
import assert from 'node:assert/strict'
import {auditInputs,usageGaps,auditTool} from './r-evidence.mjs'
const events=[
 {kind:'input',primary:true,session:'s',seq:1},
 {kind:'receipt',session:'s',callId:'x',goal:'G',tasks:['T']},
 {kind:'input',primary:true,session:'s',seq:2,rpcId:'query'},
 {kind:'assistant',primary:true,session:'s',seq:3,text:'shown'},
 {kind:'input',primary:true,session:'s',seq:4,rpcId:'cancel'},
 {kind:'tool',primary:true,session:'s',seq:5,name:'pstack_task_control'},
 {kind:'input',primary:true,session:'s',seq:6,rpcId:'lost'},
 {kind:'end',primary:true,session:'s',reason:'max-tokens'},
 {kind:'receipt',session:'s',callId:'unattributed',goal:'other',tasks:['unknown']}
]
const trace=[
 ...['start','query','cancel','lost'].map(id=>({type:'human',id})),
 {type:'decision',actor:'Primary',ref:'start',verified:true,evidence:'s#x',text:'G T'},
 {type:'decision',actor:'Primary',ref:'query',verified:true,evidence:'s#3',text:'shown'}
]
test('separate actual dispatch, visible answer, control and interrupted intake',()=>{
 const controls=new Set(['s#5'])
 const a=auditInputs(events,trace,controls)
 assert.deepEqual(a.counts,{dispatch:1,decision:1,control:1,truncated:1,unresolved:0})
 assert.equal(a.unmatchedReceipts,1)
 assert.equal(a.rows[0].duplicates,0)
 assert.equal(auditInputs(events,trace,new Set()).counts.control,0)
 const fake=structuredClone(trace)
 fake.at(-1).evidence='another#3'
 assert.equal(auditInputs(events,fake,controls).counts.unresolved,1)
 const replay=[...events,{...events[1],rpcId:'start'}]
 assert.equal(auditInputs(replay,trace,controls).rows[0].duplicates,1)
})
test('unknown usage remains unknown and is associated only with the matching aborted turn',()=>{
 const rows=[{type:'assistant/attempt',data:{turn:1}},{type:'turn/end',data:{turn:1,reason:{kind:'aborted'}}},
   {type:'assistant/message',data:{turn:2,interrupted:true}},{type:'turn/end',data:{turn:2,reason:{kind:'completed'}}},
   {type:'assistant/message',data:{turn:3,usage:{inputTokens:2,outputTokens:1}}}]
 assert.deepEqual(usageGaps(rows),{messages:1,attempts:1,aborted:1})
})
test('unscoped telemetry requires independent host evidence, unresolved paths and shell remain unknown',()=>{
 const tool=(name,args)=>auditTool({name,arguments:JSON.stringify(args)},'/work')
 assert.equal(tool('pstack_task_status',{}),'coordination')
 assert.equal(tool('glob',{pattern:'src/*.js'}),'native')
 assert.equal(tool('grep',{pattern:'x'}),'implicit')
 assert.equal(tool('read',{}),'unknown')
 assert.equal(tool('glob',{pattern:'../outside'}),'unknown')
 assert.equal(tool('bash',{}),'unknown')
 assert.equal(auditTool({name:'pstack_task_control',arguments:'bad'},'/work'),'unknown')
})

import {reconcileUsage} from './r-evidence.mjs'
test('matching usage totals cannot conceal swapped, missing or unverified events',()=>{
 const observations=[{kind:'assistant',session:'s',seq:1,primary:true,tokens:2},
  {kind:'attemptUsage',session:'w',seq:3,tokens:4}]
 const samples=[{type:'usage',verified:true,actor:'Primary',evidence:'s#1',tokens:2},
  {type:'usage',verified:true,actor:'w',evidence:'w#3',tokens:6}]
 assert.deepEqual(reconcileUsage(observations,samples),{samples:2,tokens:6,invalid:0,mismatch:0})
 for(const rows of [[samples[1]],samples.slice().reverse(),[...samples,samples[1]],
   [samples[0],{...samples[1],verified:false}],[{...samples[0],tokens:1},samples[1]]]){
   assert.ok(reconcileUsage(observations,rows).mismatch)
 }
 assert.equal(reconcileUsage([...observations,{kind:'assistant'}],samples).invalid,1)
})
