import { bytes, digest, git, publicFile } from './team-workspace.mjs'
import type { Goal,Task,Tree } from './workspace-domain.mjs'

export interface Condition {
  id:string
  criterion:string
  task:string
  dependencies:string[]
  file?:string
  hash?:string
  state:'ready'|'manual'|'missing'|'unavailable'
}
export interface Contract {
  revision:number
  items:Condition[]
  status:'pending'|'blocked'|'passed'|'invalidated'
  reason?:string
  publishedAt?:number
}

export function declareBusiness(cwd:string,goal:Goal,tasks:Task[],input:unknown):Contract {
  if(!goal.teamId||!goal.isolated)throw Error('Business checks require an isolated team')
  if(input!==undefined&&(!Array.isArray(input)||input.length>16))throw Error('Invalid business conditions')
  const items:Condition[]=[]
  for(const row of input??[]){
    const owner=tasks.find(t=>t.parallelId===row?.owner&&t.goalId===goal.id&&t.revision===goal.revision)
    if(!owner||typeof row.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(row.id)||items.some(c=>c.id===row.id)||
      typeof row.criterion!=='string'||!row.criterion.trim()||row.criterion.length>512)throw Error('Invalid business condition or owner')
    const item:Condition={id:row.id,criterion:row.criterion.trim(),task:owner.id,state:'missing',
      dependencies:[...owner.plannedDependencies??[],...owner.inputs?.map(i=>i.taskId)??[]]}
    items.push(item)
    if(row.manual===true){item.state='manual';continue}
    if(row.file===undefined)continue
    if(typeof row.file!=='string'||!publicFile(row.file)||!/^([a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.test\.[cm]?js$/.test(row.file))
      throw Error('Expected relative Node test file')
    item.file=row.file
    try {
      const body=bytes(cwd,row.file)
      if(!body?.length||!git(cwd,'ls-files','--cached','-z','--',row.file))continue
      if(git(cwd,'status','--porcelain','--',row.file)){item.state='unavailable';continue}
      item.hash=digest(body)
      item.state='ready'
    } catch {item.state='unavailable'}
  }
  const reason=items.length?items.find(c=>c.state!=='ready')?.state:'missing'
  return {revision:goal.revision,items,status:reason?'blocked':'pending',...(reason?{reason}:{})}
}

export function invalidateBusiness(goal:Goal) {
  const b=goal.business
  if(!b||b.status==='invalidated'||(goal.revision===b.revision&&goal.status!=='cancelled'))return
  b.status='invalidated'
  b.reason='revision or cancellation'
}

// Recheck all published requirements, even when their original file version
// was superseded. A changed implementation does not retire a product rule.
export function requirements(tree:Tree,goal:Goal){
  return (tree.data.goals??[]).filter(g=>g.teamId===goal.teamId&&g.status!=='cancelled'&&g.business&&
    g.business.revision===g.revision&&g.business.status!=='invalidated'&&(g.id===goal.id||g.business.publishedAt))
    .flatMap(g=>g.business!.items.map(c=>({...c,goal:g.id,revision:g.revision})))
}
