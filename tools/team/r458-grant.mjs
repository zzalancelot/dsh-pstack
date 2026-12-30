import {createHash} from 'node:crypto'
import {lstatSync,readFileSync,writeFileSync} from 'node:fs'
import {authenticated} from './r-proof.mjs'
import {digest,hex} from './r-business.mjs'
import {tariff,model} from './r458-meter.mjs'
import assert from 'node:assert/strict'
import {sourceId} from './r45-safety.mjs'
import {pins,timeline,verifyPins} from './r45.mjs'
// Independent supervisor artifacts. The signed operator digest is the trust anchor.
export function preflightDigest(root){
 const json=path=>JSON.parse(readFileSync(root+'/'+path+'.json'))
 const manifest=json('manifest')
 assert.equal(manifest.simulation,true)
 const rows=Object.keys(pins).map((arm,i)=>{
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
 return digest(['usage','pending write','heartbeat','unsettled|abort','child exit'].map((pattern,i)=>{
   const row=JSON.parse(readFileSync(paths[i]+'/single/evidence/window.json'))
   assert.ok(row.identity[0]===sourceId()&&row.simulated&&row.aborted&&row.outbound===0)
   assert.match(row.stopReason,new RegExp(pattern,'i'))
   if(i===0||i===3)assert.ok(row.uncertain)
   return row
 }))
}
// External enrollment only. No trust roots, authorization or credential in repo.
export function authorize(file){
 verifyPins()
 const registry='/etc/pstack-r458.json'
 const s=lstatSync(registry)
 assert.ok(s.isFile()&&s.uid===0&&!(s.mode&0o022))
 const {keys,ledger,endpoint}=JSON.parse(readFileSync(registry))
 const {operator,user}=JSON.parse(readFileSync(file))
 const scope=['r45.8',sourceId(),pins,model,600,'single-old-todo-once','isolated-task-upgrade-only']
 const spec=authenticated(keys,'operator',scope,operator)
 assert.ok(spec&&hex(spec.nonce)&&spec.endpoint===endpoint&&new URL(endpoint).protocol==='https:')
 assert.equal(authenticated(keys,'user',scope,user)?.approval,digest(spec))
 assert.equal(spec.preflightDigest,preflightDigest(spec.preflight))
 assert.equal(spec.faultReport,faultsDigest(spec.faults))
 assert.ok(hex(spec.review)&&hex(spec.cli)&&hex(spec.app))
 assert.equal(spec.review,digest(readFileSync(spec.reviewPath,'utf8')))
 assert.equal(spec.app,createHash('sha256').update(readFileSync('/Applications/DeepSeek Harness.app/Contents/Resources/app.asar')).digest('hex'))
 assert.equal(spec.cli,digest(readFileSync('/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh','utf8')))
 const q=spec.quote
 tariff(q,Date.now()+2000000)
 assert.ok(typeof q.source==='string'&&q.source.trim()&&Number.isSafeInteger(q.issued)&&q.issued>0&&q.issued<=Date.now()&&q.billing==='tokens-only'&&q.model===model&&spec.expires>Date.now()+2000000)
 assert.ok(spec.profile.patch.includes('@BROKER@')&&spec.profile.patch.includes('@OBSERVER@')&&spec.profile.patch.includes('@SETTINGS@'))
 const dir=lstatSync(ledger)
 assert.ok(dir.isDirectory()&&dir.uid===process.getuid()&&!(dir.mode&0o077))
 // Consume before any provider traffic, including failures.
 writeFileSync(ledger+'/'+spec.nonce,digest(spec),{flag:'wx',mode:0o600,flush:true})
 return spec
}
