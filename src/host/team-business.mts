import {mapped} from './verification-map.mjs'
import { gitProvider, bytes, digest, git, publicFile } from './team-workspace.mjs'
import { projectFingerprintSync } from './project-checks.mjs'
import type { GoalTask,Check,Goal,Task,Tree } from './workspace-domain.mjs'

export interface Condition {
  id:string
  criterion:string
  task:string
  dependencies:string[]
  file?:string
  hash?:string
  generated?:boolean
  carried?:boolean
  self?:boolean
  author?:string
  reviewer?:string
  state:'draft'|'ready'|'manual'|'missing'|'unavailable'
}
export interface Contract {
  delivery?:{constraints:string[],limits:Partial<import('./settings.mjs').StageLimits>,repairs:number}
  revision:number
  items:Condition[]
  status:'pending'|'blocked'|'passed'|'invalidated'
  reason?:string
  analysis?:{review:string,keys:string[],request:string}
  publishedAt?:number
}

export function declareBusiness(cwd:string,goal:Goal,tasks:Task[],input:unknown,generate=false):Contract {
  if(!goal.teamId||!goal.isolated)throw Error('Business checks require an isolated team')
  if(generate&&input===undefined)input=tasks.filter(t=>t.parallelId&&!t.parentReadOnly&&t.role==='worker').map(t=>({
    id:t.id,owner:t.parallelId,criterion:t.prompt.slice(0,512)}))
  if(input!==undefined&&(!Array.isArray(input)||input.length>16))throw Error('Invalid business conditions')
  const items:Condition[]=[]
  for(const row of input??[]){
    const owner=tasks.find(t=>t.parallelId===row?.owner&&t.goalId===goal.id&&t.revision===goal.revision)
    if(!row||typeof row.owner!=='string'||!owner||typeof row.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(row.id)||items.some(c=>c.id===row.id)||
      typeof row.criterion!=='string'||!row.criterion.trim()||row.criterion.length>512)throw Error('Invalid business condition or owner')
    const item:Condition={id:row.id,criterion:row.criterion.trim(),task:owner.id,state:'missing',
      dependencies:[...owner.plannedDependencies??[],...owner.inputs?.map(i=>i.taskId)??[]]}
    items.push(item)
    if(row.manual===true){item.state='manual';continue}
    const matches=goal.verification?.rules.filter(r=>r.criterion===item.criterion)??[]
    if(row.file===undefined&&matches.length===1){
      item.file=matches[0]!.file
      item.hash=matches[0]!.hash
      item.state='ready'
      continue
    }
    if(generate&&row.file===undefined&&!owner.parentReadOnly){
      item.generated=true
      if(goal.deliveryPolicy?.mode==='owner'){
        item.self=true
        item.author=owner.id
        item.file='acceptance-'+goal.id+'-r'+goal.revision+'-'+item.id+'.case.mjs'
      }
      item.state='draft'
      continue
    }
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
  const reason=items.length?items.find(c=>c.state!=='ready'&&c.state!=='draft')?.state:'missing'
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
  return (tree.data.goals??[]).flatMap(g=>{
    if(g.teamId!==goal.teamId)return []
    const live=g.status!=='cancelled'&&g.business?.revision===g.revision&&g.business?.status!=='invalidated'
    const contract=g.id===goal.id?(live?g.business:undefined):
      live&&g.business?.publishedAt?g.business:g.releasedBusiness
    return contract?.items.map(c=>({...c,goal:g.id,revision:contract.revision}))??[]
  })
}

// Lock only after an independent reviewer observes the missing behavior.
export function lockTests(goal:Goal,group:GoalTask[]){
  for(const item of goal.business?.items??[]){
    if(!item.generated||item.carried)continue
    const author=group.find(t=>t.id===item.author)
    if(item.self){
      const proof=author?.selfTests?.find(r=>r.file===item.file)
      const body=item.file&&author?.space&&bytes(author.space.cwd,item.file)
      if(!proof||!body||!author?.space||proof.base!==author.space.base||proof.revision!==goal.revision||
        author.id!==item.task||!author.localProof?.keys.includes(item.id)||!proof.outputHash||
        digest(body)!==proof.hash||(item.hash&&item.hash!==proof.hash))throw Error('Missing or changed owner example')
      item.hash=proof.hash
      item.state='ready'
      continue
    }
    const reviewer=group.find(t=>t.id===item.reviewer)
    const red=reviewer?.redTest
    if(!author?.space||!reviewer?.space||!item.file||!red||author.status!=='completed'||reviewer.status!=='completed'||
      author.report?.verdict!=='PASS'||reviewer.report?.verdict!=='PASS'||!reviewer.parentReadOnly||
      !reviewer.sessionId||!author.sessionId||author.sessionId===reviewer.sessionId||author.memberId===reviewer.memberId||
      author.space.id===reviewer.space.id||!reviewer.checks?.some(c=>c.id===red.check&&c.passed&&c.fingerprint===red.version)||
      reviewer.revision!==goal.revision||author.revision!==goal.revision||!red.outputHash||
      (item.hash&&item.hash!==red.hash))throw Error('Independent baseline failure and review required')
    for(const space of [author.space,reviewer.space]){
      const test=bytes(space.cwd,item.file)
      if(!test||digest(test)!==red.hash)throw Error('Reviewed test changed')
    }
    if(gitProvider.diff(author.space).some(p=>p!==item.file)||gitProvider.diff(reviewer.space).length)
      throw Error('Unexpected test assignment change')
    item.hash=red.hash
    item.state='ready'
  }
}

// Route by versioned ownership and changed paths, never by declaration order.
export function routeFailures(tree:Tree,goal:Goal,review:GoalTask,group:GoalTask[]){
  const failures=review.businessProof!.checks.filter(c=>!c.passed)
  const changes=new Set(gitProvider.diff(review.space!))
  const owners=group.filter(t=>!t.contractTask&&t.role==='worker'&&t.status==='completed'&&t.space&&t.memberId&&!t.retriedBy)
    .map(t=>({task:t,paths:gitProvider.diff(t.space!).filter(path=>changes.has(path)&&
      t.writeScopes.some(scope=>path===scope||path.startsWith(scope+'/')))})).filter(o=>o.paths.length)
  const rows=requirements(tree,goal)
  const routes=new Map<GoalTask,typeof failures>()
  for(const failure of failures){
    const item=rows.find(c=>[c.goal,c.revision,c.id].join('/')===failure.key)
    if(!item)return
    const source=tree.data.tasks.find(t=>t.id===item.task&&t.goalId===item.goal&&t.revision===item.revision)
    if(!source)return
    const direct=owners.filter(o=>o.task.id===source.id)
    const linked=(t:Task)=>owners.filter(o=>o.paths.some(p=>p===(t.outputVersion?.file??t.outputFile)||
      (!t.outputFile&&!t.outputVersion&&t.writeScopes.some(s=>s===p||p.startsWith(s+'/')))))
    const matches=direct.length?direct:linked(source)
    const deps=new Set([...item.dependencies,...source.dependencies??[],...source.plannedDependencies??[]])
    const candidates=new Set((matches.length?matches:tree.data.tasks.filter(t=>deps.has(t.id)&&!t.retriedBy)
      .flatMap(linked)).map(o=>o.task))
    if(candidates.size!==1)return
    for(const owner of candidates)routes.set(owner,[...routes.get(owner)??[],failure])
  }
  return routes
}

export function businessMetrics(tree:Tree){
  const goals=tree.data.goals?.filter(g=>g.business)??[]
  const reviews=tree.data.tasks.filter(t=>t.businessProof)
  const verified=goals.filter(g=>g.business?.status==='passed'&&g.business.revision===g.revision&&
    g.status==='verified'&&g.productVerdict==='PASS')
  return {contracts:goals.length,verified:verified.length,
    verifiedCriteria:verified.reduce((n,g)=>n+g.business!.items.length,0),
    blocked:goals.filter(g=>g.business?.status==='blocked').length,
    invalidated:goals.filter(g=>g.business?.status==='invalidated').length,
    failedReviews:reviews.filter(t=>t.businessProof?.status==='failed').length,
    checks:reviews.reduce((n,t)=>n+t.businessProof!.checks.length,0),
    repairs:tree.data.tasks.filter(t=>t.businessReview).length,
    recovered:verified.filter(g=>g.repairs>0).length}
}

export interface BusinessEvidence {
  space:string
  revision:number
  selection?:string[]
  policy:string
  candidate:string
  root:string
  attempt:string
  checks:{key:string,file:string,hash:string,outputHash:string,commandHash:string,passed:boolean,exit:number,at:number}[]
  status:'passed'|'failed'|'blocked'
  reason?:string
}

// Exact public data requests only. Any extra instruction requires model review.
export function dataRequest(tree:Tree,goal:Goal,t:Task){
  if(goal.verification||!goal.deliveryPolicy?.tiered||goal.deliveryPolicy.mode!=='owner'||goal.revision!==1||
    t.role!=='worker'||t.mode!=='standard'||!t.space||t.inputs?.length||t.plannedDependencies?.length||
    t.writeScopes.length!==1||goal.constraints.length||goal.business?.items.length!==1||
    requirements(tree,goal).length!==1||t.mandatorySuites?.some(s=>s!=='node'))return
  const c=goal.business.items[0]!
  const m=/^pstack-data (data\/[a-z0-9_-]+\.json) = (true|false|null|[0-9]{1,9}) via ([\w.-]+\.test\.mjs)$/.exec(goal.original)
  if(!m||c.task!==t.id||c.file!==m[3]||c.generated||c.state!=='ready'||!c.hash||c.criterion!==goal.original||
    t.outputFile!==m[1]||t.writeScopes[0]!==m[1]||bytes(t.space.cwd,t.outputFile!)?.toString().trim()!==m[2])return
  for(const dir of [tree.cwd,t.space.cwd]){
    const body=bytes(dir,c.file!)
    if(!body||digest(body)!==c.hash)return
  }
  const diff=gitProvider.diff(t.space)
  if(diff.length===1&&diff[0]===t.outputFile)return c
  return undefined
}

export function baseVersion(cwd:string){
  return digest(Buffer.from(git(cwd,'rev-parse','--verify','HEAD')+projectFingerprintSync(cwd,'')))
}
function policy(tree:Tree,goal:Goal,t:Task){
  const b=goal.business
  if(!b||b.revision!==goal.revision||t.revision!==goal.revision||t.goalId!==goal.id||!t.space||
    goal.status==='cancelled'||b.status==='invalidated'||!b.items.length||!t.businessBase||
    t.businessBase!==baseVersion(tree.cwd))throw Error('Stale business baseline or missing criteria')
  if(b.delivery&&JSON.stringify(b.delivery.constraints)!==JSON.stringify(goal.constraints))throw Error('Stale delivery constraints')
  const items=requirements(tree,goal)
  if(goal.verification){
    const owner=items.find(c=>c.goal===goal.id)
    if(!owner)throw Error('Missing map owner')
    for(const r of mapped(tree.cwd,t,goal.verification))
      items.push({id:'map:'+r.id,goal:goal.id,revision:goal.revision,task:owner.task,dependencies:[],
        criterion:r.criterion+' ['+r.reason+']',file:r.file,hash:r.hash,state:'ready'})
  }
  if(!items.length||!items.some(c=>c.goal===goal.id))throw Error('Missing current contract')
  for(const c of items){
    if(c.goal===goal.id&&!tree.data.tasks.some(job=>job.id===c.task&&job.goalId===goal.id&&job.revision===goal.revision&&
      job.status==='completed'&&!job.retriedBy&&job.report?.verdict==='PASS'))throw Error('Missing business owner delivery')
    if(c.state!=='ready'||!c.file||!c.hash)throw Error('Business condition '+c.state)
    for(const cwd of c.generated&&!c.carried&&c.goal===goal.id?[t.space.cwd]:[tree.cwd,t.space.cwd]){
      const body=bytes(cwd,c.file)
      if(!body||digest(body)!==c.hash)throw Error('Business check changed')
    }
  }
  return {items,key:digest(Buffer.from(JSON.stringify(b.delivery?[items,b.delivery,goal.verification?.hash]:items)))}
}

export async function regress(tree:Tree,goal:Goal,t:Task,attempt:string,run:(file:string)=>Promise<Check>):Promise<BusinessEvidence>{
  const proof:BusinessEvidence={space:t.space?.id??'',revision:goal.revision,policy:'',candidate:t.baseline?.fingerprint??'',
    root:t.businessBase??'',attempt,checks:[],status:'blocked'}
  try {
    const plan=policy(tree,goal,t)
    proof.policy=plan.key
    proof.selection=plan.items.filter(c=>c.id.startsWith('map:')).map(c=>c.criterion)
    const evidence=new Map<string,Check>()
    for(const c of plan.items){
      const result=evidence.get(c.file!)??await run(c.file!)
      evidence.set(c.file!,result)
      if(!result.terminal||!result.outputHash||!result.commandHash||result.fingerprint!==proof.candidate||
        result.exitCode===undefined||!result.at||!result.output.trim())throw Error('Missing terminal business evidence')
      const count=(key:string)=>Number(result.output.match(new RegExp('^# '+key+' ([0-9]+)$','m'))?.[1])
      const total=count('tests'),pass=count('pass'),fail=count('fail')
      if(!total||pass+fail!==total||count('skipped')!==0||count('todo')!==0||count('cancelled')!==0||
        (fail===0?(!result.passed||result.exitCode!==0):(result.passed||result.exitCode!==1)))throw Error('Incomplete or unavailable Node test')
      proof.checks.push({key:[c.goal,c.revision,c.id].join('/'),file:c.file!,hash:c.hash!,outputHash:result.outputHash,
        commandHash:result.commandHash,passed:result.passed,exit:result.exitCode,at:result.at})
    }
    proof.status=proof.checks.every(x=>x.passed)?'passed':'failed'
  } catch(error){proof.reason=error instanceof Error?error.message.slice(0,160):'Unavailable check'}
  return proof
}

export function validateBusiness(tree:Tree,goal:Goal,t:Task){
  const p=t.businessProof
  if(!p||p.status==='blocked')throw Error(p?.reason??'Missing business evidence')
  const plan=policy(tree,goal,t)
  if(goal.deliveryPolicy?.mode==='owner'&&(!t.sessionId||tree.data.tasks.some(a=>a.goalId===goal.id&&a.revision===goal.revision&&
    a.role!=='acceptance'&&(a.sessionId===t.sessionId||a.space?.id===t.space?.id))))throw Error('Independent acceptance required')
  if(!t.space||p.space!==t.space.id||p.revision!==goal.revision||p.policy!==plan.key||
    p.root!==t.businessBase||p.candidate!==t.baseline?.fingerprint||
    projectFingerprintSync(t.space.cwd,t.auditLog??'')!==p.candidate||
    t.checks?.findLast(c=>c.suite==='node')?.id!==p.attempt||
    p.checks.length!==plan.items.length||plan.items.some((c,i)=>{
      const r=p.checks[i]
      return !r||r.key!==[c.goal,c.revision,c.id].join('/')||c.hash!==r.hash||r.file!==c.file||!r.outputHash||!r.commandHash
    }))throw Error('Stale or incomplete business evidence')
  return p
}

export function assertBusiness(tree:Tree,goal:Goal,t:Task){
  const p=validateBusiness(tree,goal,t)
  if(p.status!=='passed'||p.checks.some(r=>!r.passed||r.exit!==0))throw Error('Business regression failed')
}
