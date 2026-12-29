import {test} from 'node:test'
import assert from 'node:assert/strict'
import {realpathSync,mkdtempSync,writeFileSync,rmSync,symlinkSync,linkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {admission,archiveScope,receipts} from './r-admission.mjs'
import {auditInputs,usageGaps} from './r-evidence.mjs'

test('r19 query and control results require unique correlated archive calls and never create a dispatch',()=>{
 const call=(name,id,seq)=>({type:'tool/call',data:{name,callId:id},seq})
 const result=(id,seq,isError=false)=>({type:'tool/result',data:{message:{toolCallId:id,isError}},seq})
 const status=call('pstack_task_status','a',2),control=call('pstack_task_control','b',4)
 const archive=receipts('s',[status,result('a',3),control,result('b',5)])
 const trace=['x','y'].map(id=>({type:'human',id}))
 const observed=trace.flatMap(({id},i)=>[
   {kind:'input',session:'s',primary:true,rpcId:id},
   {kind:'tool',session:'s',primary:true,name:i?control.data.name:status.data.name,seq:i?4:2}])
 const a=auditInputs(observed,trace,archive.controls,archive.queries)
 assert.deepEqual(a.actions,{query:1,control:1,business:0,other:0})
 assert.equal(a.counts.dispatch,0)
 for(const rows of [[result('a',1),status],[status,result('a',3,true)],[status,status,result('a',4)],
    [status,result('a',3),result('a',4)],[status]]){
   assert.equal(receipts('s',rows).queries.size,0)
 }
})
test('r19 archive scope flags links, implicit roots, protected paths, shell and unchecked subprocesses',t=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'scope-')))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const file=join(root,'sample')
 writeFileSync(file,'safe')
 symlinkSync(file,join(root,'alias'))
 const scope=(name,path)=>archiveScope(root,root,{name,arguments:JSON.stringify({path})})
 assert.equal(scope('read','sample'),'project')
 for(const name of ['alias','alias/../sample','../x','.git/config','.pstack/log'])assert.notEqual(scope('read',name),'project')
 linkSync(file,join(root,'second'))
 assert.notEqual(scope('edit','sample'),'project')
 assert.equal(scope('grep'),'implicit')
 assert.equal(scope('bash'),'subprocess')
 assert.equal(scope('pstack_check'),'subprocess')
 assert.notEqual(archiveScope(root,'/',{name:'read',arguments:'{"path":"sample"}'}),'project')
})
test('r19 admission fails closed on missing data, aborted usage and failed isolation probes',()=>{
 const gaps=usageGaps([{type:'assistant/attempt',data:{turn:1}},{type:'turn/end',data:{turn:1,reason:{kind:'aborted'}}}])
 assert.equal(gaps.aborted,1)
 assert.equal(admission([],[]).ready,false)
 assert.equal(admission([{valid:false,unknown:1,issues:['usage']}],[]).ready,false)
})
test('r19 a successful local probe cannot certify archive provenance or missing receipts',()=>{
 const probes=['S','E'].map(arm=>({arm,passed:true}))
 const row={valid:true,reviewPresent:true,blockers:[],issues:[],unknown:0,usageDelta:0,
   inputs:28,receipts:28,duplicates:0,withoutReceipt:0,scope:{project:1},evidence:{actions:{business:28}}}
 assert.equal(admission([row],probes).ready,true)
 for(const patch of [{scope:{project:1,subprocess:1}},{unknown:1},{reviewPresent:false},
   {receipts:27},{evidence:{actions:{business:27,query:1}}},{issues:['capacity']}]){
   assert.equal(admission([{...row,...patch}],probes).ready,false)
 }
})
