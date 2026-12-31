import {createHash} from 'node:crypto'
import {lstatSync,realpathSync,statSync} from 'node:fs'
import {join} from 'node:path'
import type {Goal,Task,Tree} from './workspace-domain.mjs'
import {projectFingerprint} from './project-checks.mjs'
import {safePath} from './workspace-scopes.mjs'
import {verificationFingerprint} from './task-verification.mjs'
import {unfinished} from './workspace-state.mjs'

type Reference=NonNullable<Task['carried']>[number]
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
function origin(tree:Tree){
  const root=realpathSync(tree.cwd),stat=statSync(root)
  return digest([tree.session.id,root,stat.dev,stat.ino])
}
const products=(t:Task)=>t.recheckFiles??(t.outputFile?[t.outputFile]:t.writeScopes)
const latest=(t:Task)=>[...new Map(t.checks?.map(c=>[c.suite,c])).values()]
const exact=(tree:Tree,file:string)=>safePath(tree.cwd,file)&&lstatSync(join(tree.cwd,file),{throwIfNoEntry:false})?.isFile()

// Only a settled host observation can mint this identity. Never reconstruct a
// missing proof from the presence of a file, a prior prompt or a report alone.
export function deliveryIdentity(tree:Tree,t:Task){
  const checks=latest(t)
  if(!t.parallelId||t.memberId||t.role!=='worker'||!t.sessionId||t.status!=='completed'||t.report?.verdict!=='PASS'||
    t.retriedBy||t.stopReason||!t.report.evidence?.trim()||!checks.length||
    checks.some(c=>!c.id||!c.terminal||!c.passed||!c.fingerprint||!c.outputHash||c.suite==='inventory')||
    (t.outputFile&&t.outputVersion?.file!==t.outputFile))return
  return digest([origin(tree),t.goalId,t.revision,t.id,t.sessionId,t.parallelId,t.prompt,t.criteria,t.report,t.outputVersion,
    t.nodeScope,t.writeScopes,t.readFiles,t.plannedDependencies,t.carried,t.recheckFiles,checks,...(t.replacementBase?[t.replacementBase]:[])])
}

function reference(t:Task):Reference{
  const checks=latest(t)
  // Optional diagnostics remain historical. Only a complete Node run can
  // renew a delivery with an identifiable, owned regression test.
  const projectNode=t.nodeScope==='project'&&checks.some(c=>c.suite==='node'&&!c.testFiles)&&
    (checks.length===1||checks.every(c=>c.suite==='node'||c.suite==='custom')&&
      !t.mandatorySuites?.some(s=>s!=='node')&&t.writeScopes.some(p=>/\.test\.[cm]?js$/.test(p)))
  return {...(projectNode?{projectNode:true}:{}),goalId:t.goalId!,revision:t.revision!,taskId:t.id,...(t.deliveryProof?{proof:t.deliveryProof}:{}),files:products(t),checks:checks.map(c=>c.id)}
}
// Revisions and retries keep immutable snapshots. Appending a new recheck
// to the successor must never mutate a historical task.
export function copyDeliveryLinks(source:Task,target:Task){
  if(!source.carried&&!source.continuesTaskId)return
  if(source.continuesTaskId)target.continuesTaskId=source.continuesTaskId
  if(source.priorRevision)target.priorRevision=source.priorRevision
  if(source.carried)target.carried=structuredClone(source.carried)
  if(source.recheckFiles)target.recheckFiles=[...source.recheckFiles]
  if(source.readFiles)target.readFiles=[...source.readFiles]
}

export function bindDeliveries(tree:Tree,goal:Goal,tasks:Task[],hint?:string){
  const previous=tree.data.goals?.at(-1)
  const explicit=hint!==undefined||tasks.some(t=>t.continuesTaskId)
  if(!goal.teamId)goal.parallelOrigin=origin(tree)
  const unrelated=/新话题|另一个问题|换个话题|不要沿用|忽略上|不相关|无关任务|\b(?:new topic|unrelated|ignore previous)\b/i.test(goal.original)
  const continuing=/(?:重派|复用|上轮|上一轮|前一轮|继续|接着|重新|重试|previous|resume|follow.up|retry|reuse)/i.test(goal.original)
  if(!explicit&&(!continuing&&!goal.followUpOf||unrelated||goal.teamId||previous?.teamId))return
  if(!previous?.parallel||unrelated||goal.teamId||previous.teamId||
      (hint!==undefined&&hint!=='last'&&hint!==previous.id)||(!hint&&!goal.followUpOf&&!continuing)||
      tree.data.coordinatorSessionId!==tree.session.id||previous.parallelOrigin!==goal.parallelOrigin){
    if(explicit)throw Error('Expected the preceding related parallel goal in this workspace')
    return
  }
  const old=tree.data.tasks.filter(t=>t.goalId===previous.id&&t.revision===previous.revision&&!t.retriedBy&&!t.expanded)
  const sources=old.filter(t=>t.parallelId&&t.role==='worker')
  const consumers=sources.filter(t=>t.plannedDependencies?.length||t.carried?.length)
  if(!explicit&&(!consumers.length||(!goal.followUpOf||!continuing)&&!consumers.some(s=>s.dependencyFailure)))return
  if(!['failed','verified'].includes(previous.status)||old.some(unfinished)){
    if(explicit||consumers.some(s=>tasks.some(t=>t.parallelId===s.parallelId)))throw Error('Wait for previous parallel deliveries to settle')
    return
  }
  const replacements=new Map<string,Task>()
  for(const t of tasks){
    const candidates=sources.filter(s=>s.parallelId===t.parallelId||t.outputFile&&t.outputFile===s.outputFile||
      t.continuesTaskId===s.id||(!t.continuesTaskId&&s.status==='failed'&&t.parallelId?.startsWith(s.parallelId!)&&/^[-_]?\d+$/.test(t.parallelId.slice(s.parallelId!.length))))
    if(!candidates.length&&!t.continuesTaskId)continue
    const source=candidates[0]
    if(!source||candidates.length!==1||replacements.has(source.id)||t.continuesTaskId&&source.id!==t.continuesTaskId)
      throw Error('Ambiguous or stale prior task. Specify continuesTaskId from the preceding revision.')
    if(source.outputFile&&t.outputFile&&source.outputFile!==t.outputFile)throw Error('Changed prior delivery target')
    t.continuesTaskId=source.id
    t.priorRevision=previous.revision
    replacements.set(source.id,t)
    if(t.parentReadOnly&&(!source.parentReadOnly||source.recheckFiles)){
      const files=products(source)
      if(!files.length||!files.every(p=>exact(tree,p)))throw Error('Recheck needs exact existing deliverables')
      t.recheckFiles=[...files]
      t.readFiles=[...new Set([...files,...source.readFiles??[]])]
    }else if(source.outputFile&&!t.outputFile)throw Error('Retain the previous outputFile or use a readOnly recheck')
  }
  if(!replacements.size){
    if(explicit||consumers.some(s=>s.dependencyFailure)&&tasks.some(t=>t.plannedDependencies?.length))
      throw Error('No matching prior assignment. Specify continuesTaskId.')
    return
  }
  goal.followUpOf=previous.id
  if(consumers.some(s=>s.dependencyFailure&&!replacements.has(s.id))&&tasks.some(t=>!t.continuesTaskId&&t.plannedDependencies?.length))
    throw Error('Ambiguous downstream assignment. Specify continuesTaskId.')
  for(const s of sources){
    const next=replacements.get(s.id)
    if(!next)continue
    const deps=new Set(next.plannedDependencies)
    const carried=[...s.carried??[]]
    for(const id of s.plannedDependencies??[]){
      const source=sources.find(p=>p.id===id)
      if(!source)throw Error('Unknown prior dependency')
      const replacement=replacements.get(id)
      if(replacement){
        if(tasks.indexOf(replacement)>=tasks.indexOf(next))throw Error('Order replacement before dependent')
        deps.add(replacement.id)
      }else carried.push(reference(source))
    }
    if(deps.size){
      next.dependencies=next.plannedDependencies=[...deps]
      next.blockers=[...new Set([...next.blockers??[],...deps])]
    }
    if(carried.length){
      next.carried=carried
      next.readFiles=[...new Set([...next.readFiles??[],...carried.flatMap(c=>c.files)])]
      if(next.outputFile&&next.readFiles.includes(next.outputFile))throw Error('Prior delivery is read-only')
    }
    if(deps.size||carried.length)next.status='parked'
    goal.history.push({event:'delivery-link',at:Date.now(),detail:{taskId:next.id,prior:reference(s),dependencies:[...deps],carried:structuredClone(carried)}})
  }
}

// A failed artifact may be salvaged only by a separate completed check job.
// Bind the new receipt at dependency release, never the failed author's bytes alone.
export function bindRechecks(tree:Tree,t:Task){
  if(!t.continuesTaskId)return
  for(const id of t.plannedDependencies??[]){
    const source=tree.data.tasks.find(p=>p.id===id&&p.goalId===t.goalId&&p.revision===t.revision)
    if(source?.recheckFiles&&!t.carried?.some(c=>c.taskId===id))
      (t.carried??=[]).push(reference(source))
  }
}

// A completed replacement may renew project coverage for a sibling. Its
// pre-grant tree must be exactly the one verified by that sibling.
async function renewedByPeer(tree:Tree,owner:Task,source:Task,output?:string){
  if(latest(source).length>1&&!source.writeScopes.some(p=>/\.test\.[cm]?js$/.test(p)&&exact(tree,p)))return false
  const protectedFiles=[...source.writeScopes,...source.readFiles??[],...products(source),...source.inputs?.map(i=>i.file)??[],
    'package.json','package-lock.json','pstack.checks.json']
  for(const id of owner.plannedDependencies??[]){
    const peer=tree.data.tasks.find(t=>t.id===id&&t.goalId===owner.goalId&&t.revision===owner.revision)
    const base=peer?.replacementBase
    if(!peer||!base||!peer.continuesTaskId||!peer.deliveryProof||deliveryIdentity(tree,peer)!==peer.deliveryProof||
      peer.nodeScope!=='project'||latest(source).some(c=>c.fingerprint!==base.before)||
      base.paths.some(p=>p===output||!exact(tree,p)||!peer.writeScopes.includes(p)||
        protectedFiles.some(f=>p===f||p.startsWith(f+'/')||f.startsWith(p+'/'))))continue
    const node=latest(peer).find(c=>c.suite==='node')
    if(!node||node.testFiles)continue
    const part={paths:base.paths,rest:''}
    const full=await projectFingerprint(tree.cwd,source.auditLog,undefined,undefined,output,part)
    if(part.rest===base.rest&&node.fingerprint===full){
      const goal=tree.data.goals?.find(g=>g.id===owner.goalId)
      const detail={taskId:owner.id,source:source.id,replacement:peer.id,check:node.id,fingerprint:full}
      if(goal&&!goal.history.some(h=>h.event==='delivery-renewed'&&digest(h.detail)===digest(detail)))
        goal.history.push({event:'delivery-renewed',at:Date.now(),detail})
      return true
    }
  }
  return false
}

// Never credit the old project result for a changed project. A publisher
// that created exactly one new output can supply a fresh full Node result.
// Compare the entire earlier tree first, including its original index.
async function refreshedProject(tree:Tree,task:Task,source:Task,ref:Reference,current:string,checking:boolean){
  if(!ref.projectNode)return false
  const owners=task.role==='acceptance'?tree.data.tasks.filter(t=>t.goalId===task.goalId&&t.revision===task.revision&&
    !t.retriedBy&&t.status==='completed'&&t.report?.verdict==='PASS'&&t.carried?.some(r=>r.proof===ref.proof)):[task]
  for(const owner of owners){
    const file=owner.outputFile
    if(await renewedByPeer(tree,owner,source))return true
    if(!file||owner.outputBefore!==null||!owner.writeScopes.includes(file)||!exact(tree,file)||
      [...source.readFiles??[],...source.writeScopes].some(p=>file===p||file.startsWith(p+'/')))continue
    if(!(latest(source).length===1&&await projectFingerprint(tree.cwd,source.auditLog,undefined,undefined,file)===latest(source)[0]?.fingerprint)&&
      !await renewedByPeer(tree,owner,source,file))continue
    if(checking&&task===owner&&owner.granted)return true
    const check=owner.checks?.findLast(c=>c.suite==='node')
    if(owner.nodeScope==='project'&&check?.terminal&&check.passed&&!check.testFiles&&check.outputHash&&check.fingerprint===current)return true
  }
  return false
}

function precedingAssignment(tree:Tree,goal:Goal,task:Task){
  if(!task.continuesTaskId||!goal.parallel||goal.teamId||task.goalId!==goal.id||
    tree.data.coordinatorSessionId!==tree.session.id||goal.parallelOrigin!==origin(tree))return
  const prior=tree.data.goals?.find(g=>g.id===goal.followUpOf)
  if(!prior?.parallel||prior.teamId||prior.revision!==task.priorRevision||prior.parallelOrigin!==goal.parallelOrigin||
      !['failed','verified'].includes(prior.status))return
  const original=tree.data.tasks.find(t=>t.goalId===prior.id&&t.id===task.continuesTaskId&&t.revision===prior.revision&&
    t.parallelId&&t.role==='worker'&&!t.memberId&&!t.retriedBy)
  return original?{prior,original}:undefined
}

// Keep the current assignment authoritative. Never send previous tool output,
// command scripts, reports, stop policy, grants or unrelated worker history.
export function priorAssignment(tree:Tree,goal:Goal,task:Task){
  const source=precedingAssignment(tree,goal,task)
  if(!source)return
  const {prior,original}=source
  const outputs=new Set([...(original.createdFiles??[]).map(c=>c.file),
    ...(original.activity??[]).flatMap(a=>a.file&&['write','edit'].includes(a.tool)?[a.file]:[])])
  if(original.outputVersion)outputs.add(original.outputVersion.file)
  return {
    goalId:prior.id,revision:prior.revision,taskId:original.id,job:original.parallelId,
    historicalObjective:original.prompt,status:original.status,
    observedFiles:[...outputs].filter(p=>exact(tree,p)),
    targets:[...new Set([...(original.outputFile?[original.outputFile]:[]),...original.writeScopes])],
    checks:latest(original).map(({id,suite,passed,terminal,exitCode})=>({id,suite,passed,terminal,exitCode})),
    rule:'Historical facts only. Follow the CURRENT assignment. Resolve its references against this same deliverable. Read the relevant files first and verify the requested behavior on their actual entry point. Do not substitute an unrelated module. Old commands, stops, negative runs, write grants and approvals are inactive. Never repeat previous effects. If the link is unclear, report BLOCKED.'
  }
}

export async function changedDelivery(tree:Tree,task:Task,checking=false){
  if(!task.carried?.length&&!task.continuesTaskId)return
  const stale='Unverified or changed previous delivery. Dispatch an explicit recheck or replacement: '
  try{
    const goal=tree.data.goals?.find(g=>g.id===task.goalId)
    if(!goal||goal.parallelOrigin!==origin(tree)||tree.data.coordinatorSessionId!==tree.session.id)return stale+task.id
    if(task.continuesTaskId){
      const source=precedingAssignment(tree,goal,task)
      if(!source)return stale+task.continuesTaskId
      const {prior,original}=source
      // Reconstruct required edges from the previous revision too. A lost
      // reference after reload cannot silently become a smaller graph.
      for(const id of original.plannedDependencies??[]){
        const replacement=tree.data.tasks.find(t=>t.goalId===goal.id&&t.revision===goal.revision&&
          t.continuesTaskId===id&&!t.retriedBy)
        if(replacement){
          if(!task.plannedDependencies?.includes(replacement.id)||replacement.status!=='completed'||
            replacement.report?.verdict!=='PASS'||replacement.recheckFiles&&!task.carried?.some(c=>c.taskId===replacement.id))
            return stale+id
        }else if(!task.carried?.some(c=>c.taskId===id&&c.goalId===prior.id))return stale+id
      }
      for(const ref of original.carried??[])
        if(!task.carried?.some(c=>c.taskId===ref.taskId&&c.proof===ref.proof))return stale+ref.taskId
    }
    if(task.recheckFiles&&!task.recheckFiles.every(p=>exact(tree,p)))return stale+task.id
    for(const ref of task.carried??[]){
      const prior=tree.data.goals?.find(g=>g.id===ref.goalId)
      const source=tree.data.tasks.find(t=>t.id===ref.taskId&&t.goalId===ref.goalId&&t.revision===ref.revision)
      if(!prior||prior.revision!==ref.revision||prior.parallelOrigin!==goal.parallelOrigin||
        (prior===goal?!source?.recheckFiles:!['failed','verified'].includes(prior.status))||!source||!ref.proof||source.deliveryProof!==ref.proof||
        deliveryIdentity(tree,source)!==ref.proof||digest(reference(source))!==digest(ref)||
        !ref.files.length||!ref.files.every(p=>exact(tree,p)))return stale+ref.taskId
      const current=await verificationFingerprint(tree.cwd,source)
      if(latest(source).some(c=>c.fingerprint!==current)&&!await refreshedProject(tree,task,source,ref,current,checking))
        return stale+ref.taskId+(ref.projectNode?' If only your new output changed, rerun pstack_check suite=node checkScope=project.':'')
    }
  }catch{return stale+task.id}
  return undefined
}

// Normalize only an explicit reference to an existing prerequisite. A worker
// reuse request with instructions or scheduling controls stays a real job.
type Plan=ReturnType<typeof import('./parallel-work.mjs').parallelPlan>
const newWork=/复核|补测|重验|再验|重新|更新|修改|续写|继续|检查|验证|补充|追加|新增|添加|执行|重跑|完善|写入|生成|重算|再做|(?:并|请|再|另|需要)修复|\b(?:check|review|verify|validate|run|update|add|edit|write|change|continue)\b/i
function legacyReference(text:string,job:string){
  // Accept an entire old-style reference, never a prefix of a new assignment.
  // The optional parenthesis describes the completed prerequisite only.
  const request=text.trim().replace(/[。.]$/,'')
  const zh=request.replace(/\s+/g,'').replace(/^(仅?复用|沿用)(.*)$/,(_,verb:string,body:string)=>
    verb+(body.startsWith(job)?body.slice(job.length):body))
  if(/^(?:仅?复用|沿用)(?:原|上轮|已有|已完成)?(?:的)?(?:交付物?|产物|成果)(?:[（(][^()（）;；。]*已完成[）)]|[，,](?:上轮)?已完成)?(?:[，,]?(?:不重做|无需重做|不再开发))?$/.test(zh))return true
  const en=request.toLowerCase().replace(/^reuse\s+(?:the\s+)?/,'')
  return en!==request.toLowerCase()&&/^(?:(?:existing|previous|completed) )?(?:delivery|deliverable|output|artifact)(?: only| unchanged| without rework)?$/.test(
    en.startsWith(job.toLowerCase()+' ')?en.slice(job.length+1):en)
}
export function deliveryPlan(plan:Plan,input:unknown,enabled:boolean){
  const reused:NonNullable<Goal['reusedDeliveries']>=[]
  if(!Array.isArray(input))throw Error('Expected parallel assignments')
  for(const [index,row] of plan.entries()){
    if(row.reuseDelivery===false||!row.reuseDelivery&&!row.reuseTaskId)continue
    const consumers=plan.filter(c=>c.dependencies.includes(row.id)).map(c=>c.id)
    const reference=enabled&&row.reuseTaskId&&!newWork.test(row.prompt)&&consumers.length&&!row.hold&&!plan.some(c=>c.afterCheckpoint===row.id)&&
      Object.keys(input[index]).every(k=>['id','prompt','reuseTaskId','reuseDelivery'].includes(k))
    if(row.reuseDelivery&&!reference)throw Error('Delivery reuse needs followUpOf, a source task and downstream dependencies only')
    if(!reference||!row.reuseTaskId||!(row.reuseDelivery??legacyReference(row.prompt,row.id)))continue
    reused.push({job:row.id,taskId:row.reuseTaskId,consumers,files:[]})
  }
  if(!reused.length)return {plan,reused}
  const active=(id:string)=>!reused.some(r=>r.job===id)
  return {plan:plan.filter(r=>active(r.id)).map(r=>({...r,dependencies:r.dependencies.filter(active)})),reused}
}

export async function validateReusedDeliveries(tree:Tree,goal:Goal,tasks:Task[]){
  for(const alias of goal.reusedDeliveries??[]){
    const source=tree.data.tasks.find(t=>t.id===alias.taskId&&t.goalId===goal.followUpOf&&t.parallelId===alias.job)
    if(!source||!source.deliveryProof||deliveryIdentity(tree,source)!==source.deliveryProof||
        tasks.some(t=>t.continuesTaskId===source.id))throw Error('Expected a verified previous delivery for '+alias.job)
    const ref=reference(source)
    for(const job of alias.consumers){
      const consumer=tasks.find(t=>t.parallelId===job)
      if(!consumer?.carried?.some(c=>digest(c)===digest(ref)))throw Error('Expected the same prior delivery dependency for '+job)
    }
    const current=await verificationFingerprint(tree.cwd,source)
    if(!ref.files.length||!ref.files.every(p=>exact(tree,p))||latest(source).some(c=>c.fingerprint!==current))
      throw Error('Unverified or changed previous delivery: '+alias.taskId)
    alias.files=[...new Set([...ref.files,...source.writeScopes])]
    if(tasks.some(t=>t.outputFile&&alias.files.includes(t.outputFile)))throw Error('Prior delivery is read-only')
  }
}
