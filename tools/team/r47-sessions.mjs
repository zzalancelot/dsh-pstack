import {realpathSync,statSync} from 'node:fs'
import {resolve,sep} from 'node:path'

// Supervisor only. Handles stay outside prompts, plugin arguments and project files.
export function sessions(){
 const active=new Map(),used=new Set(),bindings=new WeakMap()
 const human=Object.freeze({})
 function bind(id,project,event){
   if(!/^[1-9]\d*P$/.test(id)||!event?.primary||event.kind!=='input'||event.parent||
      !event.session||used.has(event.session))throw Error('primary session required')
   const path=realpathSync(project),s=statSync(path)
   if(!s.isDirectory()||resolve(project)!==path)throw Error('workspace')
   for(const row of active.values()){
     if(row.id===id||path===row.path||path.startsWith(row.path+sep)||row.path.startsWith(path+sep))throw Error('identity in use')
   }
   used.add(event.session)
   const handle=Object.freeze({})
   const row=Object.freeze({id,path,dev:s.dev,ino:s.ino,session:event.session})
   active.set(id,row)
   bindings.set(handle,row)
   return handle
 }
 function who(handle){
   if(handle===human)return {id:'Human'}
   const row=bindings.get(handle)
   if(!row||active.get(row.id)!==row)throw Error('unbound session')
   return lookup(row.id)
 }
 function lookup(id){
   const row=active.get(id)
   if(!row)return
   const s=statSync(row.path)
   if(realpathSync(row.path)!==row.path||s.dev!==row.dev||s.ino!==row.ino)throw Error('workspace replaced')
   return row
 }
 return {bind,who,lookup,human,detach(handle){active.delete(who(handle).id)}}
}
