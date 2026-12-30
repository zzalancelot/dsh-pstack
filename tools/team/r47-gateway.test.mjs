import test from 'node:test'
import assert from 'node:assert/strict'
import {gateway,scope,validateReply} from './r47-gateway.mjs'
import {standIn} from './r47-standin.mjs'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
const body=()=>({stream:true,model:scope.model.split('/')[1],tools:[],stream_options:{include_usage:true},messages:[{role:'user',content:'guide'}]})
test('never forward unscoped calls',()=>{
 for(const [name,path] of [['bash','a.txt'],['read','../a.txt'],['edit','B.txt']]){
   assert.throws(()=>validateReply(standIn(body(),{tool:name,args:{path}}),'a.txt'),/scope/)
 }
 validateReply(standIn(body(),{tool:'write',args:{file_path:'a.txt',content:'guide'}}),'a.txt')
})
test('payload denied before reserve; ambiguous delivery retains shared charge',async t=>{
 const root=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'r47-fault-')))
 const project=join(root,'project')
 for(const n of ['project','home','runtime'])fs.mkdirSync(join(root,n))
 const events=[]
 let attempts=0,closed=false
 const gate=gateway(root,async()=>{attempts++;throw Error('lost')})
 t.after(()=>{gate.close();fs.rmSync(root,{recursive:true,force:true})})
 gate.register('1P',()=>events,()=>{closed=true},project)
 gate.begin('1P','open')
 const bad=body()
 bad.messages[0].content='/Users/private/hidden'
 await assert.rejects(gate.request('1P',project,bad,[]),/blocked payload/)
 assert.equal(attempts,0)
 await assert.rejects(gate.request('1P',project,body(),[]),/lost/)
 events.push({kind:'write-state',op:'1',phase:'unknown'})
 assert.throws(()=>gate.guard(),/unknown write/)
 gate.stop(Error('unknown write'))
 assert.ok(closed)
 await assert.rejects(gate.request('1P',project,body(),[]),/unknown write/)
 const ledger=JSON.parse(fs.readFileSync(join(root,'ledger.json')))
 assert.equal(ledger.calls.length,1)
 assert.equal(ledger.calls[0].status,'reserved')
 assert.equal(ledger.usage.tokens,132096)
 assert.equal(attempts,1)
})
