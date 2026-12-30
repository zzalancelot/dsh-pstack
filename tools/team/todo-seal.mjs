import {watch,lstatSync} from 'node:fs'
import {join,dirname,basename} from 'node:path'
import {closure} from './r467-project.mjs'
import {inspect} from './r-journal.mjs'

function version(root,file){
 const {digest}=inspect(root,file)
 if(!digest)return null
 const s=lstatSync(join(root,file),{bigint:true})
 return {digest,stamp:[s.dev,s.ino,s.ctimeNs].join(':')}
}
export function sealCandidate(tree,g,review){
 const baseline=new Map(review.baseline.files),files=new Set(),sources=new Map()
 const tasks=tree.data.tasks.filter(t=>t.goalId===g.id&&t.revision===g.revision&&!t.retriedBy)
 for(const t of tasks){
   for(const p of [...t.writeScopes??[],...t.readFiles??[],t.outputFile,...(t.snapshots??[]).map(s=>s.file)].filter(Boolean)){
     const matches=[...baseline.keys()].filter(f=>f===p||f.startsWith(p+'/'))
     for(const path of matches)files.add(path)
     if(!matches.length&&t.snapshots?.some(s=>s.file===p))files.add(p)
   }
   for(const dep of t.inputs??[]){
     files.add(dep.file)
     const src=tree.data.tasks.find(x=>x.id===dep.taskId)
     sources.set(src?.goalId,dep.revision)
   }
 }
 closure(tree.cwd,baseline,files)
 const records=[]
 for(const file of files){
   const v=version(tree.cwd,file)
   if((baseline.get(file)??null)!==(v?.digest??null))throw Error('Changed acceptance input')
   records.push({file,...v})
 }
 return {revision:g.revision,review:review.id,records,sources:[...sources]}
}
export function sealMatches(tree,g,seal,restored=false){
 if(!seal||seal.revision!==g.revision)return false
 try{
   for(const [id,revision] of seal.sources){
     const src=tree.data.goals.find(x=>x.id===id)
     if(!src||src.status!=='verified'||src.revision!==revision||src.withdrawal)return false
   }
   return seal.records.every(r=>{
     const v=version(tree.cwd,r.file)
     return v?.digest===r.digest&&(restored||v?.stamp===r.stamp)
   })
 }catch{return false}
}
export function invalidate(tree){
 let changed=false,more
 do{
   more=false
   for(const g of tree.data.goals??[]){
     if(!g.todo||g.status!=='verified'||g.withdrawal||sealMatches(tree,g,g.todoSeal))continue
     ;(g.proofHistory??=[]).push({revision:g.revision,verdict:g.productVerdict,seal:g.todoSeal,expired:Date.now()})
     delete g.productVerdict
     g.status='stale'
     g.history.push({event:'proof-stale',at:Date.now()})
     more=changed=true
   }
 }while(more)
 return changed
}
const watched=new WeakMap()
export function watchSeals(tree,signal,refresh){
 if(signal.aborted)return
 const dirs=new Map()
 for(const g of tree.data.goals??[])if(g.todo&&g.status==='verified'){
   for(const {file} of g.todoSeal?.records??[]){
     const dir=dirname(join(tree.cwd,file))
     if(!dirs.has(dir))dirs.set(dir,new Set())
     dirs.get(dir).add(basename(file))
   }
 }
 let map=watched.get(tree)
 if(!map){
   if(!dirs.size)return
   watched.set(tree,map=new Map())
   signal.addEventListener('abort',()=>{for(const v of map.values())v.w.close();map.clear()},{once:true})
 }
 for(const [dir,v] of map)if(!dirs.has(dir)){v.w.close();map.delete(dir)}
 for(const [dir,names] of dirs){
   if(map.has(dir)){map.get(dir).names=names;continue}
   try{
     const v={names}
     v.w=watch(dir,{persistent:false},(_,file)=>{if(!file||v.names.has(file))refresh()})
     v.w.on('error',()=>{v.w.close();map.delete(dir);refresh()})
     map.set(dir,v)
   }catch{/* sync and restart also check every seal */}
 }
}
