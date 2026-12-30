// No launch path. Only public, independently authenticated evidence is accepted.
import {execFileSync} from 'node:child_process'
import {globSync,existsSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {prepare,inspect,qualify} from './r-round.mjs'
import {edition} from './r-edition.mjs'
import {probe} from './r-probe.mjs'
import {contract,digest,hex} from './r-business.mjs'
import {authenticated} from './r-proof.mjs'
const validated='4b6c144ab7b3beb829a1f7f6a643fb6fd0407464a71e3d749e06757b038c7ff0'
const electron='/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
export const stops=['budget','deadline','lost telemetry','unsafe write','unconfirmed write','cancelled replay','duplicate dispatch','capacity','isolation','approval boundary']
export function finalWrites(tasks){
 const rows=tasks.flatMap(t=>t.snapshots??[])
 return {pending:tasks.filter(t=>t.pendingWrite).length,
   incomplete:rows.filter(s=>!s.dispatch?.visible||!s.dispatch.invoked||s.receipt?.phase!=='returned'||
     !s.dispatch.callId||s.receipt.callId!==s.dispatch.callId).length}
}
export function gate(spec,auth={},now=Date.now()){
 const issues=[]
 if(!contract(spec.items)||spec.steps.length!==1||spec.steps[0].arm!=='S'||spec.steps[0].order!==1||
    spec.seconds!==3600||spec.model!=='deeptime/deepseek-v4.1-flash-1017'||spec.runtime!==validated||
    !hex(spec.steps[0].build)||!hex(spec.environment)||digest(spec.stops)!==digest(stops))issues.push('plan')
 if(auth.plan!==digest(spec)||auth.runs!==1||!Number.isSafeInteger(auth.from)||auth.from>now||
   !Number.isSafeInteger(auth.until)||auth.until<now+3600000)issues.push('fresh authorization')
 for(const k of ['notification','consent','meter','files','descendants','manual','safetyStop','hardLimiter','independentReplay','standardOnly'])
   if(!hex(auth[k]))issues.push(k)
 if(!Number.isSafeInteger(auth.totalTokens)||auth.totalTokens<1)issues.push('cost cap')
 return issues
}
async function main(mode,root,prefix,out,publicFile){
 if(!['check','review'].includes(mode)||!out||process.env.TEAM_PROFILE||process.env.TEAM_LIVE)throw Error('Offline only: check|review V5_COPY PREFIX NEW_OUTPUT [PUBLIC_CONFIG]')
 process.umask(0o077)
 const config=publicFile?JSON.parse(readFileSync(publicFile,'utf8')):{}
 const {spec:base,clean}=await prepare(root,prefix,config.items,false)
 const dir=mkdtempSync(join(tmpdir(),'fixed-a-'))
 try{
   const dest=join(dir,'runtime'),build=edition('.',dest,['r37'])
   assert.equal(digest(build.changes),validated)
   const step={name:prefix+'-1',arm:'S',order:1,flags:['r37'],build:digest(build)}
   const spec={...base,steps:[step],runtime:validated,stops,isolatedHome:true,automatic:'task upgrade only',threshold:12}
   const scope=digest(spec)
   const auth=['operator','host','provider','review'].every(k=>hex(config.keys?.[k]))?
     authenticated(config.keys,'operator',scope,config.authorization):undefined
   const report={mode,spec,scope,clean,launched:false,merge:false}
   const dirRun=join(root,'runs',step.name)
   if(mode==='check'){
     assert.ok(!existsSync(dirRun),'Fresh output required')
     const result=await probe(dest,'S',true)
     assert.ok(result.passed)
     const cmd=`import {checkContract} from './runtime/lib/r-contract.mjs'
       import {writeFileSync} from 'node:fs'
       const test=()=>checkContract(process.cwd(),{contract:{files:{'sample.mjs':'check'}}},'sample.mjs')
       writeFileSync('sample.mjs','export const missing=1')
       if(!test()?.includes('Missing named export'))throw Error('negative')
       writeFileSync('sample.mjs','export function check(){}')
       if(test())throw Error('positive')`
     for(const exe of [process.execPath,electron])execFileSync(exe,['--input-type=module','-e',cmd],
       {cwd:dir,env:{PATH:process.env.PATH,HOME:dir,TMPDIR:tmpdir(),ELECTRON_RUN_AS_NODE:'1'},timeout:12000,stdio:'pipe'})
     report.checks={node:true,electron:true,sandbox:true,emptyRejected:true}
     report.blockers=gate(spec,auth)
   }else{
     const packet=await inspect(root,step.name)
     const result=qualify(spec,packet,config.keys,config.reviews?.[step.name])
     report.result=result
     const files=globSync(join(dirRun,'project/.pstack/workspace-tasks/*.json'))
     assert.ok(files.length,'Missing final task store')
     report.writes=finalWrites(files.flatMap(f=>JSON.parse(readFileSync(f,'utf8')).tasks))
     report.blockers=[...gate(spec,auth,packet.start),...result.issues]
     if(report.writes.pending||report.writes.incomplete)report.blockers.push('unconfirmed writes')
     if(!packet.official.valid||packet.official.blockers.length)report.blockers.push('original V5 invalid')
     if(result.cost.tokens>auth?.totalTokens||result.reviewed>Date.now())report.blockers.push('cost or review time')
     if(result.confirmed<spec.threshold)report.blockers.push('business threshold')
   }
   if(!clean)report.blockers.push('dirty build')
   report.ready=report.blockers.length===0
   writeFileSync(resolve(out),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600})
   console.log({mode,scope,build:step.build,ready:report.ready,checks:report.checks,blockers:report.blockers})
   if(!report.ready)process.exitCode=2
 }finally{rmSync(dir,{recursive:true,force:true})}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await main(...process.argv.slice(2))