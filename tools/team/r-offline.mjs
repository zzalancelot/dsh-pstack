import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {sequence,decision} from './r-abba.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import {prepare,inspect,qualify} from './r-round.mjs'
import {authenticated} from './r-proof.mjs'
import {admission} from './r-gate.mjs'
import {digest,hex} from './r-business.mjs'
process.umask(0o077)
const [mode,root,name,out,config]=process.argv.slice(2)
if(!['prepare','packet','first','series'].includes(mode)||!out)throw Error('prepare|packet|first|series V5_COPY PREFIX_OR_RUN NEW_OUTPUT [PUBLIC_REVIEW_CONFIG]')
const c=config?JSON.parse(readFileSync(config,'utf8')):{}
let report
if(mode==='packet'){
 const packet=await inspect(root,name)
 report={scope:digest(packet),packet}
}else{
 const state=await prepare(root,name,c.items,mode==='prepare')
 const {spec,clean,probes}=state
 const trusted=['operator','host','review','provider'].every(k=>hex(c.keys?.[k]))
 const authorization=trusted?authenticated(c.keys,'operator',digest(spec),c.authorization):undefined
 if(mode==='prepare'){
   const gate=admission(spec,authorization)
   if(!clean)gate.blockers.push('dirty build')
   if(!probes.S||!probes.E)gate.blockers.push('probe')
   report={...state,scope:digest(spec),blockers:gate.blockers,ready:!gate.blockers.length,launched:false}
   if(!report.ready)process.exitCode=2
 }else{
   const rows=[]
   let status=sequence(spec,authorization,rows)
   const steps=mode==='first'?spec.steps.slice(0,1):spec.steps
   for(const step of steps){
     const dir=join(root,'runs',step.name)
     if(!existsSync(dir))continue
     if(!clean||step.order!==rows.length+1||!existsSync(join(dir,'finished'))){
       status={status:'stop',reason:'dirty, incomplete or out of order',next:null};break
     }
     const packet=await inspect(root,step.name)
     const {name,start,build,environment,commit,arm,order,marks}=packet
     rows.push({...qualify(spec,packet,c.keys,c.reviews?.[name]),name,start,build,environment,commit,arm,order,marks})
     status=sequence(spec,authorization,rows)
     if(status.status==='stop')break
   }
   report={...status,decision:decision(status),rows:rows.map(({marks,...r})=>r),launched:false}
   if(status.status!=='complete')process.exitCode=2
 }
}
writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600})
console.log({mode,status:report.status,reason:report.reason,ready:report.ready,blockers:report.blockers,scope:report.scope})
