// Offline only. Cap the number of top-level lanes. Build-tool regeneration
// shares the checkout, so repository scripts stay on one sequential lane.
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {readFileSync,openSync,closeSync,mkdtempSync,writeFileSync,globSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {edition} from './r-edition.mjs'
import {plan} from './r-pairs.mjs'

const auditOnly=process.argv.includes("--r24")
const full=process.argv.includes('--r36')
const delivery=full||process.argv.includes('--r29')
if(delivery&&auditOnly)throw Error('Select one offline stage')
const combined=delivery||auditOnly||process.argv.includes('--r21')
const latest=combined||process.argv.includes('--r18')
const stage=full?'r36':delivery?'r29':combined?'r21':latest?'r18':'r12'
const matrix=latest||process.argv.includes('--r12')
const prefix=matrix?stage+'-':'r8-'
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
    if(!extra.DSH_HOST_MODULE_ROOT)delete env.DSH_HOST_MODULE_ROOT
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
  if(combined&&process.argv.includes('--desktop')){
    // These checks use the installed registries with in-memory fixtures.
    const app='/Applications/DeepSeek Harness.app/Contents'
    await run('native-registry',process.env.DSH_TEST_EXECUTABLE??join(app,'MacOS/DeepSeek Harness'),
      ['--expose-internals','--test','--test-name-pattern=^(DSH accepts the bundle|installed DSH (catalog|tool capture|assembler))',
       ...['host-compatibility','worker-skills','worker-optimizer','collaboration-view'].map(k=>'scripts/'+k+'.test.mjs')],
      root,{ELECTRON_RUN_AS_NODE:'1',DSH_HOST_MODULE_ROOT:process.env.DSH_HOST_MODULE_ROOT??join(app,'Resources/app.asar/dsh/node_modules/@deepseek-ai')})
  }
}
async function host(fixed=false){
  const suffix=fixed?'-fixed':''
  const runtime=join(out,'runtime'+suffix)
  const at=performance.now()
  const build=edition(root,runtime,matrix?plan('Offline',stage)[fixed?0:1].flags:['withdraw','elastic','waits'])
  writeFileSync(join(out,'edition'+suffix+'.json'),JSON.stringify(build,null,2))
  results.push({name:'export'+suffix,seconds:(performance.now()-at)/1000,code:0})
  await run('workspace'+suffix,process.execPath,['--test','scripts/workspace-tasks.test.mjs'],runtime)
  if(process.argv.includes('--desktop')){
    const app='/Applications/DeepSeek Harness.app/Contents'
    // Sibling fixture for DSH's versioned write API. Preserve runtime bytes.
    let testPath='scripts/workspace-tasks.test.mjs'
    if(process.argv.includes('--write-options')){
      const fixture=readFileSync(join(runtime,testPath),'utf8')
      const guard="expected: version ? { kind: 'replaceIfVersion', version } : { kind: 'createIfAbsent' }"
      if(fixture.split(guard).length!==2)throw Error('Unexpected DSH guard fixture')
      testPath='scripts/offline-write-options.mjs'
      writeFileSync(join(runtime,testPath),fixture.replace(guard,'options: { createMode: 0o600, '+guard+' }'),{flag:'wx'})
    }
    await run('native-file'+suffix,process.env.DSH_TEST_EXECUTABLE??join(app,'MacOS/DeepSeek Harness'),
      ['--expose-internals','--test','--test-name-pattern=installed DSH publishes',testPath],runtime,
      {ELECTRON_RUN_AS_NODE:'1',DSH_HOST_MODULE_ROOT:process.env.DSH_HOST_MODULE_ROOT??join(app,'Resources/app.asar/dsh/node_modules/@deepseek-ai')})
    if(!fixed)await run('desktop',process.execPath,['scripts/acceptance-desktop.mjs'],runtime)
  }
}
const lanes=await Promise.allSettled([
 repo(),host(),...latest?[host(true)]:[],
 ...full&&process.argv.includes('--desktop')?[run('electron-delivery','/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness',
   ['--test','--test-concurrency=2',...globSync('tools/team/r3[1-5].test.mjs').sort()],root,{ELECTRON_RUN_AS_NODE:'1',TEAM_R_STAGE:stage})]:[],
 ...combined?[run('replay',process.execPath,[full?'tools/team/r36-replay.mjs':auditOnly?'tools/team/r24-replay.mjs':'tools/team/r-matrix.mjs','artifacts/v5',out,...delivery?['r29']:[]])]:[],
 run('team',process.execPath,
  ['--test','--test-concurrency=2',...globSync('tools/team/*.test.mjs').sort()],root,{TEAM_R_MATRIX:matrix?'1':'0',TEAM_R_STAGE:latest?stage:''})])
if(combined&&lanes.every(x=>x.status==='fulfilled')){
  const read=name=>JSON.parse(readFileSync(join(out,name+'.json')))
  for(const {arm,fingerprint} of read('preflight').steps){
    const build=read(arm==='S'?'edition-fixed':'edition')
    if(createHash('sha256').update(JSON.stringify(build)).digest('hex')!==fingerprint)
      lanes.push({status:'rejected',reason:Error('Inconsistent regression build')})
  }
}
const wall=(performance.now()-start)/1000
const serialEstimate=results.reduce((sum,x)=>sum+x.seconds,0)
writeFileSync(join(out,'timing.json'),JSON.stringify({wall,serialEstimate,results},null,2))
console.log('Wall seconds',wall,'serial estimate',serialEstimate)
for(const lane of lanes)if(lane.status==='rejected'){
  console.error(lane.reason)
  process.exitCode=1
}
