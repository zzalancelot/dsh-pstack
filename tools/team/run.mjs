// Launch against an isolated copy of the unmodified evaluator.
import {exportBuild} from './versions.mjs'
import {createHash} from 'node:crypto'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync,openSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const [directory,arm,name]=process.argv.slice(2)
if (!directory || !['F','T','S','E','Eplus'].includes(arm) || !/^\w[\w-]*$/.test(name??'') ||
    !process.env.TEAM_PROFILE || process.env.TEAM_LIVE!=='1017') throw Error('TEAM_LIVE=1017 TEAM_PROFILE=... node run.mjs V5_COPY F|T|S|E|Eplus NAME')
const root=resolve(directory),run=join(root,'runs',name)
if(existsSync(run)) throw Error('Refusing to overwrite or rerun')
process.umask(0o077)
const host=fileURLToPath(new URL('./host.mjs',import.meta.url))
const node=(...args)=>execFileSync(process.execPath,args,{cwd:root,encoding:'utf8'})
const variant=process.env.TEAM_VARIANT
const trial=process.env.TEAM_TRIAL
if(variant&&(trial!==(variant==='R'?'S':'B')||!['R','B','B2','B3'].includes(variant)))throw Error('Mismatched policy')
if(trial&&(!['S','G','CI','A','B','C'].includes(trial)||arm!=='S'||process.platform!=='darwin'))throw Error('Expected a macOS Standard trial')
const workspace=trial?(trial==='S'?'shared':'git'):process.env.TEAM_WORKSPACE??'shared'
if(!['git','shared'].includes(workspace))throw Error('Unknown workspace')
node('benchmark.mjs','init',name)
const seeded=!!trial||!!process.env.TEAM_WORKSPACE
if(seeded){
  const cwd=join(run,'project')
  if(existsSync(join(cwd,'.git')))throw Error('Expected fresh starter')
  const local=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{
    cwd,env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'},encoding:'utf8'})
  local('init','-q')
  local('add','--','README.md','legacy.test.mjs','package.json','src/api.mjs')
  local('-c','user.name=V5','-c','user.email=local@invalid','commit','-qm','starter')
  if(local('status','--porcelain'))throw Error('Unexpected starter content')
}
const budget=arm==='Eplus'?'high':'equal'
const digest=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
const hashFiles=(base,files)=>Object.fromEntries(files.map(p=>[p,digest(join(base,p))]))
const repo=fileURLToPath(new URL('../../',import.meta.url))
const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim()
const plugin=variant?join(run,'runtime'):repo
const build=variant?exportBuild(repo,variant,plugin):undefined
const source=hashFiles(repo,['tools/team/run.mjs','tools/team/versions.mjs','tools/team/host.mjs','tools/team/observer.mjs','tools/team/telemetry.mjs','lib/workspace-brief.mjs','lib/workspace-full.mjs','lib/settings.mjs','lib/workspace-lifecycle.mjs','lib/team-business.mjs','lib/check-seatbelt.mjs','lib/worker-checks.mjs','lib/workspace-checks.mjs','lib/team-workspace.mjs','lib/workspace-goals.mjs','lib/team-speculation.mjs','lib/team-budget.mjs','lib/workspace-tasks.mjs','lib/workspace-scheduler.mjs'])
const evaluator=hashFiles(root,['benchmark.mjs','relay.mjs','compare.mjs','cases.json','control/score.mjs','control/scenario.mjs','control/probe.mjs','control/clock.mjs'])
writeFileSync(join(run,'version.json'),JSON.stringify({variant,build,arm,budget,trial,business:['CI','A','B','C'].includes(trial),atdd:['CI','A','B','C'].includes(trial),owner:['B','C'].includes(trial),tiered:trial==='C',workspace,seeded,elastic:arm.startsWith('E'),speculation:0,model:'deepseek-v4.1-flash-1017',node:process.version,
  commit:git('rev-parse','HEAD'),source,evaluator,cli:digest(process.env.DSH_CLI||'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'),
  mode:'workspace-write',separateHome:true,automatic:'task upgrade only',order:process.env.TEAM_ORDER},null,2),{flag:'wx'})
const env={...process.env,TEAM_PLUGIN:plugin,TEAM_WORKSPACE:workspace,TEAM_RESIZE:'',TEAM_BUDGET:budget,TEAM_ARM:arm,TEAM_HOME:join(run,'private'),TEAM_APPROVE_STANDARD:'1'}
const log=openSync(join(run,'host.log'),'wx')
const relay=spawn(process.execPath,['relay.mjs',name,process.execPath,host],{cwd:root,env,stdio:['ignore',log,log]})
const clock=spawn(process.execPath,['benchmark.mjs','run',name],{cwd:root,stdio:['ignore',log,log]})
const finished=child=>new Promise(resolve=>child.once('exit',code=>resolve(code??1)))
const stop=()=>{clock.kill();relay.kill()}
process.once('SIGTERM',()=>{stop();process.exit(1)})
const limit=setTimeout(stop,3615000)
const [a,b]=await Promise.all([finished(clock).then(code=>{if(code)relay.kill();return code}),
  finished(relay).then(code=>{if(code && !existsSync(join(run,'finished')))clock.kill();return code})])
clearTimeout(limit)
if(a||b)throw Error('Interrupted run, inspect private logs')
node('benchmark.mjs','score',name)
const report=JSON.parse(readFileSync(join(run,'score.json'),'utf8'))
console.log({name,valid:report.valid,blockers:report.blockers,final:report.final})
