import {bytes,digest,git,gitProvider,publicFile} from './team-workspace.mjs'
import type {Task} from './workspace-domain.mjs'
export const manifest='pstack.verify.json'
type Rule={id:string,paths:string[],depends:string[],file:string,criterion:string,hash:string}
export type Verification={hash:string,rules:Rule[]}
function trusted(root:string,path:string){
  const body=bytes(root,path)
  if(!body||git(root,'status','--porcelain','--',path)||!git(root,'ls-files','--cached','--',path))throw Error('Untrusted verification file')
  return body
}
export function pinMap(root:string):Verification|undefined{
  if(!bytes(root,manifest)){
    if(git(root,'ls-files','--cached','--',manifest)||git(root,'diff','--cached','--name-only','--',manifest))throw Error('Missing verification map')
    return
  }
  const body=trusted(root,manifest)
  const raw=JSON.parse(body.toString())
  if(raw.version!==1||!Array.isArray(raw.rules)||!raw.rules.length||raw.rules.length>64)throw Error('Invalid verification map')
  const ids=new Set<string>()
  const rules:Rule[]=[]
  for(const r of raw.rules){
    if(!r||Object.keys(r).sort().join()!=='criterion,depends,file,id,paths'||typeof r.id!=='string'||!/^[\w-]{1,48}$/.test(r.id)||ids.has(r.id)||
      typeof r.criterion!=='string'||!r.criterion.trim()||typeof r.file!=='string'||!publicFile(r.file)||!/^([\w-]+\/)*[\w.-]+\.test\.[cm]?js$/.test(r.file)||
      !Array.isArray(r.paths)||!r.paths.length||!r.paths.every((p:unknown)=>typeof p==='string'&&publicFile(p))||!Array.isArray(r.depends))throw Error('Unsafe verification rule')
    ids.add(r.id)
    rules.push({...r,hash:digest(trusted(root,r.file))})
  }
  if(rules.some(r=>r.depends.some(d=>!ids.has(d))))throw Error('Unknown verification dependency')
  return {hash:digest(body),rules}
}
export function selectRules(map:Verification,paths:string[]){
  const reasons=new Map<string,string>()
  for(const path of paths){
    const matches=map.rules.filter(r=>r.paths.some(p=>p===path||p.endsWith('/')&&path.startsWith(p)))
    for(const r of matches)reasons.set(r.id,path)
    if(!matches.length){for(const r of map.rules)reasons.set(r.id,'unmapped: '+path);break}
  }
  for(let size=-1;size!==reasons.size;){
    size=reasons.size
    for(const r of map.rules)if(reasons.has(r.id))for(const d of r.depends)if(!reasons.has(d))reasons.set(d,'dependency: '+r.id)
  }
  return map.rules.filter(r=>!paths.length||reasons.has(r.id)).map(r=>({...r,reason:reasons.get(r.id)??'unknown impact'}))
}
export function mapped(root:string,t:Task,map:Verification){
  if(!t.space||JSON.stringify(pinMap(root))!==JSON.stringify(map))throw Error('Verification baseline changed')
  for(const row of [{file:manifest,hash:map.hash},...map.rules]){
    const b=bytes(t.space.cwd,row.file)
    if(!b||digest(b)!==row.hash)throw Error('Candidate changed verification')
  }
  return selectRules(map,gitProvider.diff(t.space))
}
