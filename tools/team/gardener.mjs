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
  return {id:t.id,goal:t.goalId,revision:t.revision,stage:t.phase??t.role,tool:error.match(/^([a-z_]+(?:\/\w+)?) 连续失败/)?.[1]??null,
    kind,upstream,linked:!!conditions.length,locked:!!t.selfTests?.length,missing,repair:t.repairOf}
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
  return {linked:linked.length,locked:linked.filter(r=>r.locked).length,early:early.length,access:access.length,
    incomplete:access.filter(r=>r.missing).length,downstream:rows.filter(r=>r.upstream).length,
    ranking:Object.entries(ranking).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])),
    suggestions:[...access.some(r=>r.missing)?['Review exact example registration']:[],...rows.some(r=>r.upstream)?['Inspect prerequisite termination before retry']:[]]}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(summary(process.argv.slice(2).flatMap(readRun))))
