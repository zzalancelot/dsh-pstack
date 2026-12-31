import {writeRefusal} from './worker-recovery.mjs'
import {writers} from './write-tools.mjs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Task,Session } from './workspace-domain.mjs'
import type { Execution,RuntimeContext } from './runtime-services.mjs'

import {taskEvents} from './workspace-state.mjs'
import {projectFingerprint} from './project-checks.mjs'
import {safePath,scopes} from './workspace-scopes.mjs'

// Only a native write can request a fresh destination. Never interpret a
// model-supplied flag, alternate path argument or patch as a creation intent.
export function freshTarget(task: Task, cwd:string, args:{path?:string,file_path?:string}, name?:string) {
  const file=args.file_path ?? args.path
  if(name!=='write'||typeof file!=='string'||!file||task.role!=='worker'||task.parentReadOnly||task.report||task.paused||
    task.park||task.checkpoint||task.replan||task.approvalId||task.resourceLease||task.routing==='pending'||
    task.finalAttempt||task.stopReason||task.contractTask||task.businessReview||
    (task.outputFile && task.outputFile!==file)||task.inputs?.some(i=>i.file===file)||
    [args.path,args.file_path].some(v=>v!==undefined&&v!==file)||
    file!==file.normalize('NFC')||/[\\:\x00-\x1f]/.test(file))return
  if(task.writeScopes.some(s=>!task.createOnly?.includes(s))||
      task.readFiles?.some(path=>path.toLowerCase()===file.toLowerCase()))return
  const parts=file.split('/')
  let dir=cwd
  for(const part of parts){
    if(!part||part.startsWith('.')||part!==part.trim())return
    const path=join(dir,part)
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(stat&&(!stat.isDirectory()||!readdirSync(dir).includes(part)))return
    dir=path
  }
  return lstatSync(dir,{throwIfNoEntry:false})?undefined:file
}

// Keep native approvals, observations and sandbox. Tighten the final provider
// intent even if a sibling read observed a file after admission.
const creating=new AsyncLocalStorage<{exec:Execution,guarded:boolean}>()
export function installCreationGuard(ctx:RuntimeContext){
  ctx.on('fs/write-intent',async (_target,actor,next)=>{
    const expected=await next()
    const state=creating.getStore()
    if(!state)return expected
    const call=state.exec
    if(call.agent!==actor.agent||call.callId!==actor.callId||expected&&expected.kind!=='createIfAbsent')
      throw Error('[PSTACK_CREATE_CONFLICT] Read the winner and register before modifying.')
    state.guarded=true
    return {kind:'createIfAbsent'}
  },{prepend:true})
}
export function createNative<T>(exec:Execution,next:()=>Promise<T>){
  const state={exec,guarded:false}
  return creating.run(state,async()=>{
    const result=await next()
    if(!state.guarded)throw Error('[PSTACK_CREATE_CONFLICT] Native guarded creation unavailable')
    return result
  })
}

export async function createdVersion(cwd:string,task:Task,file:string){
  if(!safePath(cwd,file))return
  const files:[string,string][]=[]
  await projectFingerprint(cwd,task.auditLog,[file],files)
  return new Map(files).get(file)
}

// A confirmed scope refusal may refer to an abandoned optional path.
// Required targets and lookup failures still need a later authorized write.
export async function creationIssue(cwd:string,task:Task,session?:Session){
  const pending=new Map<string,{path?:string,index:number}>(),seen=new Set<string>()
  const refused=new Set<string>(),optional=new Set<string>()
  const unknown='Unconfirmed write. Verify the target and host receipt before reporting.'
  const events=taskEvents(session,task)
  const authorized=(file:string)=>task.granted&&task.writeScopes.some(s=>file===s||file.startsWith(s+'/'))&&safePath(cwd,file)
  for(const [index,{type,data,surfaceOp}] of events.entries()){
    if(surfaceOp?.op==='replace')continue
    if(type==='tool/call'&&writers.has(data.name??'')){
      if(!data.callId||seen.has(data.callId))return unknown
      seen.add(data.callId)
      // Older native aliases can omit arguments. Require their success
      // receipt but never use it to confirm a specific destination.
      if(data.arguments===undefined){
        pending.set(data.callId,{index})
        continue
      }
      try{
        const args=JSON.parse(data.arguments??'')
        const path=args.file_path??args.path
        if(typeof path!=='string'||args.path!==undefined&&args.file_path!==undefined&&args.path!==args.file_path)return unknown
        pending.set(data.callId,{path,index})
      }catch{return unknown}
    }
    if(type!=='tool/result')continue
    const msg=data.message,id=msg?.toolCallId??msg?.source?.callId??data.callId
    if(!id||!seen.has(id))continue
    const entry=pending.get(id)
    if(!entry||[msg?.toolCallId,msg?.source?.callId,data.callId].some(k=>k!==undefined&&k!==id))return unknown
    pending.delete(id)
    const denied=writeRefusal(data,events[entry.index]!,entry.index,task)
    if(!denied&&(msg?.isError!==false||msg.content?.some(p=>p.isError)))return unknown
    if(!entry.path){
      if(denied)return unknown
      continue
    }
    if(!denied&&!refused.size&&!optional.size)continue
    let target:string
    try{target=scopes([entry.path])[0]!}catch{return unknown}
    if(denied){
      if(denied==='scope'&&target!==task.outputFile&&!task.createOnly?.includes(target)&&!authorized(target))optional.add(target)
      else refused.add(target)
    }else if(authorized(target)){
      refused.delete(target)
      optional.clear()
    }
  }
  if(pending.size||refused.size||optional.size)return unknown
  for(const file of task.createOnly??[]){
    const version=task.createdFiles?.find(item=>item.file===file)?.version
    if(!version||version!==await createdVersion(cwd,task,file))
      return 'Creation unconfirmed or changed. Read the target and register before updating.'
  }
  return undefined
}
