import {lstatSync,realpathSync} from 'node:fs'
import {resolve,relative,sep,isAbsolute,join} from 'node:path'

// A call is evidence of an attempt. Only a single, ordered success is a receipt.
export function receipts(session,events){
 const calls=new Map(),controls=new Set(),queries=new Set()
 for(const {type,data,seq} of events){
   const id=type==='tool/call'?data.callId:type==='tool/result'?data.message?.toolCallId:null
   if(!id||!session)continue
   const row=calls.get(id)??{}
   if(type==='tool/call'){
     if(row.call||row.result)row.invalid=true
     row.call={name:data.name,seq}
   }else{
     if(!row.call||row.result||data.message.isError!==false)row.invalid=true
     row.result={seq}
   }
   calls.set(id,row)
 }
 for(const {call,result,invalid} of calls.values()){
   if(invalid||!Number.isSafeInteger(call?.seq)||!Number.isSafeInteger(result?.seq)||call.seq>=result.seq)continue
   if(call.name==='pstack_task_control')controls.add(session+'#'+call.seq)
   if(call.name==='pstack_task_status')queries.add(session+'#'+call.seq)
 }
 return {controls,queries}
}

// This checks the retained filesystem. It cannot certify historical inode
// identity or the absence of concurrent changes during the original call.
export function archiveScope(root,cwd,data){
 if(['bash','pstack_check','pstack_verify','pstack_closeout'].includes(data.name))return 'subprocess'
 if(!['read','write','edit','glob','grep'].includes(data.name))return 'other'
 try{
   if(!isAbsolute(cwd)||resolve(root)!==resolve(cwd)||realpathSync(root)!==resolve(root))return 'untrustedRoot'
   const args=JSON.parse(data.arguments)
   const paths=[args.file_path,args.cwd,args.path].filter(p=>p!==undefined)
   if(data.name==='glob')paths.push(args.pattern)
   if(!paths.length)return data.name==='grep'?'implicit':'unknown'
   for(const p of paths){
     if(typeof p!=='string'||!p||p.startsWith('~')||p.includes('\0')||p.split(sep).includes('..'))return 'unsafe'
     const parts=relative(root,resolve(cwd,p)).split(sep)
     let file=root
     for(const part of parts){
       if(['..','.git','.pstack'].includes(part.toLowerCase()))return 'unsafe'
       if(/[*?{}[\]\\]/.test(part))return 'pattern'
       file=join(file,part)
       const stat=lstatSync(file,{throwIfNoEntry:false})
       if(!stat)return 'absent'
       if(stat.isSymbolicLink()||!stat.isDirectory()&&(!stat.isFile()||stat.nlink!==1))return 'unsafe'
     }
   }
   return 'project'
 }catch{return 'unknown'}
}

export function admission(history,probes){
 const blockers=new Set()
 if(!history.length)blockers.add('no reference evidence')
 if(!['S','E'].every(arm=>probes.some(p=>p.arm===arm&&p.passed===true)))blockers.add('sandbox probe')
 for(const row of history){
   if(!row.reviewPresent)blockers.add('independent review')
   if(row.valid!==true||row.blockers?.length!==0)blockers.add('official')
   if(row.unknown!==0||row.usageDelta!==0)blockers.add('unreconciled usage')
   if(row.inputs!==28||row.receipts!==row.inputs||row.duplicates!==0||row.evidence?.actions?.business!==row.inputs||row.withoutReceipt!==0)blockers.add('missing dispatch receipts')
   if(row.scope?.subprocess)blockers.add('subprocess provenance')
   if(!row.scope?.project||Object.keys(row.scope).some(k=>!['project','subprocess','other'].includes(k)))blockers.add('file provenance')
   if(!Array.isArray(row.issues))blockers.add('missing audit')
   for(const issue of row.issues??[])blockers.add(issue)
 }
 return {ready:!blockers.size,blockers:[...blockers],probes}
}
