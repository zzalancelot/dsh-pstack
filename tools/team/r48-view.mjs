import {lstatSync} from 'node:fs'
import {join} from 'node:path'

// Flat synthetic project. Never resolve an untrusted path through a parent.
export function target(root,path){
 if(typeof path!=='string'||path.length>128)return 'unsafe'
 if(/^\.(?:\/\.)*\/?$/.test(path))return 'directory'
 // Recognizable plain project names outside the file contract can only be denied.
 const ordinary=/^[a-z][a-z0-9_-]*\.(md|js|mjs|ts|css|html|py)$/i.test(path)
 if((!ordinary&&!/^[a-z][a-z0-9_-]*\.txt$/.test(path))||
   /secret|private|credential|password|passwd|token|key|auth|sensitive|cookie|cert|wallet|session|config|dotenv|(^|[-_])env[._-]/i.test(path))return 'unsafe'
 try{
   const st=lstatSync(join(root,path),{throwIfNoEntry:false})
   if(st&&(!st.isFile()||st.nlink!==1||st.size>65536))return 'unsafe'
   if(ordinary)return 'unavailable'
   return st?'file':'missing'
 }catch{return 'unsafe'}
}
export function view(root,scope){
 const files=[]
 for(const name of new Set(scope)){
   if(target(root,name)==='file')files.push(name)
   if(files.length===32)break
 }
 return {directory:'.',files}
}

export function classify(root,args){
 const file=args?.file_path??args?.path
 if(args?.cwd!==undefined||[args?.path,args?.file_path].some(x=>x!==undefined&&x!==file))return 'unsafe'
 return target(root,file)
}
