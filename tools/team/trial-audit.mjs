// Offline diagnostics only. Run against trusted local evaluator copies.
// Never import submissions into the host or rewrite telemetry, scores or reviews.
import {readFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {analyze} from './report.mjs'
import {admissions} from './telemetry.mjs'
import {ledger} from './ledger.mjs'
import {throughput} from './metrics.mjs'
const [directory,prefix]=process.argv.slice(2)
if(!directory||!/^\w[\w-]*$/.test(prefix??''))throw Error('Expected trusted V5 copy and run prefix')
const base=resolve(directory)
const load=file=>import(pathToFileURL(join(base,'control',file)).href)
const {probe}=await load('probe.mjs'),{gates}=await load('scenario.mjs')
const read=file=>readFileSync(file,'utf8')
let first
const arms=process.argv[4]??'legacy'
if(!['legacy','AB','ABC'].includes(arms))throw Error('Unknown trial group')
for(const trial of arms==='legacy'?['S','G','CI']:[...arms]){
  const dir=join(base,'runs',prefix+'-'+trial)
  const v=JSON.parse(read(join(dir,'version.json')))
  if(v.trial!==trial||v.arm!=='S'||v.elastic||v.speculation||v.business!==['CI','A','B','C'].includes(trial)||!!v.owner!==['B','C'].includes(trial)||!!v.tiered!==(trial==='C')||
    v.atdd!==v.business||v.workspace!==(trial==='S'?'shared':'git'))throw Error('Unexpected arm')
  const signature=JSON.stringify([v.commit,v.source,v.cli,v.evaluator,v.node,v.model,v.budget,v.seeded,v.mode,v.separateHome])
  first??=signature
  if(first!==signature)throw Error('Unmatched build or budget')
  const result=analyze(dir)
  if(!result.finished)throw Error('Missing end marker')
  const marks=[]
  const trace=read(join(dir,'trace.jsonl')).trim().split('\n').map(JSON.parse)
  for(const gate of gates){
    const event=trace.find(x=>x.type==='gate'&&x.id===gate.id)
    if(!event?.hash||event.error||!/^g\d+$/.test(gate.id))throw Error('Missing snapshot')
    const checks=await probe(join(dir,'snapshots',gate.id),gate.checks)
    if(Object.keys(checks).length!==gate.checks.length)throw Error('Missing checks')
    marks.push({at:event.at,checks})
  }
  const actual=throughput(marks,3600,null)
  const original=result.official?JSON.parse(read(join(dir,'score.json'))).marks:null
  if(original&&marks.some((m,i)=>Object.entries(m.checks).some(([k,v])=>original[i]?.checks[k]!==v)))
    throw Error('Probe differs from archived evaluation')
  const origin=Date.parse(read(join(dir,'started')))
  const archive=result.archive??ledger(join(dir,'private'),origin,origin+3600000)
  const seats=admissions(read(join(dir,'private','events')).trim().split('\n').map(JSON.parse))
  console.log(JSON.stringify({trial,seats,commit:v.commit,official:result.official,invalid:result.invalid,
    snapshotOnly:actual.curve.map(c=>[c.confirmed,c.tested]),retractions:actual.invalidated,
    tokens:result.tokens,archive,diagnosticTokensPerFinal:actual.confirmed?result.tokens/actual.confirmed:null,
    product:result.product,intervention:result.intervention,capacity:result.capacity}))
}
