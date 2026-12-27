// Short live load, separate from the V5 evaluator. One new private directory per run.
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,readFileSync,writeFileSync,existsSync,openSync,lstatSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {throughput,flow} from './metrics.mjs'
import {ledger} from './ledger.mjs'

if(process.env.TEAM_LIVE!=='1017'||!process.env.TEAM_PROFILE||!process.argv[2]||Number(process.versions.node.split('.')[0])<24)
  throw Error('Set TEAM_LIVE=1017 and TEAM_PROFILE, use Node 24+ and a fresh output path')
process.umask(0o077)
const dir=resolve(process.argv[2]),project=join(dir,'project'),home=join(dir,'private')
mkdirSync(dir)
mkdirSync(project)
const fd=openSync(join(dir,'host.log'),'wx')
const child=spawn(process.execPath,[fileURLToPath(new URL('./host.mjs',import.meta.url))],{
  cwd:project,env:{...process.env,TEAM_HOME:home,TEAM_APPROVE_STANDARD:'1',TEAM_ARM:'E',TEAM_BUDGET:'low',TEAM_RESIZE:'burst'},
  stdio:['pipe',fd,fd]})
const closed=once(child,'exit')
const schedule=[[0,[1,2,3]],[12,[4]],[24,[5]],[36,[6]]]
const jobs=schedule.flatMap(([,ids])=>ids)
const marks=[],origin=Date.now(),duration=240
const events=()=>existsSync(join(home,'events'))?readFileSync(join(home,'events'),'utf8').split('\n').slice(0,-1).map(JSON.parse):[]
function probe(i){
  const file=join(project,'unit'+i+'.mjs')
  const suite=join(project,'unit'+i+'.test.mjs')
  if([file,suite].some(p=>!existsSync(p)||!lstatSync(p).isFile()||lstatSync(p).size>65536))return false
  const code=`import assert from 'node:assert/strict'
import {run} from './unit${i}.mjs'
for(const x of [-2,0,3.75])assert.equal(run(x),x+${i})
for(const x of [Infinity,-Infinity,NaN,'3',true,null,{},[]])assert.throws(()=>run(x),TypeError)
console.log('ok')`
  const check=spawnSync(process.execPath,['--permission','--allow-fs-read='+file,'--input-type=module','-'],
    {cwd:project,env:{},timeout:1500,killSignal:'SIGKILL',input:code,encoding:'utf8',maxBuffer:16384})
  return check.status===0 && check.stdout.trim()==='ok'
}
writeFileSync(join(dir,'plan.json'),JSON.stringify({origin,duration,schedule,budget:'low',resize:[[12,1],[40,2]]}))
try{
  let next=0
  for(let s=0;s<=duration;s+=3){
    await wait(Math.max(0,origin+1000*s-Date.now()))
    if(child.exitCode!==null||child.signalCode)throw Error('Host exited before deadline')
    if(schedule[next]?.[0]===s){
      const [at,ids]=schedule[next++]
      const text='独立工程单，一次 pstack_task_parallel 派发，可自由改派，省略 memberId，每单填 outputFile。'+
        ids.map(i=>'创建 unit'+i+'.mjs 和 unit'+i+'.test.mjs，导出命名函数 run 对有限数字加 '+i+'，其他输入抛 TypeError，使用 node:test 写正反例并实际运行。').join(' ')
      child.stdin.write(JSON.stringify({id:'input'+next,type:'human',at,text})+'\n')
    }
    if(s%30===0&&s>0){
      const checks=Object.fromEntries(jobs.map(i=>['unit'+i,probe(i)]))
      marks.push({at:(Date.now()-origin)/1000,checks})
      console.log(s,Object.values(checks).filter(Boolean).length)
    }
  }
} finally { child.stdin.end() }
const [code]=await closed
const trace=events(),caps=trace.filter(x=>x.kind==='capacity')
const result={code,marks,business:throughput(marks,marks.at(-1).at,null),
  flow:flow(trace.filter(x=>x.kind==='saved'),origin,Date.now()),
  changes:caps.filter(x=>x.action==='resize'),overLimit:caps.filter(x=>x.action==='acquire'&&x[x.resource]>x.limits[x.resource]).length,
  archive:ledger(home,origin,Date.now())}
writeFileSync(join(dir,'results.json'),JSON.stringify(result,null,2))
if(code!==0)process.exitCode=1
