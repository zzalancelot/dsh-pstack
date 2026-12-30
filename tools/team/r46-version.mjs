import {createHash} from 'node:crypto'
import {mkdirSync,lstatSync,writeFileSync,readFileSync,unlinkSync,mkdtempSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {inspect} from './r-journal.mjs'
import {projectFingerprint} from './project-checks.mjs'
const hash=o=>createHash('sha256').update(JSON.stringify(o)).digest('hex')
export async function stamp(tree,t){
 const files=[]
 const local=await projectFingerprint(tree.cwd,t.auditLog,t.writeScopes,files)
 const inputs=(t.inputs??[]).map(i=>[i.taskId,i.revision,i.file,inspect(tree.cwd,i.file).digest,tree.data.tasks.find(x=>x.id===i.taskId)?.revision])
 const v={goal:t.goalId,task:t.id,revision:t.revision,generation:t.generation,suite:'node',local,files,inputs,
   project:await projectFingerprint(tree.cwd,t.auditLog,[])}
 return {...v,key:hash(v)}
}
function vault(cwd){
 let dir=cwd
 for(const name of ['.pstack','versions46']){
   dir=join(dir,name)
   if(!lstatSync(dir,{throwIfNoEntry:false}))mkdirSync(dir,{mode:0o700})
   const s=lstatSync(dir)
   if(!s.isDirectory()||s.uid!==process.getuid()||name==='versions46'&&(s.mode&0o077))throw Error('Unsafe version store')
 }
 return dir
}
export function archive(tree,t,c){
 if(!t.writeScopes?.length)return
 const dir=vault(tree.cwd)
 let size=0
 const data=[]
 for(const [file,digest] of c.version.files){
   const v=inspect(tree.cwd,file)
   if(v.digest!==digest)throw Error('Snapshot changed')
   if((size+=v.bytes.length)>2097152||data.length>=100){c.snapshotLimit=true;return}
   data.push([file,v.bytes.toString('base64')])
 }
 const entry={check:c.id,key:c.version.key,data}
 const key=hash(entry)
 writeFileSync(join(dir,key),JSON.stringify(entry),{flag:'wx',mode:0o600})
 const list=t.recoverable??=[]
 list.push({key,check:c.id,revision:t.revision,version:c.version.key})
 while(list.length>3){
   const old=list.shift()
   if(/^[a-f0-9]{64}$/.test(old.key))try{unlinkSync(join(dir,old.key))}catch(e){if(e.code!=='ENOENT')throw e}
 }
}
// Only create a new local inspection copy. No project destination argument.
export function recoverCopy(cwd,t,check){
 const ref=t.recoverable?.find(r=>r.check===check&&r.revision===t.revision)
 if(!ref||!/^[a-f0-9]{64}$/.test(ref.key))throw Error('Missing retained check')
 const dir=vault(cwd),path=join(dir,ref.key),st=lstatSync(path)
 if(!st.isFile()||st.nlink!==1||st.size>4000000)throw Error('Unsafe version')
 const entry=JSON.parse(readFileSync(path))
 if(hash(entry)!==ref.key||entry.key!==ref.version||entry.check!==check)throw Error('Version mismatch')
 const dst=mkdtempSync(join(dir,'copy-'))
 for(const [file,value] of entry.data){
   if(inspect(dst,file).digest)throw Error('Duplicate')
   mkdirSync(dirname(join(dst,file)),{recursive:true,mode:0o700})
   writeFileSync(join(dst,file),Buffer.from(value,'base64'),{flag:'wx',mode:0o600})
 }
 return dst
}
