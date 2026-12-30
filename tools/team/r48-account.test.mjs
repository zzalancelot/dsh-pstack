import {test} from 'node:test'
import assert from 'node:assert/strict'
import {receipts} from './r48-account.mjs'

for(const status of ['abnormal-settled','missing','duplicate','mismatch','uncertain'])test('exception reconciliation '+status,()=>{
 const row={requests:[{id:'a',offset:0,n:1,provider:{input:4,output:3,total:7}}],tokens:7}
 const call={status:'settled',i:4,o:3}
 const events=['request','settle'].map(type=>({p:'1P',id:'a',type,tokens:7,session:'a'}))
 const log=[{kind:'assistant',session:'a',tokens:7}]
 if(status==='missing')log.pop()
 if(status==='duplicate')log.push(log[0])
 if(status==='mismatch')log[0].tokens=8
 if(status==='uncertain'){call.status='reserved';row.tokens=0}
 const report=receipts({calls:[call],rows:{'1P':row}},events,{'1P':log})
 assert.equal(report.result[0].status,status)
 assert.equal(report.unresolved===0,status==='abnormal-settled')
 assert.equal(row.reported,undefined)
})
