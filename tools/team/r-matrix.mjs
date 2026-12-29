// Run as an isolated lane of r8-check --r21. No profile or launch option.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {edition} from './r-edition.mjs'
import {boundaries,replayIntake} from './r-history.mjs'
import {comparePool} from './r-elastic-replay.mjs'

const [root,out,stage='r21']=process.argv.slice(2)
assert.ok(['r21','r29'].includes(stage))
if(!out||process.env.TEAM_LIVE||process.env.TEAM_PROFILE)throw Error('Expected offline archive and fresh output')
const save=(name,object)=>writeFileSync(join(out,name+'.json'),JSON.stringify(object,null,2),{flag:'wx',mode:0o600})
const report=JSON.parse(execFileSync(process.execPath,['tools/team/r-pairs.mjs',root,stage.toUpperCase()+'Dry','check',stage],
  {timeout:90000,encoding:'utf8'}))
save('preflight',report)
const {historical,steps,admission}=report
assert.equal(historical.length,8)
assert.ok(historical.every(r=>r.snapshots.length===8&&!r.valid))
assert.equal(admission.ready,false)
assert.deepEqual(steps.map(s=>s.arm),['S','E','E','S'])
assert.equal(admission.probes.filter(p=>p.passed).length,2)
const sum=f=>historical.reduce((n,r)=>n+f(r),0)
const records=boundaries(root,historical)
const {cases}=records
assert.equal(cases.length,sum(r=>r.evidence.counts.truncated))
assert.ok(cases.length>0)
const archive={rounds:historical.length,snapshots:sum(r=>r.snapshots.length),inputs:sum(r=>r.inputs),
  actions:Object.fromEntries(['business','control','query','other'].map(k=>[k,sum(r=>r.evidence.actions[k])])),
  missingReceipts:sum(r=>r.withoutReceipt),knownTokens:sum(r=>r.archivedTokens),
  unknown:sum(r=>r.unknown),aborted:sum(r=>r.usageGaps.aborted),usageSamples:sum(r=>r.metering.samples)}
assert.equal(archive.unknown,archive.aborted)
assert.equal(archive.actions.business+archive.missingReceipts,archive.inputs)
const intake={}
const dir=mkdtempSync(join(tmpdir(),'r21-archive-'))
try{
 for(const {arm,flags,fingerprint} of steps.slice(0,2)){
   const runtime=join(dir,arm)
   const build=edition('.',runtime,flags)
   assert.equal(createHash('sha256').update(JSON.stringify(build)).digest('hex'),fingerprint)
   intake[arm]=await replayIntake(await import(pathToFileURL(join(runtime,'lib/r-intake.mjs'))),records)
 }
 if(stage==='r29'){
   const {deliveryReplay}=await import('./r29-replay.mjs')
   const s=await deliveryReplay(root,join(dir,'S'))
   assert.deepEqual(s,await deliveryReplay(root,join(dir,'E')))
   save('delivery',s)
 }
 assert.deepEqual(intake.S,intake.E)
 const {queued,review}=intake.S.simulatedRestart
 assert.equal(queued+review,cases.length)
 assert.ok(review>0)
}finally{rmSync(dir,{recursive:true,force:true})}
const simulatedPools=await comparePool(stage)
for(const {fixed,elastic} of Object.values(simulatedPools)){
 assert.ok(elastic.peakWriters<=3&&elastic.peakChecks<=2&&elastic.retained>=fixed.retained)
}
save('matrix',{archive,intake,simulatedPools,admission})
console.log('Historical evidence and simulated recovery',archive,intake)
