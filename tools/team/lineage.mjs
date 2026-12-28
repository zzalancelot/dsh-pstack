// Offline only. Never import evaluator code or execute benchmark projects.
import {readFileSync,readdirSync,lstatSync} from 'node:fs'
import {resolve,join,isAbsolute} from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {flow} from './metrics.mjs'
const read=p=>readFileSync(p,'utf8')
const json=p=>JSON.parse(read(p))
const rows=p=>read(p).trim().split('\n').map(JSON.parse)
const table=(cols,lines)=>[cols,cols.map(()=> '---'),...lines].map(row=>'| '+row.map(x=>String(x??'').replace(/[|\r\n]/g,' ')).join(' | ')+' |').join('\n')
export function match(root,v){
  if(!v?.file)return '·'
  if(isAbsolute(v.file)||v.file.split(/[\\/]/).some(x=>!x||x==='..'||x==='.'))throw Error('Unsafe path')
  let p=root
  for(const part of v.file.split('/')){
    p=join(p,part)
    const st=lstatSync(p,{throwIfNoEntry:false})
    if(!st)return '-'
    if(st.isSymbolicLink())throw Error('Unsafe snapshot')
  }
  const mode=lstatSync(p).mode
  const hash=createHash('sha256').update(String(mode)+'\0').update(readFileSync(p)).digest('hex')
  return hash===v.digest?'=':'×'
}
export function analyzeRun(dir){
  const file=name=>join(dir,name)
  const origin=Date.parse(read(file('started'))),end=origin+3600000
  const {marks}=json(file('score.json'))
  if(marks.length!==8||marks.some(m=>!/^g[1-8]$/.test(m.id)))throw Error('Expected eight gates')
  const store=file('project/.pstack/workspace-tasks')
  const names=readdirSync(store).filter(n=>n.endsWith('.json'))
  if(names.length!==1)throw Error('Ambiguous workspace')
  const {goals,tasks}=json(join(store,names[0]))
  const saved=rows(file('private/events')).filter(x=>x.kind==='saved'&&x.at>=origin&&x.at<end)
  const deliveries=rows(file('trace.jsonl')).filter(x=>x.type==='delivery')
  const verified=goals.filter(g=>g.status==='verified')
  const matrix=v=>marks.map(m=>match(file('snapshots/'+m.id),v)).join('')
  const detail=deliveries.map(e=>{
    const [,session,id,rev]=/^(.+)#(task-\d+)\/(\d+)$/.exec(e.evidence)??[]
    const s=saved.find(x=>x.session===session&&x.task===id&&x.revision===Number(rev)&&x.report==='PASS'&&x.status==='completed')
    const task=tasks.find(t=>t.id===id&&t.goalId===s?.goal&&t.revision===s.revision)
    if(!task)throw Error('Unmatched delivery '+id)
    const g=goals.find(g=>g.id===s.goal)
    const group=tasks.filter(t=>t.goalId===g.id&&t.revision===s.revision)
    const integrated=group.find(t=>t.integrated&&t.integrated.at<=end)
    const errors=group.filter(t=>t.status==='failed').map(t=>t.error??'')
    const reasons=[[/Integration conflict/,'合并冲突'],[/Verified output changed/,'已验版本变化'],[/Unavailable prerequisite/,'前置失败'],[/pstack_work\/report/,'报告失败'],[/20\/20/,'验收耗尽']].filter(([re])=>errors.some(x=>re.test(x))).map(([,label])=>label)
    const v=task.outputVersion??s.output
    return [e.at,e.ref,id,g.id,task.role,v?.file??(task.taskType==='research'?'调研':'无版本'),matrix(v),
      integrated?(integrated.integrated.paths.includes(v?.file)?'发布':'空或其他路径'):'—',g.status,reasons.join('、')||'—']
  })
  if(new Set(detail.map(r=>r[2])).size!==detail.length)throw Error('Repeated task delivery')
  const groupRows=verified.map(g=>{
    const group=tasks.filter(t=>t.goalId===g.id&&t.revision===g.revision)
    const outputs=group.filter(t=>t.outputVersion)
    return [g.id,detail.filter(x=>x[3]===g.id).map(x=>x[2]).join(','),group.flatMap(t=>t.integrated?.paths??[]).join(',')||'—',
      outputs.filter(t=>matrix(t.outputVersion).endsWith('=')).length+'/'+outputs.length]
  })
  const keys=[...new Set(marks.flatMap(m=>Object.keys(m.checks)))]
  const checks=keys.map(k=>[k,marks.map(m=>m.checks[k]===undefined?'·':m.checks[k]?'✓':'×').join('')])
  const {intervals,wallByReason:w}=flow(saved,origin,end)
  const waits=intervals.filter(i=>['pause','question'].includes(i.reason)).sort((a,b)=>a.start-b.start)
  let until=origin,total=0
  for(const i of waits){total+=Math.max(0,i.stop-Math.max(until,i.start));until=Math.max(until,i.stop)}
  const parked=new Set(waits.map(i=>i.task))
  const during=detail.filter(row=>!parked.has(row[2])&&waits.some(i=>i.start<=origin+row[0]*1000&&i.stop>origin+row[0]*1000)).length
  const questions=goals.flatMap(g=>g.approvals.filter(a=>a.kind==='question').map(a=>JSON.stringify([g.id,a.revision,a.question,a.choices])))
  const seconds=n=>((n??0)/1000).toFixed(2)
  return [`## ${dir.split('/').at(-1)}`,
    `交付 ${detail.length} 条，涉及 ${new Set(detail.map(x=>x[3])).size} 个 Goal，最终已验证 ${verified.length} 个。业务问题 ${questions.length} 个，同版本同选项精确重复 ${questions.length-new Set(questions).size} 个。`,
    `暂停 ${seconds(w.pause)} 秒，提问 ${seconds(w.question)} 秒，交集 ${seconds((w.pause??0)+(w.question??0)-total)} 秒，并集 ${seconds(total)} 秒。并集期间其他任务记录交付 ${during} 条。`,
    table(['秒','输入','任务','目标','角色','主产物','g1–g8','集成','目标终态','组内证据'],detail),
    table(['已验证','交付任务','集成路径','末轮吻合/有版本'],groupRows),
    table(['业务项','g1–g8'],checks)].join('\n\n')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 console.log('# 交付与快照逐项核对\n\n主产物按版本摘要核对，= 一致，× 不一致（可能含模式差异），- 缺文件，· 无版本或该轮未测。早于交付的轮次仅作基线。组内证据不等于单项因果。共享模式无独立集成标记。业务项 ✓ 为原评分通过，× 为未通过。\n')
 for(const dir of process.argv.slice(2))console.log(analyzeRun(dir)+'\n')
}
