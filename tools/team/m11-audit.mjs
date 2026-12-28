import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {analyze} from './report.mjs'
import {readRun,summary} from './gardener.mjs'
import {admissions} from './telemetry.mjs'
import {builds} from './versions.mjs'
let signature
for(const dir of process.argv.slice(2)){
 const read=f=>readFileSync(join(dir,f),'utf8')
 const v=JSON.parse(read('version.json'))
 if(!v.build.commit.startsWith(builds[v.variant])||v.budget!=='equal'||v.owner!==(v.variant!=='R')||v.workspace!==(v.variant==='R'?'shared':'git'))throw Error('Variant mismatch')
 const key=JSON.stringify([v.source,v.evaluator,v.node,v.cli,v.model,v.budget])
 signature??=key
 if(signature!==key)throw Error('Unmatched harness')
 const events=read('private/events').trim().split('\n').map(JSON.parse)
 const a=analyze(dir),rows=readRun(dir),s=summary(rows)
 const first=events.find(e=>e.kind==='saved'&&e.state==='verified')
 const tools=events.filter(e=>e.kind==='tool')
 const marks=a.business?.curve
 console.log(JSON.stringify({variant:v.variant,finished:a.finished,valid:a.official?.valid,blockers:a.official?.blockers,invalid:a.invalid,
  final:marks?.at(-1)?.confirmed,firstPass:marks?.find(m=>m.confirmed)?.at,
  firstVerified:first?(first.at-Date.parse(read('started')))/1000:null,tools:tools.length,
  primary:[...new Set(tools.filter(e=>e.primary).map(e=>e.name))],seats:admissions(events),capacity:a.capacity,
  current:s.current,registered:s.registered,omitted:s.omitted,locked:s.locked,linked:s.linked,early:s.early,missing:s.incomplete,access:s.access,
  scopeOmissions:rows.filter(r=>r.linked&&r.missing).length,protocol:rows.filter(r=>['protocol','case-access'].includes(r.kind)).length,
  downstream:s.downstream,intervention:a.intervention,archive:a.archive,usageDelta:a.usageDelta,
  cost:a.business?.tokenCost,withdrawn:a.business?.invalidated,product:a.product}))
}
