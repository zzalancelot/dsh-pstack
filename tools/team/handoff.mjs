import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,openSync,readFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {execFileSync} from 'node:child_process'
if(!process.argv[2]||!process.env.TEAM_PROFILE||process.env.TEAM_LIVE!=='1017')throw Error('Need live authorization, profile and fresh directory')
process.umask(0o077)
const base=resolve(process.argv[2]),cwd=join(base,'project'),home=join(base,'private')
mkdirSync(base);mkdirSync(cwd)
execFileSync('git',['init','-q'],{cwd})
const fd=openSync(join(base,'host.log'),'wx')
const proc=spawn(process.execPath,[fileURLToPath(new URL('./host.mjs',import.meta.url))],{cwd,stdio:['pipe',fd,fd],
  env:{...process.env,TEAM_ARM:'S',TEAM_HOME:home,TEAM_WORKSPACE:'git',TEAM_BUDGET:'equal',TEAM_APPROVE_STANDARD:'1'}})
const closed=once(proc,'exit')
const origin=Date.now()
let state=0,target,parked,urgent,resumed,verified=false
function inject(text){
  state++
  proc.stdin.write(JSON.stringify({type:'human',id:'q'+state,at:(Date.now()-origin)/1000,text})+'\n')
}
inject('用 pstack_task_parallel 只派给成员 A 一项开发，memberId=A，outputFile 为 range.mjs。实现命名导出 range(a,b) 生成闭区间整数数组，非整数、逆序或长度超过一千抛 RangeError，补 range.test.mjs 的 node:test 正反例并运行。')
try{
  while(Date.now()-origin<300000&&proc.exitCode===null){
    await wait(250)
    if(!existsSync(join(home,'events')))continue
    const events=readFileSync(join(home,'events'),'utf8').split('\n').slice(0,-1).map(JSON.parse)
    const tasks=[...new Map(events.filter(e=>e.kind==='saved').map(e=>[e.task,e])).values()]
    const first=tasks[0]
    if(!first)continue
    if(state===1&&first.status==='running'){
      target=first.task
      inject('请立即只用 pstack_task_control 的 pause 暂停 '+target+'，保留现场，finish=true。不要取消、重派或新建。')
    }else if(state===2&&first.paused&&first.status==='parked'){
      parked=first.space
      inject('保持原单暂停。新需求用 pstack_task_parallel 派给同一成员 A，memberId=A，outputFile 为 negate.mjs，实现命名导出 negate(n) 返回负数 -n，非有限数字抛 TypeError，补 negate.test.mjs 用 node:test 验证并运行。')
    }else if(state===3&&tasks.some(t=>t.member===first.member&&t.task!==target&&t.status==='running')){
      urgent=tasks.find(t=>t.member===first.member&&t.task!==target&&t.status==='running').space
      inject('请用 pstack_task_control action=resume 恢复 '+target+'，完成原 range 开发与测试。另一单继续，不取消、不重派、不等待。')
    }
    if(state===4&&first.status==='running'&&!first.paused)resumed=first.space
    verified=new Set(tasks.filter(t=>t.state==='verified').map(t=>t.goal)).size===2
    if(tasks.every(t=>['failed','cancelled','verified'].includes(t.state)))break
  }
}finally{proc.stdin.end()}
const [code]=await closed
const restored=!!parked&&!!urgent&&parked!==urgent&&parked===resumed
console.log({code,pushes:state,restored,verified})
if(code!==0||state!==4||!restored||!verified)process.exitCode=1
