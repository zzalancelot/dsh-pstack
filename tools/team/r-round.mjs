import assert from 'node:assert/strict'
import {readdirSync,lstatSync,readlinkSync,readFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {edition} from './r-edition.mjs'
import {probe} from './r-probe.mjs'
import {plan} from './r-pairs.mjs'
import {digest} from './r-business.mjs'
import {proposal} from './r-gate.mjs'
import {collect} from './r-proof.mjs'
import {review} from './r-review.mjs'
import {analyze} from './report.mjs'
import {throughput} from './metrics.mjs'
const read=f=>readFileSync(f,'utf8')
const json=f=>JSON.parse(read(f))
const hash=f=>createHash('sha256').update(readFileSync(f)).digest('hex')
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim()
const common=v=>Object.fromEntries(['variant','budget','trial','business','atdd','owner','tiered','workspace','seeded','speculation','model','node','evaluator','cli','mode','separateHome','automatic'].map(k=>[k,v[k]]))
export async function prepare(root,prefix,items=[],fresh=true){
 const original=json(join(root,'runs/M11-R/version.json'))
 assert.equal(digest(original.evaluator),'19f2fa2b0c9757e259d54551a1338fa441da9000592e7b58bdc179cd14a5ea90')
 for(const [file,h] of Object.entries(original.evaluator))assert.equal(hash(join(root,file)),h)
 assert.equal(original.model,'deepseek-v4.1-flash-1017')
 assert.equal(original.node,process.version)
 assert.equal(original.cli,hash('/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'))
 const source=Object.fromEntries(Object.keys(original.source).map(file=>{
   assert.match(file,/^(tools\/team|lib)\/[\w-]+\.mjs$/)
   return [file,hash(file)]
 }))
 const env={common:common(original),source}
 const builds={},probes={},tmp=mkdtempSync(join(tmpdir(),'r22-'))
 try{
   for(const s of plan(prefix,'r21')){
     if(fresh)assert.ok(!existsSync(join(root,'runs',s.name)),'Run name occupied')
     if(builds[s.arm])continue
     const dest=join(tmp,s.arm)
     builds[s.arm]=digest(edition('.',dest,s.flags))
     if(fresh)probes[s.arm]=(await probe(dest,s.arm)).passed
   }
 }finally{rmSync(tmp,{recursive:true,force:true})}
 return {spec:proposal(prefix,git('rev-parse','HEAD'),builds,digest(env),items),probes,clean:!git('status','--porcelain')}
}
function tree(root){
 const rows=[]
 for(const name of readdirSync(root,{recursive:true}).sort()){
   const f=join(root,name),st=lstatSync(f)
   if(st.isDirectory())continue
   assert.ok(st.isSymbolicLink()||st.isFile())
   rows.push([name,st.mode&0o100,st.isSymbolicLink()?digest(readlinkSync(f)):hash(f)])
 }
 return digest(rows)
}
export async function inspect(root,name){
 assert.match(name,/^\w[\w-]*$/)
 const dir=join(root,'runs',name),file=n=>join(dir,n)
 assert.ok(existsSync(file('finished')))
 const lines=n=>read(file(n)).trim().split('\n').map(JSON.parse)
 const start=Date.parse(read(file('started'))),v=json(file('version.json'))
 const trace=lines('trace.jsonl'),score=json(file('score.json')),marks=score.marks
 assert.equal(digest(v.evaluator),'19f2fa2b0c9757e259d54551a1338fa441da9000592e7b58bdc179cd14a5ea90')
 for(const [path,h] of Object.entries(v.evaluator))assert.equal(hash(join(root,path)),h)
 const tmp=mkdtempSync(join(tmpdir(),'r-audit-'))
 try{
   const dest=join(tmp,'runtime')
   const build=edition('.',dest,v.build.flags??[])
   if(v.build.flags)assert.deepEqual(build,v.build)
   assert.equal(tree(dest),tree(file('runtime')))
 }finally{rmSync(tmp,{recursive:true,force:true})}
 assert.equal(readdirSync(file('snapshots')).length,8)
 const evaluator=await import(pathToFileURL(resolve(root,'control/score.mjs')))
 assert.deepEqual(JSON.parse(JSON.stringify(evaluator.evaluate(trace,marks,existsSync(file('review.json'))?json(file('review.json')):{}))),score)
 const gates=trace.filter(e=>e.type==='gate')
 assert.equal(gates.length,8)
 assert.equal(marks.length,8)
 for(const [i,m] of marks.entries()){
   const g=gates[i]
   assert.ok(m.id===g.id&&m.at===g.at&&Number.isFinite(g.due)&&m.at>=g.due&&m.at-g.due<=2)
 }
 assert.equal(marks[7].at,3600)
 assert.equal(Object.keys(marks[7].checks).length,16)
 for(const [i,m] of marks.entries())m.due=gates[i].due
 const a=analyze(dir)
 const packet=collect(dir,start,trace,lines('private/events'))
 return {...packet,snapshots:tree(file('snapshots')),name,start,version:digest(v),commit:v.commit,environment:digest({common:common(v),source:v.source}),
   build:digest(v.build),order:v.order,arm:v.arm,elastic:v.elastic,score:digest(score),official:{valid:score.valid,blockers:score.blockers},
   marks,capacity:a.capacity,archive:a.archive,invalid:a.invalid,duplicates:a.duplicates,gateErrors:a.gateErrors,
   primary:a.isolation.primaryBusinessCalls,usageDelta:a.usageDelta,metering:a.metering}
}
export function qualify(spec,p,keys,bundle){
 const step=spec.steps.find(s=>s.name===p.name)
 const result=review(spec,p,keys,bundle),issues=[...result.issues]
 if(!step||p.arm!==step.arm||p.order!==String(step.order)||p.elastic!==(step.arm==='E')||
   p.commit!==spec.commit||p.environment!==spec.environment||p.build!==step.build||!Number.isSafeInteger(p.start))issues.push('version')
 const {capacity:c,archive:a}=p
 if(![p.primary,p.duplicates,p.invalid,p.gateErrors,c.overLimit,a.seeded,a.unreadable,a.missingEnd,a.paths.outsideSucceeded].every(n=>n===0)||
    !(a.sessions>0&&c.peakModels>0&&c.peakModels<=4&&c.peakChecks>=0&&c.peakChecks<=2))issues.push('runtime')
 const businessPassed=!issues.length
 if(result.cost.blocked||p.metering.mismatch!==0||p.usageDelta!==0||
    a.tokens!==p.metering.tokens||a.unknown!==result.cost.unknown||result.cost.tokens<a.tokens)issues.push('usage')
 const stats=throughput(p.marks,3600,result.cost.tokens)
 if(stats.confirmed<12)issues.push('threshold')
 return {...result,businessPassed,issues,eligible:!issues.length,confirmed:stats.confirmed,original:p.official}
}
