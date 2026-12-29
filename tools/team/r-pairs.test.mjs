import test from 'node:test'
import assert from 'node:assert/strict'
import {plan,assess,eligibility,matchesProfile} from './r-pairs.mjs'

const marks=Array.from({length:8},(_,i)=>({id:'m'+i,at:450*(i+1),checks:{left:true,right:false,side:false}}))
const baseline={source:{'tools/demo':'pinned'},model:'sample',cli:'local',evaluator:{probe:'abc'},budget:'equal',workspace:'shared'}
const builds={S:{flags:['integration','reconcile','waits']},E:{flags:['integration','reconcile','waits','elastic']}}
function replay(){
 return plan('Dry').map(({name,order,arm})=>({
   name,start:order*3600000,issues:[],tokens:100,
   version:{...baseline,build:builds[arm],elastic:arm==='E',arm,order:String(order),source:{...baseline.source},commit:'same'},
   marks:marks.map(m=>({...m,checks:{...m.checks,right:arm==='E'}}))
 }))
}
const review=rows=>assess(rows,baseline,marks,builds)
test('R12 ABBA pairs compare within periods and retain every named check',()=>{
 const rows=replay()
 assert.deepEqual(rows.map(r=>r.version.arm),['S','E','E','S'])
 const {pairs,eligible}=review(rows)
 assert.ok(eligible)
 assert.deepEqual(pairs.map(p=>[p.control,p.candidate,p.delta,p.tokenCost]),[
   ['Dry-1','Dry-2',1,[100,50]],['Dry-4','Dry-3',1,[100,50]]])
 rows[2].marks[3].checks={left:false,right:true,side:true}
 assert.deepEqual(review(rows).pairs[1].losses,[{id:'m3',check:'left'}])
 assert.equal(review(rows).regressionFree,false)
 rows[3].marks.at(-1).checks.left=false
 assert.equal(review(rows).pairs[1].tokenCost[0],null)
})
test('R12 rejects incomplete and incomparable blocks before computing effects',()=>{
 for(const mutate of [
   r=>r.pop(),r=>r.reverse(),r=>r.forEach(x=>x.version.source['tools/demo']='drift'),r=>r[1].start--,r=>r[1].version.order='4',
   r=>r[2].issues.push('invalid'),r=>r[0].version.cli='other',r=>r[3].version.commit='other',
   r=>r[2].version.build=builds.S,r=>r[1].version.arm='S',r=>r[3].marks.pop(),
   r=>delete r[1].marks[0].checks.left,r=>r[0].marks[1].checks.left=1,
   r=>r[1].marks[7].at=3599,r=>r[0].marks[1].at=1,r=>r[3].tokens=0
 ]){
   const rows=replay()
   mutate(rows)
   assert.equal(review(rows).eligible,false)
   assert.deepEqual(review(rows).pairs,[])
 }
 assert.throws(()=>plan('../path'))
})
test('R12 official, audit, capacity and metering failures each independently veto a run',()=>{
 const good={finished:true,evidence:{unmatchedReceipts:0,unverifiedDispatches:0,ambiguous:0},
  metering:{samples:1,tokens:90,mismatch:0,invalid:0},official:{valid:true,blockers:[]},inputs:28,missing:0,duplicates:0,
  invalid:0,gateErrors:0,usageDelta:0,tokens:90,capacity:{overLimit:0,peakModels:4,peakChecks:2},
  archive:{tokens:90,sessions:1,unknown:0,seeded:0,unreadable:0,missingEnd:0,paths:{outsideSucceeded:0,outsideUnknown:0,unresolved:0}},
  isolation:{externalPathCalls:0,primaryBusinessCalls:0,unauditedPaths:0}}
 assert.deepEqual(eligibility(good),[])
 for(const [section,change] of [
  ['evidence',{ambiguous:1}],['evidence',{unmatchedReceipts:1}],['evidence',{unverifiedDispatches:1}],
  ['metering',{mismatch:1}],['metering',{tokens:89}],['metering',{invalid:1}],['',{missing:1}],
  ['official',{valid:false}],['official',{blockers:['manual']}],['archive',{unknown:1}],
  ['archive',{sessions:0}],['archive',{tokens:89}],['archive',{paths:{unresolved:1}}],
  ['isolation',{unauditedPaths:1}],['capacity',{overLimit:1}],['capacity',{peakChecks:3}],
  ['',{duplicates:1}],['',{inputs:27}],['',{gateErrors:1}],['',{finished:false}]
 ]){
   const row=structuredClone(good)
   Object.assign(section?row[section]:row,change)
   assert.ok(eligibility(row).length)
 }
})

test('R12 only permits the scheduled pool toggle in the launch patch',()=>{
 const fixed='teamElastic: false\nteamModels: 4'
 const elastic=fixed.replace('false','true')
 assert.ok(matchesProfile(fixed,fixed,false))
 assert.ok(matchesProfile(fixed,elastic,true))
 assert.equal(matchesProfile(fixed,fixed,true),false)
 assert.equal(matchesProfile(fixed,elastic.replace('4','8'),true),false)
 assert.equal(matchesProfile('','',true),false)
})

test('R12 rejects collapsed windows and accepts bounded sampling jitter',()=>{
 const rows=replay()
 rows[2].marks[1].at+=0.12
 assert.equal(review(rows).eligible,true)
 for(const m of rows[2].marks)m.at=3600
 assert.equal(review(rows).eligible,false)
})

test('R18 preflight activates the complete staged runtime in both arms',()=>{
 const stages=plan('Combined','r18')
 assert.deepEqual(stages.map(x=>x.flags),[['r18'],['r18','elastic'],['r18','elastic'],['r18']])
 assert.throws(()=>plan('Combined','live'))
})
