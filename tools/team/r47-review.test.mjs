import test from 'node:test'
import assert from 'node:assert/strict'
import {actions} from './r47-standin.mjs'
import {auditFlow,exercise} from './r47-once.mjs'

test('only offline fault removes the required phrase on first submission',async()=>{
 const instruction={file:'exit.txt',allowed:['ready'],task:{required:['Exit'],parts:[]}}
 const content=(state,inject)=>actions({state},instruction,inject).find(a=>a.tool==='write').args.content
 assert.equal(content('working',false),'Exit safely')
 assert.equal(content('working',true),'Exit')
 assert.equal(content('changes_requested',true),'Exit safely')
 await assert.rejects(exercise(null,()=>assert.fail(),true),/offline injection only/)
})

test('acceptance audit follows decisions and rejects missing reviews or reused versions',()=>{
 function trace(rework){
   const rows=[]
   function push(id,actor,type,submissionId,reason){
     rows.push({id,actor,type,submissionId,reason,seq:rows.length+1})
   }
   function pair(id,requester,executor){
     push(id,requester,'offer')
     push(id,executor,'claim')
   }
   function submit(id,p,key){
     push(id,p,'verify')
     push(id,p,'submit',key)
   }
   pair(1,'Human','1P')
   for(const id of [2,3,4])pair(id,'1P',id+'P')
   push(1,'1P','wait')
   push(5,'Human','offer')
   push(5,'Human','cancel')
   pair(6,'3P','5P')
   push(3,'3P','wait')
   submit(6,'5P','leaf')
   push(3,'3P','wake')
   push(6,'3P','review','leaf')
   push(6,'3P','accept','leaf')
   for(const id of [2,3,4])submit(id,id+'P','v'+id)
   push(1,'1P','wake')
   for(const id of [2,3,4]){
     let key='v'+id
     push(id,'1P','review',key)
     if(rework&&id===4){
       push(id,'1P','return',key,'missing phrase')
       push(1,'1P','wait')
       key='new'
       submit(id,'4P',key)
       push(1,'1P','wake')
       push(id,'1P','review',key)
     }
     push(id,'1P','accept',key)
   }
   submit(1,'1P','guide')
   return rows
 }
 const direct=trace(false),corrected=trace(true)
 assert.deepEqual(auditFlow(direct),[])
 assert.deepEqual(auditFlow(corrected),[4])
 assert.throws(()=>auditFlow(direct,[4]))
 assert.throws(()=>auditFlow(corrected,[]))
 direct.find(e=>e.type==='review').type='accept'
 assert.throws(()=>auditFlow(direct))
 for(const e of corrected)if(e.submissionId==='new')e.submissionId='v4'
 assert.throws(()=>auditFlow(corrected))
})
