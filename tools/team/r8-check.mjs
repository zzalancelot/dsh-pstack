// Offline only. Cap the number of top-level lanes. Build-tool regeneration
// shares the checkout, so repository scripts stay on one sequential lane.
import {spawn} from 'node:child_process'
import {openSync,closeSync,mkdtempSync,writeFileSync,globSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {edition} from './r-edition.mjs'
import {plan} from './r-pairs.mjs'

const latest=process.argv.includes('--r18')
const matrix=latest||process.argv.includes('--r12')
const prefix=latest?'r18-':matrix?'r12-':'r8-'
const start=performance.now()
const out=mkdtempSync(join(resolve(process.argv.slice(2).find(s=>!s.startsWith('--'))??tmpdir()),prefix))
const root=process.cwd()
const results=[]
console.log('Offline logs',out)
async function run(name,cmd,args,cwd=root,extra={}){
  // Keep fixtures outside any Git worktree. Otherwise git ls-files can see
  // the enclosing project's ignore rules instead of a fresh workspace.
  const dir=mkdtempSync(join(tmpdir(),prefix+name+'-'))
  const log=openSync(join(out,name+'.log'),'wx',0o600)
  const at=performance.now()
  try{
    const env={...process.env,...extra,TMPDIR:dir,TMP:dir,TEMP:dir,DSH_HOME:join(dir,'dsh'),
      npm_config_cache:join(dir,'npm'),XDG_CACHE_HOME:join(dir,'cache'),NODE_COMPILE_CACHE:join(dir,'node')}
    delete env.TEAM_LIVE
    delete env.TEAM_PROFILE
    const code=await new Promise((done,reject)=>{
      const child=spawn(cmd,args,{cwd,env,stdio:['ignore',log,log]})
      child.on('error',reject)
      child.on('exit',(code,signal)=>done(code??signal))
    })
    const seconds=(performance.now()-at)/1000
    results.push({name,code,seconds})
    console.log(name,code,seconds.toFixed(2))
    if(code!==0)throw Error(name+' failed')
  }finally{closeSync(log);rmSync(dir,{recursive:true,force:true,maxRetries:3})}
}
async function repo(){
  for(const task of ['build','typecheck','lint','check:generated','check:prompts','test:decisions','check'])
    await run(task.replaceAll(':','-'),'npm',['run',task])
}
async function host(fixed=false){
  const suffix=fixed?'-fixed':''
  const runtime=join(out,'runtime'+suffix)
  const at=performance.now()
  const build=edition(root,runtime,matrix?plan('Offline',latest?'r18':'r12')[fixed?0:1].flags:['withdraw','elastic','waits'])
  writeFileSync(join(out,'edition'+suffix+'.json'),JSON.stringify(build,null,2))
  results.push({name:'export'+suffix,seconds:(performance.now()-at)/1000,code:0})
  await run('workspace'+suffix,process.execPath,['--test','scripts/workspace-tasks.test.mjs'],runtime)
  if(process.argv.includes('--desktop')){
    const app='/Applications/DeepSeek Harness.app/Contents'
    await run('native-file'+suffix,process.env.DSH_TEST_EXECUTABLE??join(app,'MacOS/DeepSeek Harness'),
      ['--expose-internals','--test','--test-name-pattern=installed DSH publishes','scripts/workspace-tasks.test.mjs'],runtime,
      {ELECTRON_RUN_AS_NODE:'1',DSH_HOST_MODULE_ROOT:process.env.DSH_HOST_MODULE_ROOT??join(app,'Resources/app.asar/dsh/node_modules/@deepseek-ai')})
    if(!fixed)await run('desktop',process.execPath,['scripts/acceptance-desktop.mjs'],runtime)
  }
}
const lanes=await Promise.allSettled([repo(),host(),...latest?[host(true)]:[],run('team',process.execPath,
  ['--test','--test-concurrency=2',...globSync('tools/team/*.test.mjs').sort()],root,{TEAM_R_MATRIX:matrix?'1':'0',TEAM_R_STAGE:latest?'r18':''})])
const wall=(performance.now()-start)/1000
const serialEstimate=results.reduce((sum,x)=>sum+x.seconds,0)
writeFileSync(join(out,'timing.json'),JSON.stringify({wall,serialEstimate,results},null,2))
console.log('Wall seconds',wall,'serial estimate',serialEstimate)
for(const lane of lanes)if(lane.status==='rejected'){
  console.error(lane.reason)
  process.exitCode=1
}
