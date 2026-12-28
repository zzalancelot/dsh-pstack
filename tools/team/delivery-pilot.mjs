import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,openSync,readFileSync,existsSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {admissions} from './telemetry.mjs'
import {ledger} from './ledger.mjs'
const [path,arm]=process.argv.slice(2)
if(!path||!['A','B'].includes(arm)||process.platform!=='darwin'||!process.env.TEAM_PROFILE||process.env.TEAM_LIVE!=='1017')throw Error('Need authorized macOS pilot, profile, fresh directory and A or B')
process.umask(0o077)
const base=resolve(path),cwd=join(base,'project'),home=join(base,'private')
mkdirSync(base);mkdirSync(cwd)
const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','user.name=pilot','-c','user.email=local@invalid',...args],{cwd})
git('init','-q');git('commit','--allow-empty','-qm','baseline')
const fd=openSync(join(base,'host.log'),'wx')
const origin=Date.now()
writeFileSync(join(base,'started'),new Date(origin).toISOString())
const proc=spawn(process.execPath,[fileURLToPath(new URL('./host.mjs',import.meta.url))],{cwd,stdio:['pipe',fd,fd],
  env:{...process.env,TEAM_TRIAL:arm,TEAM_ARM:'S',TEAM_HOME:home,TEAM_WORKSPACE:'git',TEAM_BUDGET:'equal',TEAM_APPROVE_STANDARD:'1'}})
const closed=once(proc,'exit')
const text='实现 scale.mjs，命名导出 scale(n) 对有限数字返回三倍，非有限数字抛 TypeError。作为单个可发布交付，验收示例包括 scale(2) 为 6、scale(-1) 为 -3、scale(Infinity) 抛出 TypeError。请补充自动化测试并验证。'
proc.stdin.write(JSON.stringify({type:'human',id:'pilot',at:0,text})+'\n')
const read=()=>existsSync(join(home,'events'))?readFileSync(join(home,'events'),'utf8').split('\n').slice(0,-1).map(JSON.parse):[]
try{
  while(Date.now()-origin<590000&&proc.exitCode===null){
    await wait(1000)
    const events=read()
    const last=events.findLast(e=>e.kind==='saved')
    if(last&&['failed','cancelled','verified'].includes(last.state))break
    if(events.some(e=>e.kind==='failed'||e.model&&e.model!=='deepseek-v4.1-flash-1017'))break
  }
}finally{
  proc.stdin.end()
  const timer=setTimeout(()=>proc.kill(),8000)
  await closed
  clearTimeout(timer)
}
const events=read(),end=Date.now()
const tasks=[...new Map(events.filter(e=>e.kind==='saved').map(e=>[e.task,e])).values()]
const result={arm,seconds:(end-origin)/1000,state:events.findLast(e=>e.kind==='saved')?.state,
  tasks:tasks.map(t=>[t.role,t.qa,t.status,t.proof]),upgrades:events.filter(e=>e.kind==='upgrade').length,
  seats:admissions(events),archive:ledger(home,origin,end),tokens:events.filter(e=>e.kind==='assistant').reduce((n,e)=>n+(e.tokens??0),0),
  work:events.filter(e=>e.kind==='work').length,outOfRange:events.filter(e=>e.kind==='work'&&!(e.start>=origin&&e.end<=end&&e.start<=e.end)).length,
  published:existsSync(join(cwd,'scale.mjs')),denials:events.filter(e=>e.kind==='scopeDenied').length}
console.log(JSON.stringify(result))
if(!result.tokens||!result.state)process.exitCode=1
