import {inspect,prepare,qualify} from './r-round.mjs'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const [root,out]=process.argv.slice(2)
if(!out||process.env.TEAM_PROFILE||process.env.TEAM_LIVE)throw Error('Offline only')
const {spec,probes}=await prepare(root,'R24Dry')
assert.ok(probes.S&&probes.E)
const history=[]
for(const name of ['M11-R','RepeatR-1','RepeatR-2','RepeatR-3','TrialR-recovery','TrialR-elastic','TrialR-fresh','TrialR-all']){
 const p=await inspect(root,name)
 const result=qualify(spec,p,{},{})
 assert.ok(!result.eligible&&result.issues.includes('version')&&result.cost.tokens===null)
 history.push({name,inputs:p.rows.length,archived:p.archive.tokens,gaps:p.archive.gaps,
  calls:p.calls.length,matched:p.rows.filter(r=>r.actions.some(a=>a.kind==='business'&&a.success)).length,
  original:result.original.valid,confirmed:result.confirmed,eligible:result.eligible})
}
const steps=spec.steps.map(s=>({...s,fingerprint:s.build}))
writeFileSync(join(out,'preflight.json'),JSON.stringify({steps,probes,history},null,2),{flag:'wx',mode:0o600})
