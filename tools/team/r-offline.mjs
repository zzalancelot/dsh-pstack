import {readFileSync,writeFileSync} from 'node:fs'
import {prepare,inspect,qualify} from './r-round.mjs'
import {authenticated} from './r-proof.mjs'
import {admission} from './r-gate.mjs'
import {digest} from './r-business.mjs'
process.umask(0o077)
const [mode,root,name,out,config]=process.argv.slice(2)
if(!['prepare','packet','first'].includes(mode)||!out)throw Error('prepare|packet|first V5_COPY PREFIX_OR_RUN NEW_OUTPUT [PUBLIC_REVIEW_CONFIG]')
const c=config?JSON.parse(readFileSync(config,'utf8')):{}
let report
if(mode==='packet'){
 const packet=await inspect(root,name)
 report={scope:digest(packet),packet}
}else{
 const state=await prepare(root,name,c.items,mode==='prepare')
 const {spec,clean,probes}=state
 const authorization=authenticated(c.keys,'operator',digest(spec),c.authorization)
 if(mode==='prepare'){
   const gate=admission(spec,authorization)
   if(!clean)gate.blockers.push('dirty build')
   if(!probes.S||!probes.E)gate.blockers.push('probe')
   report={...state,scope:digest(spec),blockers:gate.blockers,ready:!gate.blockers.length,launched:false}
   if(!report.ready)process.exitCode=2
 }else{
   const p=await inspect(root,spec.steps[0].name)
   const gate=admission(spec,authorization,p.start)
   const result=qualify(spec,p,c.keys,c.reviews?.[p.name])
   report={...result,admission:gate,eligible:clean&&gate.ready&&result.eligible&&p.start+3600000<=authorization.until&&result.cost.tokens<=authorization.totalTokens}
   if(!report.eligible)process.exitCode=2
 }
}
writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600})
console.log({mode,ready:report.ready,eligible:report.eligible,blockers:report.blockers,scope:report.scope})
