import {createHash} from 'node:crypto'
import {mkdirSync,lstatSync,writeFileSync,readFileSync,unlinkSync,mkdtempSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {command,hash as sha,project} from './r467-project.mjs'
import {inspect} from './r-journal.mjs'
import {projectFingerprint} from './project-checks.mjs'
const hash=o=>createHash('sha256').update(JSON.stringify(o)).digest('hex')
export async function stamp(tree,t){
 const files=[],manifest=[]
 const local=await projectFingerprint(tree.cwd,t.auditLog,t.writeScopes,files)
 const inputs=(t.inputs??[]).map(i=>[i.taskId,i.revision,i.file,inspect(tree.cwd,i.file).digest,tree.data.tasks.find(x=>x.id===i.taskId)?.revision])
 const v={goal:t.goalId,task:t.id,revision:t.revision,generation:t.generation,suite:'node',local,files,inputs,
   command,commandHash:sha(command),manifest,project:await projectFingerprint(tree.cwd,t.auditLog,[],manifest)}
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
 if(!t.writeScopes?.length){c.snapshot={kind:'incomplete',reason:'no-writes'};return}
 try{
   project(tree.cwd,c.version.manifest)
 }catch(e){
   c.snapshot={kind:'incomplete',reason:/^[a-z-]+$/.test(e.message)?e.message:'unsafe-source'}
   return
 }
 const dir=vault(tree.cwd)
 let size=0
 const data=[]
 for(const [file,digest] of c.version.manifest){
   const v=inspect(tree.cwd,file)
   if(v.digest!==digest)throw Error('Snapshot changed')
   if((size+=v.bytes.length)>2097152||data.length>=100){c.snapshotLimit=true;return}
   data.push([file,v.bytes.toString('base64')])
 }
 const kind=c.version.manifest.some(([f])=>/\.test\.[cm]?js$/.test(f))?'project':'files'
 const entry={check:c.id,key:c.version.key,data,kind,manifest:c.version.manifest,command,commandHash:sha(command),version:c.version}
 c.snapshot={kind,commandHash:entry.commandHash,count:data.length}
 const key=hash(entry)
 writeFileSync(join(dir,key),JSON.stringify(entry),{flag:'wx',mode:0o600})
 const list=t.recoverable??=[]
 list.push({kind,key,check:c.id,revision:t.revision,version:c.version.key})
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
 if(entry.kind){
   const {key,...binding}=entry.version
   if(key!==ref.version||hash(binding)!==key||entry.kind!==ref.kind||entry.command!==command||entry.commandHash!==sha(command)||
      entry.version.goal!==t.goalId||entry.version.task!==t.id||entry.version.revision!==t.revision||
      hash(entry.manifest)!==hash(entry.version.manifest)||entry.data.length!==entry.manifest.length)throw Error('Invalid binding')
 }
 const dst=mkdtempSync(join(dir,'copy-'))
 for(const [i,[file,value]] of entry.data.entries()){
   if(entry.kind&&file!==entry.manifest[i][0])throw Error('File mismatch')
   if(inspect(dst,file).digest)throw Error('Duplicate')
   mkdirSync(dirname(join(dst,file)),{recursive:true,mode:0o700})
   writeFileSync(join(dst,file),Buffer.from(value,'base64'),{flag:'wx',mode:0o600})
 }
 return dst
}
