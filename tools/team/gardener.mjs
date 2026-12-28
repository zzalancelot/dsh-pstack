import {readFileSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
export function classify(t,goal){
  const conditions=goal?.business?.items.filter(c=>goal.revision===t.revision&&c.self&&c.author===t.id&&!c.carried)??[]
  const missing=conditions.some(c=>!t.writeScopes?.includes(c.file))
  const error=t.stopReason||t.error||'',check=t.checks?.at(-1)
  const absent=/^pstack_check.*连续失败/.test(error)&&check?.output?.includes('Missing authorized owner case')
  const upstream=error.match(/(?:Missing prerequisite checkpoint|Unavailable prerequisite): (task-\d+)/)?.[1]
  const kind=t.status!=='failed'?null:upstream?'dependency':absent?'case-access':
    /approved assignment|permission|denied|授权/i.test(error)?'permission':
    /checkpoint|resume|recovery/i.test(error)?'recovery':
    /budget|limit|timeout|超时|上限/i.test(error)?'resource':
    /连续失败|register|protocol/i.test(error)?'protocol':
    t.businessProof?.status==='failed'?'business':/implementation|compile|syntax/i.test(error)?'implementation':
    /model|transport/i.test(error)?'model':'unknown'
  const module=t.contractTask?'qa':t.role==='acceptance'?'integration':t.businessReview?'repair':t.outputFile?.split('/').length>1?t.outputFile.split('/')[0]:'root'
  return {module,repaired:t.role==='repair'&&t.status==='completed'&&goal?.status==='verified'&&goal.revision===t.revision,id:t.id,goal:t.goalId,revision:t.revision,stage:t.phase??t.role,tool:error.match(/^([a-z_]+(?:\/\w+)?) 连续失败/)?.[1]??null,
    kind,upstream,linked:!!conditions.length,locked:!!t.selfTests?.length,validLock:!!conditions.length&&conditions.every(c=>t.selfTests?.some(s=>s.revision===t.revision&&s.file===c.file&&s.base===t.space?.base)),registered:!!t.sessionId&&!!t.plan&&!!t.writeScopes?.length,missing,repair:t.repairOf}
}
export function readRun(dir){
  const root=join(dir,'project/.pstack/workspace-tasks')
  return readdirSync(root).filter(n=>n.endsWith('.json')).sort().flatMap(n=>{
    const {tasks,goals}=JSON.parse(readFileSync(join(root,n),'utf8'))
    return tasks.map(t=>classify(t,goals.find(g=>g.id===t.goalId)))
  })
}
export function summary(rows){
  const linked=rows.filter(r=>r.linked),early=linked.filter(r=>!r.locked&&r.kind)
  const access=early.filter(r=>r.kind==='case-access')
  const ranking={}
  for(const r of rows.filter(r=>r.kind&&!r.upstream)){
    const key=[r.kind,r.tool??r.stage].join('/')
    ranking[key]=(ranking[key]??0)+1
  }
  return {linked:linked.length,current:linked.filter(r=>r.validLock).length,registered:linked.filter(r=>r.registered).length,omitted:linked.filter(r=>r.registered&&r.missing).length,locked:linked.filter(r=>r.locked).length,early:early.length,access:access.length,
    incomplete:access.filter(r=>r.missing).length,downstream:rows.filter(r=>r.upstream).length,
    ranking:Object.entries(ranking).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])),
    suggestions:[...access.some(r=>r.missing)?['Review exact example registration']:[],...rows.some(r=>r.upstream)?['Inspect prerequisite termination before retry']:[]]}
}
const actions={
 'case-access':['Check assigned scopes before baseline capture','Register implementation alone and verify prepared evidence'],
 protocol:['Document a bounded correction for the repeated tool','Replay malformed arguments twice and assert safe refusal'],
 dependency:['Review the prerequisite and checkpoint declarations','Cancel a holder before its checkpoint and check dependent state'],
 permission:['Review denial routing without expanding authority','Reject upgrades and check for zero writes'],
 business:['Inspect the failed scenario and related repair','Rerun the pinned scenario after a repair'],
 recovery:['Review the retained recovery record','Replay a restart twice and compare file hashes']
}
export function compare(before,after,module){
 const groups=rows=>{
   const selected=rows.filter(r=>!module||r.module===module)
   const buckets=new Map()
   for(const r of selected){
     if(!Object.hasOwn(actions,r.kind))continue
     const key=[r.module,r.kind,r.tool??r.stage].join('/')
     if(!buckets.has(key))buckets.set(key,[])
     buckets.get(key).push(r)
   }
   return {selected,buckets}
 }
 const a=groups(before),b=groups(after)
 const out=[]
 for(const key of new Set([...a.buckets.keys(),...b.buckets.keys()])){
   const x=a.buckets.get(key)??[],y=b.buckets.get(key)??[]
   if(Math.max(x.length,y.length)<2)continue
   const row=y[0]??x[0], [proposal,regression]=actions[row.kind]
   const related=new Set(y.map(e=>[e.run,e.goal,e.revision,e.id].join(':')))
   const repairs=b.selected.filter(e=>e.repair&&related.has([e.run,e.goal,e.revision,e.repair].join(':')))
   out.push({key,proposal,regression,before:x.length,after:y.length,delta:y.length-x.length,
    evidence:y.slice(0,5).map(r=>[r.run,r.goal,r.id,r.revision]),repairs:repairs.length,recovered:repairs.filter(r=>r.repaired).length,
    status:y.length>=2?'review-required':b.selected.some(r=>r.module===row.module)?'retired':'unobserved'})
 }
 return out.sort((x,y)=>y.after-x.after||x.key.localeCompare(y.key))
}
export const cohort=dirs=>dirs.flatMap((dir,run)=>readRun(dir).map(row=>({...row,run})))
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
{
 const args=process.argv.slice(2),cut=args.indexOf('--after')
 console.log(JSON.stringify(cut<0?summary(cohort(args)):compare(cohort(args.slice(0,cut)),cohort(args.slice(cut+1)),process.env.GARDENER_MODULE)))
}
