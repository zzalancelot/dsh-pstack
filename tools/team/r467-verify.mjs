// Requires a separately copied vault, its task receipt and a fresh local sandbox.
import {realpathSync} from 'node:fs'
import {isolatedCheck} from './r458.mjs'
export async function replay(versions,vault,task,id){
 const ref=task.recoverable?.find(r=>r.check===id)
 if(ref?.kind!=='project')return {kind:ref?.kind??'incomplete',reason:'not-project'}
 try{
   const path=realpathSync(versions.recoverCopy(vault,task,id))
   const r=await isolatedCheck(path,new AbortController().signal,10000)
   return {kind:r.code===0?'replayed':'incomplete',command:'node --test',exit:r.code,path,version:ref.version,currentAcceptance:false}
 }catch{return {kind:'incomplete',reason:'integrity-or-sandbox'}}
}
