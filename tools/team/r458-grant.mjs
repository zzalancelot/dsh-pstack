import {createHash} from 'node:crypto'
import {userInfo} from 'node:os'
import {identity,isolation} from './r45-audit.mjs'
import {profile} from './r458-native.mjs'
import {realpathSync,lstatSync,readFileSync,writeFileSync} from 'node:fs'
import {authenticated} from './r-proof.mjs'
import {digest,hex} from './r-business.mjs'
import {tariff,model} from './r458-meter.mjs'
import assert from 'node:assert/strict'
import {sourceId} from './r45-safety.mjs'
import {pins,timeline,verifyPins} from './r45.mjs'
export function selection(todo){
 assert.equal(typeof todo,'boolean')
 return todo?{todo:pins.todo}:pins
}
function bound(manifest,todo,root){
 const selected=selection(todo)
 assert.deepEqual(manifest.pins,selected)
 assert.deepEqual(manifest.identities.map(r=>r[2]),Object.keys(selected))
 const rows=manifest.identities.map(([series,runId,arm,fingerprint])=>({series,runId,arm,fingerprint,project:root+'/'+arm+'/project',home:root+'/'+arm+'/home'}))
 assert.ok(isolation(rows))
 assert.deepEqual(rows.map(identity),manifest.identities)
 assert.equal(manifest.binding,digest([manifest.identities,selected,timeline,'simulation',manifest.quote]))
 for(const row of rows){
   const dir=root+'/'+row.arm+'/evidence/'
   const ledger=readFileSync(dir+'ledger','utf8').trim().split('\n').map(x=>JSON.parse(x))
   assert.ok(ledger.every(x=>x.binding===digest([manifest.binding,identity(row)])))
   assert.deepEqual(ledger.at(-1),JSON.parse(readFileSync(dir+'window.json')).meter)
 }
 return Object.keys(selected)
}
// Independent supervisor artifacts. The signed operator digest is the trust anchor.
export function preflightDigest(root,todo=false){
 const json=path=>JSON.parse(readFileSync(root+'/'+path+'.json'))
 const manifest=json('manifest')
 assert.equal(manifest.simulation,true)
 const rows=bound(manifest,todo,root).map((arm,i)=>{
   const window=json(arm+'/evidence/window'),audit=json(arm+'/evidence/audit458')
   const [series,id,label,build]=window.identity
   assert.deepEqual(manifest.identities[i],window.identity)
   assert.ok(series===sourceId()&&id&&arm===label&&build===pins[arm])
   assert.ok(window.simulated&&!window.aborted&&window.elapsed===600&&window.signal==='SIGKILL'&&window.outbound===0)
   assert.ok(window.events.some(e=>e.kind==='confined')&&window.meter.calls.length===11&&window.meter.calls.every(c=>c.status==='settled'))
   assert.ok(audit.executed&&audit.exit===0&&audit.passed===8)
   assert.equal(window.inputs.length,timeline.length)
   for(const [j,e] of timeline.entries()){
     const input=window.inputs[j]
     assert.equal(input.id,id+'-'+e.id)
     assert.ok(input.sent>=e.at&&input.sent<=e.at+20)
     assert.equal(input.receipt,digest([window.identity,e,input.id,input.sent]))
     assert.equal(window.events.filter(x=>x.kind==='accepted'&&x.accepted&&x.id===input.id).length,1)
   }
   return {window,audit}
 })
 return digest([manifest,rows])
}
export function faultsDigest(paths){
 return digest(['usage','pending write','heartbeat','unsettled|abort','child exit','unknown write','unknown write','pending write'].map((pattern,i)=>{
   const row=JSON.parse(readFileSync(paths[i]+'/single/evidence/window.json'))
   assert.ok(row.identity[0]===sourceId()&&row.simulated&&row.aborted&&row.outbound===0)
   assert.match(row.stopReason,new RegExp(pattern,'i'))
   if(i===0||i===3)assert.ok(row.uncertain)
   return row
 }))
}
export function nativeDigest(root,todo=false){
 const read=path=>JSON.parse(readFileSync(root+'/'+path+'.json'))
 const manifest=read('manifest')
 assert.equal(manifest.simulation,true)
 const results=bound(manifest,todo,root).map((arm,i)=>{
   const r=read(arm+'/evidence/window')
   const quality=read(arm+'/evidence/audit458')
   assert.deepEqual(r.identity,manifest.identities[i])
   assert.ok(r.identity[0]===sourceId()&&r.identity[2]===arm&&r.identity[3]===pins[arm])
   assert.ok(r.elapsed===600&&!r.aborted&&r.simulated&&r.outbound===0&&r.signal==='SIGKILL')
   assert.ok(quality.executed&&quality.exit===0&&quality.passed===8)
   assert.equal(r.inputs.length,11)
   assert.equal(r.writes.filter(w=>w.phase==='confirmed').length,arm==='todo'?3:2)
   assert.equal(r.failedChecks.length,0,'Native isolated checks failed')
   if(arm==='todo'){
     assert.ok(r.frames.some(x=>x.tools.includes('pstack_task_parallel')&&x.facts),'Missing Full facts in native model context')
     const deferred=r.events.filter(e=>e.kind==='deferred')
     assert.equal(deferred.length,1)
     assert.equal(deferred[0].rpcId,r.inputs[timeline.findIndex(t=>t.id==='pause')].id)
     assert.ok(!r.events.some(e=>e.kind==='input'&&e.rpcId===deferred[0].rpcId))
   }
   assert.equal(r.guidedRequests,r.meter.calls.length)
   assert.equal(r.boundary.length,r.guidedRequests)
   assert.ok(r.boundary.every(x=>x.clean===true&&hex(x.digest)))
   if(arm!=='single'){
     assert.equal(r.events.filter(e=>e.kind==='upgrade').length,1)
     const tasks=new Map(r.events.filter(e=>e.kind==='saved').map(e=>[e.task,e]))
     for(const role of ['worker','acceptance']){
       const task=[...tasks.values()].find(t=>t.role===role)
       assert.ok(task?.mode==='standard'&&task.status==='completed'&&task.report==='PASS'&&task.checks?.some(c=>c[1]===true),'Missing terminal '+role)
     }
     assert.ok(tasks.size===2&&new Set([...tasks.values()].map(t=>t.session)).size===2&&[...tasks.values()].every(t=>t.session&&t.state==='verified'),'Goal not verified')
     assert.ok(r.sandboxChecks?.length===2&&r.sandboxChecks.every(c=>c.code===0&&hex(c.hash)))
   }
   return {...r,quality}
 })
 return digest(results)
}
function privateDir(path){
 const s=lstatSync(path)
 assert.ok(s.isDirectory()&&s.uid===process.getuid()&&!(s.mode&0o077)&&realpathSync(path)===path)
}
export function consume(ledger,spec){
 privateDir(ledger)
 assert.ok(hex(spec.nonce))
 writeFileSync(ledger+'/'+spec.nonce,digest(spec),{flag:'wx',mode:0o600,flush:true})
}
// Test-only envelopes have a separate domain and cannot be used by authorize.
export function verifyEnvelope({keys,endpoint},{operator,user},domain){
 const scope=[domain,sourceId(),pins,model,600,'single-old-todo-once','isolated-task-upgrade-only']
 const spec=authenticated(keys,'operator',scope,operator)
 assert.ok(spec&&hex(spec.nonce)&&spec.endpoint===endpoint&&new URL(endpoint).protocol==='https:')
 assert.equal(authenticated(keys,'user',scope,user)?.approval,digest(spec))
 const q=spec.quote
 tariff(q,Date.now()+2000000)
 assert.ok(typeof q.source==='string'&&q.source.trim()&&Number.isSafeInteger(q.issued)&&q.issued>0&&q.issued<=Date.now()&&q.billing==='tokens-only'&&q.model===model&&Number.isSafeInteger(spec.expires)&&spec.expires>Date.now()+2000000)
 assert.equal(q.rounding,'per-request-micro-ceil')
 assert.ok(q.context>=128000&&q.completion===4096&&q.otherCharges===0&&q.cacheIncluded===true)
 assert.ok(q.armTokens>=q.context+q.completion&&q.totalTokens>=3*q.armTokens&&q.totalMoney>=3*q.armMoney)
 return spec
}
export function authorize(file){
 verifyPins()
 // Never silently replace an installed trust root. No registration via CLI or grant.
 let registry='/etc/pstack-r458.json',system=true
 try{lstatSync(registry)}catch(e){
   if(e.code!=='ENOENT')throw e
   const dir=userInfo().homedir+'/.pstack-r458'
   privateDir(dir)
   registry=dir+'/trust.json'
   system=false
 }
 const s=lstatSync(registry)
 assert.ok(s.isFile()&&s.nlink===1&&s.uid===(system?0:process.getuid())&&!(s.mode&(system?0o022:0o077)))
 const trust=JSON.parse(readFileSync(registry))
 const spec=verifyEnvelope(trust,JSON.parse(readFileSync(file)),'r45.8-close')
 assert.equal(spec.endpoint,'https://tokenapi.deeptimetoken.com/v1/chat/completions')
 assert.ok(['dsh-deeptime','supervisor'].includes(spec.credentialSource))
 const q=spec.quote
 assert.ok(q.currency==='USD'&&q.armTokens<=4000000&&q.totalTokens<=12000000&&q.armMoney<=2000000&&q.totalMoney<=6000000,'Outside the agreed USD or token ceiling')
 checkEvidence(spec)
 assert.ok(hex(spec.review))
 assert.equal(spec.review,digest(readFileSync(spec.reviewPath,'utf8')))
 consume(trust.ledger,spec)
 return spec
}

// Explicit local operator invocation only. Never fall back from a signed run.
export function personalOnce(file,todo=false){
 verifyPins()
 for(const registry of ['/etc/pstack-r458.json',userInfo().homedir+'/.pstack-r458']){
   try{lstatSync(registry);throw Error('Use the registered signed channel')}catch(e){if(e.code!=='ENOENT')throw e}
 }
 const s=lstatSync(file)
 assert.ok(s.isFile()&&s.uid===process.getuid()&&s.nlink===1&&!(s.mode&0o077)&&realpathSync(file)===file)
 const plan=JSON.parse(readFileSync(file))
 const {nativeRoot,nativeDigest:proof,preflight,preflightDigest:fast,faults,faultReport,cli,app,issued}=plan
 const scope={mode:'local-once',series:sourceId(),pins,model,arms:['single','old','todo'],seconds:600,upgrade:'isolated-task-only',armTokens:4000000,totalTokens:12000000,armMoney:2000000,totalMoney:6000000}
 if(todo)Object.assign(scope,{mode:'todo-once',pins:selection(true),arms:['todo'],totalTokens:4000000,totalMoney:2000000,inputs:digest(timeline)})
 assert.deepEqual(plan.scope,scope)
 assert.ok(Number.isSafeInteger(issued)&&issued<=Date.now()&&issued>Date.now()-600000)
 privateDir(nativeRoot)
 assert.ok(/^\/private\/tmp\/r458-[a-zA-Z0-9]+$/.test(nativeRoot))
 const expires=issued+3600000
 // Conservative accounting estimate only. No assertion about provider billing.
 const quote={...scope,input:476600,output:476600,currency:'USD',context:128000,completion:4096,expires,estimate:true}
 const spec={nativeRoot,nativeDigest:proof,preflight,preflightDigest:fast,faults,faultReport,cli,app,profile,quote,expires,
   endpoint:'https://tokenapi.deeptimetoken.com/v1/chat/completions',credentialSource:'dsh-deeptime',nonce:digest(['local-once',proof])}
 checkEvidence(spec,todo)
 consume(nativeRoot,spec)
 return spec
}
function checkEvidence(spec,todo=false){
 assert.equal(spec.nativeDigest,nativeDigest(spec.nativeRoot,todo))
 assert.deepEqual(spec.profile,profile)
 assert.equal(spec.preflightDigest,preflightDigest(spec.preflight,todo))
 assert.equal(spec.faultReport,faultsDigest(spec.faults))
 assert.ok(hex(spec.cli)&&hex(spec.app))
 assert.equal(spec.app,createHash('sha256').update(readFileSync('/Applications/DeepSeek Harness.app/Contents/Resources/app.asar')).digest('hex'))
 assert.equal(spec.cli,digest(readFileSync('/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh','utf8')))
}
