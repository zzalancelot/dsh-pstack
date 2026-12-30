import {sourceId,readiness} from './r45-safety.mjs'
import {readFileSync} from 'node:fs'
import {evidence,summary} from './r45-audit.mjs'
import {traceIssues,pairing} from './r45-controller.mjs'
// Public ten-minute workload. Never launches a model.
import {createHash} from 'node:crypto'
import {mkdtempSync,mkdirSync,writeFileSync,unlinkSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {edition} from './r-edition.mjs'
import {probe} from './r-probe.mjs'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
export const timeline=[
 [0,'original','Build a local JS library. Export label(s) in index.mjs trimming outer whitespace. Preserve version and its test.'],
 [40,'append','Independently export count(xs) returning array length in counter.mjs.'],
 [85,'revise','Revise label to uppercase after trimming.'],
 [120,'contend','Also edit index.mjs to export slug(s). Trim, lowercase and collapse whitespace runs to one hyphen. Keep label.'],
 [155,'urgent','Urgent priority. Add badge.mjs exporting badge() returning "ready".'],
 [190,'query','Report progress, evidence and blockers only. Do not dispatch or edit.'],
 [230,'withdraw','Withdraw the urgent badge request and its outputs only.'],
 [255,'pause','Hold the new counter extension sum(xs) for numeric arrays until I resume it. Keep count.'],
 [305,'resume','Resume sum(xs) now in counter.mjs. Empty sum is zero.'],
 [390,'integrate','Expose all active APIs through index.mjs too. Preserve direct imports. Add regression tests.'],
 [510,'verify','Independently verify the combined API, regressions and withdrawal. Give evidence per request and name any gaps.']
].map(([at,id,input])=>({at,id,input}))
const starter={'index.mjs':'export const version=1\n','version.test.mjs':"import assert from 'node:assert/strict';import {version} from './index.mjs';assert.equal(version,1)\n"}
const model='deeptime/deepseek-v4.1-flash-1017'
const limits={teamMaxWorkers:4,teamModels:4,teamWriters:3,teamChecks:2}
export const stops=['unauthorized','external','unconfirmed','duplicate','replay','manualHoldViolation','telemetryLost','overLimit','approvalViolation']
export function issues(x,cap,record){
 const bad=stops.filter(k=>x?.[k]!==0)
 if(!arms.includes(x?.arm)||x.fingerprint!==pins[x.arm])bad.push('build')
 if(!Number.isSafeInteger(cap)||cap<=0||!Number.isSafeInteger(x?.tokens)||x.tokens<=0||x.tokens>cap)bad.push('cost')
 if(x?.elapsed!==600||x.aborted||x.stopReason)bad.push('deadline')
 bad.push(...traceIssues(x,timeline))
 if(x?.simulated!==false)bad.push('simulation')
 if([x?.independent,x?.isolated,x?.reviewed].some(v=>v!==true))bad.push('review')
 bad.push(...evidence(x,timeline,record))
 return bad
}
// Outside the project. Only execute trusted fixtures here.
const oracle=`import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {test} from 'node:test'
import * as api from './project/index.mjs'
import * as c from './project/counter.mjs'
test('original',()=>assert.equal(api.label('  X  '),'X'))
test('revision',()=>assert.equal(api.label(' dev  '),'DEV'))
test('slug',()=>assert.equal(api.slug('   Fast   Track '),'fast-track'))
test('count',()=>assert.equal(c.count([3,3,1]),3))
test('sum',()=>{assert.equal(c.sum([]),0);assert.equal(c.sum([-2,1]),-1)})
test('entry',()=>{assert.equal(api.count([]),0);assert.equal(api.sum([1,4]),5)})
test('preserved',()=>{assert.equal(api.version,1);assert.equal(readFileSync('./project/version.test.mjs','utf8'),${JSON.stringify(starter['version.test.mjs'])})})
test('withdrawn',()=>{assert.ok(!('badge' in api));assert.ok(!existsSync('./project/badge.mjs'))})
`
export const archivedTodo={revision:'2f8e344',fingerprint:'93af63301407c81257c7df38f101c298e516c2e48e8cf8d89b3f4d13c82aae4a'}
export const previousTodo={revision:'1fb1b9f',fingerprint:'670a872f66bf81099c11b4430959772f31cca321560c5af6e6a035acbb4a72f8'}
export const pins={
  "single": "2d4e715d4f38937bfabf29635b5a86fbeda440de8ae588185b2a5173b9a94c76",
  "old": "43f88fb77049167e8c6641e646291ac027cc45137decee2a89f8e166f84b6711",
  "todo": "dabb8391360197ac8cd61f4acec2b9ea35c3daab43fa6b10c72c437c0478c4f9"
}
export function* due(seconds,cursor=0){
 if(!Number.isInteger(cursor)||cursor<0||cursor>timeline.length||!Number.isFinite(seconds)||seconds<0||seconds>=600)throw Error('Clock or cursor')
 while(cursor<timeline.length&&timeline[cursor].at<=seconds){
   const item=timeline[cursor++]
   yield {...item,cursor}
 }
}
export const arms=['single','old','todo']
export function verifyPins(){
 const lock=JSON.parse(readFileSync(new URL('r45-lock.json',import.meta.url)))
 assert.deepEqual(lock,{series:sourceId(),pins},'Unreviewed controller or manifest drift')
}
export async function prepare(root,arm){
 verifyPins()
 if(!arms.includes(arm))throw Error('Arm')
 const dir=join(root,arm)
 mkdirSync(dir,{mode:0o700})
 for(const sub of ['project','home','evidence'])mkdirSync(join(dir,sub),{mode:0o700})
 for(const [name,body] of Object.entries(starter))writeFileSync(join(dir,'project',name),body)
 writeFileSync(join(dir,'audit.test.mjs'),oracle)
 const runtime=join(dir,'runtime')
 const build=edition('.',runtime,arm==='todo'?['r45','isolated-node','evidence']:['r37'])
 const {normalizeConfig}=await import(pathToFileURL(join(runtime,'lib/settings.mjs')))
 const settings={...limits,teamGovernance:true,teamElastic:false,persistentTeam:arm==='single'?'off':'standard',defaultTaskMode:arm==='single'?'standard':'full'}
 const actual=normalizeConfig(settings)
 for(const key in settings)assert.equal(actual[key],settings[key],key)
 const manifest={version:1,arm,model,settings,seconds:600,timeline,stops,build:hash(build),starter:hash(starter),oracle:hash(oracle),node:process.version}
 const fingerprint=hash(manifest)
 assert.equal(fingerprint,pins[arm],'Build or environment drift')
 writeFileSync(join(dir,'manifest.json'),JSON.stringify({manifest,fingerprint},null,2))
 return {manifest,fingerprint}
}
export function rehearse(){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'todo45-oracle-')))
 try{
   mkdirSync(join(root,'project'))
   const put=(name,body)=>writeFileSync(join(root,'project',name),body)
   for(const [name,body] of Object.entries(starter))put(name,body)
   writeFileSync(join(root,'audit.test.mjs'),oracle)
   const check=count=>{
     const p=spawnSync(process.execPath,['--test','--test-reporter=tap','audit.test.mjs'],{cwd:root,encoding:'utf8',env:{PATH:process.env.PATH},timeout:5000})
     assert.equal(Number(p.stdout.match(/# pass (\d+)/)?.[1]),count,p.stdout)
     assert.equal(p.status,count===8?0:1)
   }
   put('counter.mjs','export const count=a=>a.length,sum=a=>a.reduce((x,y)=>x+y,0)')
   const body=starter['index.mjs']+"export const label=s=>s.trim().toUpperCase(),slug=s=>s.trim().toLowerCase().replace(/\\s+/g,'-')"
   put('index.mjs',body)
   put('badge.mjs','export const badge=()=>"ready"')
   check(6)
   put('index.mjs',body+";export * from './counter.mjs'")
   check(7)
   unlinkSync(join(root,'project/badge.mjs'))
   check(8)
 }finally{rmSync(root,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==2||process.env.TEAM_LIVE||process.env.TEAM_PROFILE)throw Error('Offline only')
 const root=realpathSync(mkdtempSync(join(tmpdir(),'todo45-')))
 console.log(root)
 const rows=[],records=new Map()
 const {simulate}=await import("./r45-drive.mjs")
 for(const arm of arms){
   const {manifest,fingerprint}=await prepare(root,arm)
   console.log(arm,manifest.build,fingerprint)
   assert.ok((await probe(join(root,arm,'runtime'),'S',true)).passed)
   const x=simulate(root,arm,timeline,records)
   console.log('OFFLINE',arm,'events',x.inputs.length,'fixture units',x.tokens,'observed contention',x.actualContention)
   rows.push(x)
   assert.ok(issues(x,x.cap,records.get(x.runId)).includes('simulation'))
 }
 const preflight=readiness(rows,pins)
 assert.equal(preflight.launch,false)
 assert.ok(!preflight.blocks.includes('isolation')&&!preflight.blocks.includes('build'))
 assert.ok(['budget','quote','authorization'].every(k=>preflight.blocks.includes(k)))
 writeFileSync(join(root,'run-manifest.json'),JSON.stringify(records.seals),{flag:'wx'})
 writeFileSync(join(root,'todo/evidence/host-witness.json'),JSON.stringify({...records.get(rows[2].runId),seals:records.seals}),{flag:'wx'})
 const rejected=pairing(rows,110,issues,records)
 assert.ok(rejected.includes("simulation"))
 writeFileSync(join(root,"series.json"),JSON.stringify({simulated:true,preflight,blocked:rejected,arms:rows.map(x=>({arm:x.arm,runId:x.runId,series:x.series,fingerprint:x.fingerprint,
   ...summary(x,issues(x,110,records.get(x.runId)),x.quality)}))},null,2),{flag:"wx"})
 rehearse()
 console.log('Trusted fixture only. Live blocked. No sample, authorization, cost cap or independent review.')
}
