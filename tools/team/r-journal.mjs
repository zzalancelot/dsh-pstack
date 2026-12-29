import {lstatSync,readFileSync,writeFileSync,mkdtempSync,existsSync} from 'node:fs'
import {join,isAbsolute} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
const hash=(mode,bytes)=>createHash('sha256').update(String(mode)+'\0').update(bytes).digest('hex')
function inspect(root,file){
 if(isAbsolute(file)||file.includes('\\')||file.split('/').some(p=>!p||['.','..','.git','.pstack'].includes(p.toLowerCase())))throw Error('Unsafe path')
 let path=root
 for(const p of file.split('/')){
   path=join(path,p)
   const st=lstatSync(path,{throwIfNoEntry:false})
   if(!st)return {digest:null}
   if(st.isSymbolicLink())throw Error('Unsafe link')
 }
 const st=lstatSync(path)
 if(!st.isFile()||st.nlink!==1||st.size>32*1024*1024)throw Error('Unsafe target')
 const bytes=readFileSync(path)
 return {bytes,mode:st.mode,digest:hash(st.mode,bytes)}
}
function check(tree,task,file){
 const current=inspect(tree.cwd,file)
 const key=JSON.stringify([task.revision,task.generation,task.sessionId,task.baseline?.capturedAt])
 if(!task.baseline||task.pendingWrite||tree.data.tasks.some(t=>t.pendingWrite?.file===file))throw Error('Unresolved write or missing baseline')
 const last=task.snapshots?.findLast(s=>s.key===key&&s.file===file)
 const expected=last?last.after:new Map(task.baseline.files).get(file)??null
 if(expected!==current.digest)throw Error('File changed after grant')
 if(existsSync(join(tree.cwd,'.git'))){
   const status=execFileSync('git',['-c','core.fsmonitor=false','--literal-pathspecs','status','--porcelain','--ignored','--',file],{
     cwd:tree.cwd,env:{PATH:process.env.PATH,GIT_OPTIONAL_LOCKS:'0',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'},encoding:'utf8',timeout:3000})
   const known=tree.data.tasks.flatMap(t=>t.snapshots??[]).filter(s=>s.file===file).sort((a,b)=>b.seq-a.seq)[0]
   if(status&&(![' M','??'].includes(status.slice(0,2))||!current.digest||known?.after!==current.digest))throw Error('Protected local changes')
 }
 return {...current,key}
}
export async function begin(tree,task,file,save){
 const {bytes,digest,mode,key}=check(tree,task,file)
 const backup=bytes?mkdtempSync(join(tmpdir(),'pstack-before-')):undefined
 if(backup)writeFileSync(join(backup,'before'),bytes,{flag:'wx',mode:0o600})
 const entry={file,key,before:digest,mode,backup}
 task.pendingWrite=entry
 await save(tree)
 return {
   ready(){
     if(task.status!=='running'&&task.status!=='waiting'||!task.granted||task.pendingWrite!==entry||
       inspect(tree.cwd,file).digest!==digest)throw Error('Stale dispatch')
   },
   finish(){
     const after=inspect(tree.cwd,file).digest
     entry.after=after
     entry.seq=tree.data.writeSeq=(tree.data.writeSeq??0)+1
     ;(task.snapshots??=[]).push(entry)
     delete task.pendingWrite
   }
 }
}
export function recover(data){
 for(const t of data.tasks)if(t.pendingWrite&&!['cancelled','failed','completed'].includes(t.status)){
   t.status='cancelling'
   delete t.pauseRequested
   t.error='Unconfirmed native write. Inspect snapshot before retry.'
 }
}
export function extract(snapshot){
 if(!snapshot.before)throw Error('Absent before write')
 const bytes=readFileSync(join(snapshot.backup,'before'))
 if(hash(snapshot.mode,bytes)!==snapshot.before)throw Error('Damaged snapshot')
 const path=join(mkdtempSync(join(tmpdir(),'pstack-restore-')),'restored')
 writeFileSync(path,bytes,{flag:'wx',mode:0o600})
 return path
}
