import {constants,openSync,closeSync,fstatSync,readFileSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './r47-pool.mjs'

// One optional supervisor-owned adapter for bounded plain-text deliverables.
// No untrusted command, manifest or evidence identifier comes from a P.
function read(p,file){
 if(!/^[a-z0-9_-]+\.(txt|md)$/i.test(file)||realpathSync(p.path)!==p.path)throw Error('scope')
 const fd=openSync(join(p.path,file),constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW)
 try{
   const before=fstatSync(fd,{bigint:true})
   if(!before.isFile()||before.nlink!==1n||before.size>65536n)throw Error('unsafe artifact')
   const body=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(fd))
   if(before.ctimeNs!==fstatSync(fd,{bigint:true}).ctimeNs||/\0|PRIVATE KEY|Bearer\s|LOCAL_ONLY_KEY/i.test(body))throw Error('invalid artifact')
   return body
 }finally{closeSync(fd)}
}
export function textChecks(policies){
 const rules=structuredClone(policies)
 return (p,t,stage,submission,kids)=>{
   const rule=rules[t.id+'/'+t.revision]
   if(!rule?.required?.length||!rule.review?.length)throw Error('missing policy')
   const body=submission?submission.proof.body:read(p,rule.file)
   const targets=[...rule.required,...(stage==='review'?rule.review:[])]
   const checks=targets.map(item=>({check:digest(item),ok:typeof item==='string'&&!!item.trim()&&body.includes(item)}))
   const integrated=kids.map(k=>({submissionId:k.submissionId,ok:body.includes(k.proof.body)}))
   return {body,file:rule.file,stage,version:digest(body),policy:digest(rule),checks,integrated,
     passed:!!body.trim()&&[...checks,...integrated].every(x=>x.ok)}
 }
}
