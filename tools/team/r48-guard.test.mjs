import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {guard,scope} from './r48-guard.mjs'
import {action} from './r48-scope.mjs'
import {validatePlan} from './r48-admission.mjs'
import {standIn} from './r47-standin.mjs'

test('R48.9 binds a single four-worker budget and requires an in-process admission',()=>{
 assert.equal(action,'--approved-r489-1017')
 assert.equal(scope.model,'deeptime/deepseek-v4.1-flash-1017')
 assert.equal(scope.endpoint,'https://tokenapi.deeptimetoken.com/v1/chat/completions')
 assert.deepEqual([scope.workers,scope.slots,scope.writers,scope.checks],[4,2,2,1])
 assert.deepEqual([scope.seconds,scope.armTokens,scope.totalTokens],[600,4000000,4000000])
 assert.deepEqual([scope.currency,scope.estimate,scope.armMoney,scope.totalMoney],['USD',true,2000000,2000000])
 assert.throws(()=>guard('unapproved','project',{},assert.fail,false),/no unused R48.9 admission/)
 assert.throws(()=>guard(undefined,'project',{},assert.fail,false),/no unused R48.9 admission/)
 assert.throws(()=>guard('unapproved','project',{},assert.fail),{code:'ERR_ASSERTION'})
})
function fixture(t,fn){
 const root=fs.mkdtempSync(join(tmpdir(),'r487-guard-'))
 let stopped=false
 const rt={stop(){stopped=true},stats:()=>({stopped})}
 const g=guard(root,join(root,'project'),rt,fn,true)
 t.after(()=>{g.close();fs.rmSync(root,{recursive:true,force:true})})
 return g
}
const body=(content='public')=>({model:scope.model.split('/')[1],stream:true,stream_options:{include_usage:true},messages:[{role:'user',content}],tools:[]})
test('reject personal context before reservation',async t=>{
 const g=fixture(t,()=>assert.fail())
 await assert.rejects(g.request('1P','a',body('/Users/private/name')),/boundary/)
 assert.equal(g.state.calls.length,0)
})
test('ambiguous send retains full provision and never retries',async t=>{
 let n=0
 const g=fixture(t,()=>{n++;throw Error('connection lost')})
 await assert.rejects(g.request('1P','a',body()),/delivery uncertain/)
 await assert.rejects(g.request('2P','b',body()))
 assert.equal(n,1)
 assert.equal(g.state.usage.tokens,132096)
 assert.equal(g.state.calls[0].status,'reserved')
})
test('shared simultaneous reservations are bounded; bad usage stops globally',async t=>{
 const resolve=Promise.withResolvers()
 const g=fixture(t,()=>resolve.promise)
 const calls=['1P','2P'].map(p=>g.request(p,p,body()))
 assert.equal(g.state.usage.tokens,264192)
 resolve.resolve('data: [DONE]\n')
 await Promise.all(calls.map(c=>assert.rejects(c)))
 assert.equal(g.state.calls.length,2)
 assert.ok(g.state.calls.every(c=>c.status==='reserved'))
})
test('full-size calls stop before the first over-budget send',async t=>{
 let calls=0
 const g=fixture(t,()=>{calls++;return standIn(body(),{text:'stub'}).replace('"prompt_tokens":7,"completion_tokens":2,"total_tokens":9','"prompt_tokens":128000,"completion_tokens":4096,"total_tokens":132096')})
 for(let i=0;i<30;i++)await g.request('1P',String(i),body())
 await assert.rejects(g.request('2P','over',body()),/budget/)
 assert.equal(calls,30)
 assert.ok(g.state.usage.money<2000000)
})
test('host mismatch and stale, legacy or foreign proofs fail closed',async t=>{
 const g=fixture(t,()=>standIn(body(),{text:'stub'}))
 await g.request('1P','a',body())
 assert.throws(()=>g.reconcile('1P',8),/mismatch/)
 const version={scope,commit:'new'},plan={version,issued:1,report:{offline:true,outbound:0}}
 validatePlan(plan,version,1000)
 assert.throws(()=>validatePlan(plan,version,600001))
 assert.throws(()=>validatePlan(plan,{scope,commit:'other'},1000))
 assert.throws(()=>validatePlan({...plan,version:{...version,scope:{...scope,workers:5}}},version,1000))
})
