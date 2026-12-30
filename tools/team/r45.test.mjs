import {mkdtempSync,mkdirSync,symlinkSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import test from 'node:test'
import assert from 'node:assert/strict'
import {drive,receipt,pairing} from './r45-controller.mjs'
import {timeline,due,issues,stops,rehearse,pins} from './r45.mjs'
test('ten minute virtual clock emits each input exactly once',()=>{
 let cursor=0
 const seen=[]
 for(let now=0;now<600;now++){
   for(const event of due(now,cursor)){
     assert.equal(event.at,now)
     seen.push(event.id)
     cursor=event.cursor
   }
 }
 assert.deepEqual(seen,timeline.map(x=>x.id))
 assert.throws(()=>[...due(600)])
})
test('synthetic stop gates do not issue an approval',t=>{
 const row={arm:'todo',runId:'unit',series:'unit',simulated:false,
    fingerprint:pins.todo,elapsed:600,tokens:11,isolated:true,independent:true,reviewed:true,actualContention:false,
    inputs:timeline.map(({id,at})=>({id,at,sent:at,received:at+1,usage:1,outcome:id,intentVerified:true})),...Object.fromEntries(stops.map(k=>[k,0]))}
 row.inputs.forEach((r,i)=>r.receipt=receipt(row,timeline[i],r))
 assert.deepEqual(issues(row,12),[])
 assert.ok(issues({...row,actualContention:true},12).includes('contention'))
 assert.ok(issues({...row,elapsed:1},12).includes('clock'))
 assert.ok(issues({...row,inputs:row.inputs.map(t=>({...t,receipt:'same'}))},12).includes('duplicate-receipt'))
 for(const prop of ['sent','received','usage','receipt','id','outcome']){
   const changed=structuredClone(row)
   changed.inputs[1][prop]=changed.inputs[0][prop]===1?42:changed.inputs[0][prop]
   assert.ok(issues(changed,12).length)
 }
 const dir=mkdtempSync(join(tmpdir(),'audit45-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const folder=k=>{const path=join(dir,k);mkdirSync(path);return path}
 const trio=Object.keys(pins).map(arm=>{
   const r={...structuredClone(row),arm,fingerprint:pins[arm],series:'case',cap:12,runId:arm,home:folder(arm+'home'),project:folder(arm+'project')}
   r.inputs.forEach((item,i)=>item.receipt=receipt(r,timeline[i],item))
   return r
 })
 assert.deepEqual(pairing(trio,12,issues),[])
 const link=join(dir,'alias')
 symlinkSync(trio[0].project,link)
 const nested=join(trio[0].home,'nested')
 mkdirSync(nested)
 for(const path of [trio[0].project+'/./',trio[0].home,trio[2].home,link,nested,dir,join(dir,'missing')]){
   const copy=structuredClone(trio)
   copy[2].project=path
   assert.ok(pairing(copy,12,issues).includes('directory'))
 }
 trio[1].elapsed=1
 assert.ok(pairing(trio,12,issues).includes('clock'))
 for(const k of stops)for(const v of [1,undefined])assert.ok(issues({...row,[k]:v},12).includes(k))
 for(const change of [{tokens:null},{elapsed:601},{inputs:[]},{arm:'old'},{isolated:false},{reviewed:false},{tokens:13}])assert.ok(issues({...row,...change},12).length)
 assert.ok(issues(row).includes('cost'))
 assert.ok(issues().length)
})
test('controller stops before unfunded dispatch and immediately on faults',async()=>{
 const attempt=async(cap,fault={})=>{
   let now=0,calls=0
   const deliver=async()=>{
     calls++
     return {outcome:'test',usage:1,checked:true,health:Object.fromEntries(stops.map(k=>[k,0])),...fault}
   }
   await assert.rejects(drive({arm:'todo',fingerprint:pins.todo,series:'test',cap,clock:{now:()=>now,until:async n=>{now=n}},deliver,timeline,stops,estimate:()=>1}))
   return calls
 }
 assert.equal(await attempt(2),2)
 assert.equal(await attempt(null),0)
 for(const fault of [{usage:null},{usage:2},{health:{}},{checked:false},{health:{...Object.fromEntries(stops.map(k=>[k,0])),replay:1}}])
   assert.equal(await attempt(100,fault),1)
})
test('trusted local oracle rejects missing wiring and stale withdrawn files',rehearse)

// A real host event stream and separate witness, still a simulation.
// The positive check tests evidence structure, never live eligibility.
test('host arbitration is bound to the original event and independent witness',async t=>{
 const {prepare}=await import('./r45.mjs')
 const {simulate}=await import('./r45-drive.mjs')
 const {summary}=await import('./r45-audit.mjs')
 const root=mkdtempSync(join(tmpdir(),'proof45-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const records=new Map()
 await prepare(root,'todo')
 const x=simulate(root,'todo',timeline,records)
 const record=records.get(x.runId)
 const check=r=>issues(r,110,record)
 assert.deepEqual(check(x),['simulation','review'])
 assert.equal(summary(x,check(x)).handling,'confirmed')
 for(const change of [
   r=>r.overlap.file='unrelated.txt',
   r=>Object.assign(r.overlap,{held:570,queued:571,released:572,resumed:573}),
   r=>r.overlap.writer='foreign',
   r=>r.events.find(e=>e.kind==='contention').wait.agent='foreign',
   r=>r.actualContention=false,
   r=>r.runId='prior',
   r=>r.inputs[3].receipt=r.inputs[0].receipt,
   r=>r.snapshots[3].events=[]
 ]){
   const r=structuredClone(x);change(r)
   assert.ok(check(r).includes('contention'))
 }
 assert.ok(check({...x,assist:null}).includes('assist'))
 assert.ok(issues(x,110).includes('contention'))
 const forged=structuredClone(x)
 forged.overlap.held+=0.00001
 assert.ok(check(forged).includes('contention'))
})
