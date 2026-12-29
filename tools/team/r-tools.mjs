import {relative,resolve} from 'node:path'
import {safePath} from './workspace-scopes.mjs'

export function argumentIssue(name,args,cwd){
 if(!['read','glob','grep','write','edit'].includes(name))return
 if(name==='glob'){
   const pattern=args?.pattern
   if(typeof pattern!=='string'||!pattern||pattern.startsWith('/')||pattern.startsWith('~')||
      /[\\{}[\]()!\0]/.test(pattern)||pattern.split('/').some(x=>x.startsWith('.')&&x!=='.'))
     return 'Use one simple relative glob such as src/**/*.js per call. No braces, groups, hidden paths or parent traversal. Correct once or report BLOCKED.'
 }
 for(const p of [args?.cwd,args?.path,args?.file_path]){
   if(p===undefined)continue
   if(typeof p==='string'&&!p.startsWith('~')&&!p.includes('\0')){
     const rel=relative(cwd,resolve(cwd,p))
     if(!rel||safePath(cwd,p)&&!/^\.(?:pstack|git)(?:\/|$)/i.test(rel))continue
   }
   return 'Use a visible path inside the assigned project. Do not retry a rejected path.'
 }
}

// No registration, capability changes or speculative retries. get is scoped to the calling agent.
export function dispatchIssue(registry,exec){
 try{if(registry?.get?.(exec.name,exec.agent))return}catch{}
 return 'Tool unavailable before dispatch. Report BLOCKED with the missing capability. Do not retry or switch to shell.'
}
