import { bytes, digest, gitProvider, put } from './team-workspace.mjs'
import type { Goal,Task,Tree } from './workspace-domain.mjs'

export interface Option { choice:string, find:string, replace:string }
export interface Proposal {
  approval:string, revision:number, path:string, before:string, created:number, options:Option[],
  branches?:{choice:string, space:NonNullable<Task['space']>, digest:string}[],
  status:'planned'|'ready'|'discarded'|'confirmed'|'blocked', selected?:Option
}

// Only bounded literal substitutions. No generated code, shell, model or network.
export function planOptions(tree:Tree,t:Task,g:Goal,options:Option[],choices:string[]) {
  const max=tree.data.team?.speculation??0
  const used=tree.data.tasks.reduce((n,x)=>n+(['ready','planned'].includes(x.proposal?.status??'')?x.proposal!.options.length:0),0)
  const path=t.outputFile
  if(!max||!Array.isArray(options)||!options.length||options.length+used>max||!t.space||!t.memberId||
     !path||!/[.](?:md|txt)$/i.test(path)||!t.writeScopes.includes(path)||!t.granted||t.parentReadOnly||
     t.mode!=='standard'||t.role!=='worker'||t.resourceLease||t.holdSlot||!t.revision||t.revision!==g.revision||
     t.proposal||!g.approvals.some(a=>a.kind==='upgrade'&&a.status==='answered'&&a.revision===t.revision&&a.taskIds.includes(t.id)))
    throw new Error('Speculation not authorized')
  const b=bytes(t.space.cwd,path)
  if(!b||b.length>65536||!b.equals(Buffer.from(b.toString()))||new Set(options.map(o=>o.choice)).size!==options.length)throw new Error('Invalid text candidate')
  for(const o of options)if(!choices.includes(o.choice)||typeof o.find!=='string'||!o.find||o.find.length>256||
    typeof o.replace!=='string'||o.replace.length>512||o.replace.includes('\0')||b.toString().split(o.find).length!==2)
    throw new Error('Ambiguous text candidate')
  return {approval:'',revision:t.revision,path,before:digest(b),created:Date.now(),options:structuredClone(options),status:'planned' as const}
}

export function reconcileOptions(tree:Tree,t:Task) {
  const p=t.proposal
  if(!p||!t.space||!['planned','ready'].includes(p.status))return
  const g=tree.data.goals?.find(g=>g.id===t.goalId)
  const a=g?.approvals.find(x=>x.id===p.approval)
  function discard() {
    for(const branch of p?.branches??[])gitProvider.discard(branch.space)
    if(p)delete p.branches
  }
  if(!g||g.status==='cancelled'||g.revision!==p.revision||!a||a.kind!=='question'||
     ['cancelled','failed'].includes(t.status)||!tree.data.team?.speculation||!['pending','answered'].includes(a.status)) {
    discard()
    p.status='discarded'
    return
  }
  if(t.status!=='parked'||!t.resumePoint||t.granted)return
  try{
    const b=bytes(t.space.cwd,p.path)
    if(!b||digest(b)!==p.before)throw new Error('Stale input')
    if(p.status==='planned'){
      p.branches=[]
      for(const o of p.options) {
        const space=gitProvider.fork(t.space)
        const next=Buffer.from(b.toString().replace(o.find,()=>o.replace))
        p.branches.push({choice:o.choice,space,digest:digest(next)})
        put(space.cwd,p.path,next)
        if(gitProvider.diff(space).join()!==p.path)throw new Error('Unexpected speculative changes')
      }
      p.status='ready'
    }
    if(a.status!=='answered')return
    const selected=p.options.find(o=>o.choice===t.answer?.answer)
    const branch=p.branches?.find(x=>x.choice===selected?.choice)
    if(selected&&branch&&t.answer?.actor==='user'&&digest(bytes(branch.space.cwd,p.path)!)===branch.digest){
      p.selected=selected
      p.status='confirmed'
    }else p.status='discarded'
    discard()
  }catch{
    discard()
    p.status='blocked'
  }
}
