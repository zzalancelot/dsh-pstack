// Offline only. No live path, profile selection, score edits or inferred passes.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync,globSync,mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {isDeepStrictEqual as same} from 'node:util'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {admission} from './r-admission.mjs'
import {probe} from './r-probe.mjs'
import {edition} from './r-edition.mjs'
import {analyze} from './report.mjs'
import {throughput} from './metrics.mjs'

const flags=['integration','reconcile','waits']
export function plan(prefix,stage='r12'){
  if(!['r12','r18','r19','r20','r21','r29','r36','r37'].includes(stage))throw Error('Unknown offline stage')
  const selected=stage==='r12'?flags:[stage]
  assert.match(prefix,/^\w[\w-]*$/)
  return ['S','E','E','S'].map((arm,i)=>({name:prefix+'-'+(i+1),arm,order:i+1,
    flags:arm==='S'?[...selected]:[...selected,'elastic']}))
}

export function hostVariants(option){
  const variants=[[option]]
  if(process.env.TEAM_R_MATRIX==='1')variants.push(...plan('Offline',process.env.TEAM_R_STAGE||'r12').slice(0,2).map(s=>s.flags))
  return variants
}

export function eligibility(a){
  const issues=[]
  const {archive:b,capacity:c,isolation:i}=a
  if(!a.finished||a.official?.valid!==true||a.official.blockers?.length!==0)issues.push('official')
  const {evidence, metering}=a
  if(a.inputs!==28||[a.invalid,a.gateErrors,a.missing,a.duplicates,
    evidence?.unmatchedReceipts,evidence?.unverifiedDispatches,evidence?.ambiguous].some(x=>x!==0))issues.push('trace')
  if(!(b?.sessions>0)||!Number.isSafeInteger(b.tokens)||b.tokens<=0||b.tokens!==a.tokens||
    metering?.tokens!==a.tokens||!(metering.samples>0)||
    [b.unknown,b.seeded,b.unreadable,b.missingEnd,a.usageDelta,metering.invalid,metering.mismatch].some(x=>x!==0))issues.push('usage')
  if([i.externalPathCalls,i.unauditedPaths,i.primaryBusinessCalls,b?.paths?.outsideSucceeded,
      b?.paths?.outsideUnknown,b?.paths?.unresolved].some(x=>x!==0))issues.push('isolation')
  if(c.overLimit!==0||!(c.peakModels>0&&c.peakModels<=4&&c.peakChecks>=0&&c.peakChecks<=2))issues.push('capacity')
  return issues
}

function schema(marks){
  return marks.map(m=>[m.id,Object.keys(m.checks).sort()])
}
export function assess(rows,baseline,reference,builds){
  const issues=[]
  const expected=plan(rows[0]?.name.replace(/-\d+$/,'')??'empty')
  if(rows.length!==4||reference.length!==8)issues.push('incomplete')
  const pinned=Object.entries(baseline.source??{}).filter(([path])=>path.startsWith('tools/'))
  const common=Object.keys(baseline).filter(k=>!['arm','order','elastic','build','commit','source'].includes(k))
  for(const [i,row] of rows.entries()){
    const step=expected[i],v=row.version
    if(!step||row.name!==step.name||step.arm!==v.arm||v.order!==String(step.order)||
       v.elastic!==(step.arm==='E')||!same(v.build,builds[step.arm])||
       !v.commit||v.commit!==rows[0].version.commit||!v.source||!same(v.source,rows[0].version.source)||
       pinned.some(([path,digest])=>v.source[path]!==digest)||common.some(k=>!same(v[k],baseline[k])))issues.push(row.name+' protocol')
    if(!Number.isFinite(row.start)||i&&row.start<rows[i-1].start+3600000)issues.push(row.name+' overlap')
    if(!Number.isSafeInteger(row.tokens)||row.tokens<=0)issues.push(row.name+' usage')
    issues.push(...row.issues.map(reason=>row.name+' '+reason))
    try{
      assert.deepEqual(schema(row.marks),schema(reference))
      for(const [k,mark] of row.marks.entries()){
        const due=reference[k].due??reference[k].at
        if(reference[k].due!==undefined)assert.equal(mark.due,due)
        assert.ok(Number.isFinite(due)&&mark.at>=due&&mark.at-due<=2)
        if(k)assert.ok(mark.at>row.marks[k-1].at)
      }
      assert.equal(row.marks.at(-1).at,3600)
      throughput(row.marks,3600,row.tokens)
    }catch{issues.push(row.name+' snapshots')}
  }
  if(issues.length)return {eligible:false,issues,pairs:[],regressionFree:null}
  const pairs=[[0,1],[3,2]].map(([i,j])=>{
    const a=rows[i],b=rows[j]
    const losses=a.marks.flatMap(({id,checks},k)=>Object.keys(checks)
      .filter(key=>checks[key]&&!b.marks[k].checks[key]).map(check=>({id,check})))
    const stats=[a,b].map(r=>throughput(r.marks,3600,r.tokens))
    return {control:a.name,candidate:b.name,losses,delta:stats[1].confirmed-stats[0].confirmed,
      tokenCost:stats.map(s=>s.tokenCost)}
  })
  return {eligible:true,pairs,regressionFree:pairs.every(p=>!p.losses.length)}
}

const json=file=>JSON.parse(readFileSync(file,'utf8'))
function profile(dir){
  const paths=globSync('private/profiles/*/cordis.patch.yml',{cwd:dir})
  if(paths.length!==1)throw Error('Expected a single isolated launch patch')
  return readFileSync(join(dir,paths[0]),'utf8')
}
export function matchesProfile(original,actual,elastic){
  return original.split('teamElastic: false').length===2 &&
    actual===original.replace('teamElastic: false','teamElastic: '+elastic)
}
function replay(root,name,evaluator,checkFiles=false){
  const dir=join(root,'runs',name)
  const version=json(join(dir,'version.json'))
  const start=Date.parse(readFileSync(join(dir,'started'),'utf8'))
  const original=json(join(dir,'score.json'))
  const {marks}=original
  const trace=evaluator.load(dir)
  const reviewFile=join(dir,'review.json')
  const review=existsSync(reviewFile)?json(reviewFile):{}
  const recomputed=checkFiles?evaluator.score(dir):evaluator.evaluate(trace,marks,review)
  assert.ok(same(JSON.parse(JSON.stringify(recomputed)),original),'Score or review mismatch '+name)
  const gates=trace.filter(e=>e.type==='gate')
  assert.equal(gates.length,marks.length)
  for(const [k,m] of marks.entries()){
    const g=gates[k]
    assert.ok(g.id===m.id&&g.at===m.at&&Number.isFinite(g.due)&&g.at>=g.due&&g.at-g.due<=2,'Clock mismatch')
    m.due=g.due
  }
  const a=analyze(dir)
  const issues=eligibility(a)
  if(!matchesProfile(profile(join(root,'runs','M11-R')),profile(dir),version.elastic))issues.push('profile')
  const {wallByReason,blockedTaskMs,wallMs}=a.backlog
  const summary={name,issues,valid:a.official.valid,blockers:a.official.blockers,
    snapshots:a.business.curve.map(m=>m.confirmed),verified:a.product.verified,invalidated:a.product.invalidated,
    archivedTokens:a.archive.tokens,unknown:a.archive.unknown,capacity:a.capacity,
    reviewPresent:existsSync(reviewFile),evidence:a.evidence,metering:a.metering,usageGaps:a.archive.gaps,
    isolation:a.isolation,paths:a.archive.paths,scope:a.archive.scope,
    usageStatus:a.archive.unknown||issues.includes('usage')?'unknown':'reconciled',
    inputs:a.inputs,receipts:a.accepted,withoutReceipt:a.missing,duplicates:a.duplicates,
    states:a.goals,retractedChecks:a.business.invalidated,usageDelta:a.usageDelta,
    parked:a.tasks.parked??0,wallByReason,blockedTaskMs,wallMs}
  return {name,start,version,marks,tokens:a.archive.tokens,issues,summary}
}

async function main(root,prefix,mode='check',stage='r12'){
  if(!root||!prefix||!['check','admit','review'].includes(mode))throw Error('V5_COPY PREFIX [check|admit|review] [stage]')
  const steps=plan(prefix,stage)
  const temp=mkdtempSync(join(tmpdir(),'r12-'))
  try{
    const env={...process.env,TMPDIR:temp,TEMP:temp,TMP:temp}
    delete env.TEAM_LIVE
    delete env.TEAM_PROFILE
    const run=(file,...args)=>execFileSync(process.execPath,['tools/team/'+file+'.mjs',root,...args],{env})
    const builds={},probes=[]
    const strict=Number(stage.slice(1))>=19
    if(mode==='admit'&&!strict)throw Error('Admission requires R19 or later')
    if(mode==='review')run('r-baseline',join(temp,'baseline'))
    for(const step of steps){
      const {name,arm,flags}=step
      if(mode!=='review'){
        run('r-trial',name,'check',...flags)
        assert.ok(!existsSync(join(root,'runs',name)))
      }
      const build=edition('.',join(temp,name),flags)
      if(strict&&!builds[arm])probes.push(await probe(join(temp,name),arm,stage==='r29'))
      if(builds[arm])assert.deepEqual(build,builds[arm])
      builds[arm]=build
      step.fingerprint=createHash('sha256').update(JSON.stringify(build)).digest('hex')
    }
    assert.notDeepEqual(builds.S.changes,builds.E.changes)
    const history=['M11-R','RepeatR-1','RepeatR-2','RepeatR-3','TrialR-recovery','TrialR-elastic','TrialR-fresh','TrialR-all']
    // The baseline checks above pin the evaluator before loading it.
    const evaluator=await import(pathToFileURL(join(root,'control/score.mjs')))
    const historic=history.map(name=>replay(root,name,evaluator))
    const {version,marks}=historic[0]
    assert.equal(marks.length,8)
    for(const row of historic){
      assert.deepEqual(schema(row.marks),schema(marks))
      assert.deepEqual(row.marks.map(m=>m.due),marks.map(m=>m.due))
      assert.deepEqual(row.version.evaluator,version.evaluator)
      assert.ok(!row.issues.includes('profile'),'Unexpected launch patch for '+row.name)
    }
    const report={mode,stage,steps,historical:historic.map(r=>r.summary),comparison:null}
    if(mode==='review'){
      // Existing verifier re-exports and compares every file, not just version.json.
      run('r-acceptance',...steps.map(step=>step.name))
      const rows=steps.map(step=>replay(root,step.name,evaluator,true))
      report.runs=rows.map(r=>r.summary)
      report.comparison=assess(rows,version,marks,builds)
      if(!report.comparison.eligible||!report.comparison.regressionFree)process.exitCode=1
    }
    if(strict){
      report.admission=admission(report.runs??report.historical,probes)
      if(probes.some(p=>!p.passed))process.exitCode=1
      if(!process.exitCode&&mode!=='check'&&!report.admission.ready)process.exitCode=2
    }
    console.log(JSON.stringify(report,null,2))
  }finally{rmSync(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main(...process.argv.slice(2))
