// relay.mjs NAME node /absolute/path/to/host.mjs
import {delayWork,telemetry} from './telemetry.mjs'
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {join,basename,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const home=process.env.TEAM_HOME, source=process.env.TEAM_PROFILE
if (!home || !source || !['F','T','S','E','Eplus'].includes(process.env.TEAM_ARM)) throw Error('Set TEAM_HOME, TEAM_PROFILE and TEAM_ARM')
process.umask(0o077)
fs.mkdirSync(home)
const file=name=>join(home,name), profile=basename(source), target=file('profiles/'+profile)
fs.mkdirSync(join(target,'node_modules'),{recursive:true})
const manifest=JSON.parse(fs.readFileSync(join(source,'package.json'),'utf8'))
const plugin=process.env.TEAM_PLUGIN??fileURLToPath(new URL('../../',import.meta.url))
manifest.dependencies['ds-harness-pstack']='link:'+plugin
fs.writeFileSync(join(target,'package.json'),JSON.stringify(manifest))
for(const name of ['cordis.yml']) fs.copyFileSync(join(source,name),join(target,name))
const yaml=fs.readFileSync(join(source,'cordis.patch.yml'),'utf8')
const observer=fileURLToPath(new URL('observer.mjs',import.meta.url))
const patch=yaml.replace(/name: ['"][^'"]*\/(?:join-work|coord-observer)\.mjs['"]/,()=>"name: '"+observer+"'")
if(patch===yaml||!patch.includes('defaultTaskMode: full')||!patch.includes('model: deepseek-v4.1-flash-1017')) throw Error('Expected isolated 1017 Full profile with observer slot')
const mode={F:'off',T:'lite',S:'standard',E:'standard',Eplus:'standard'}[process.env.TEAM_ARM]
const budget=process.env.TEAM_BUDGET
const limits={low:[2,2,1,1],equal:[4,4,3,2],high:[8,8,6,4]}[budget]
if(budget && !Array.isArray(limits))throw Error('Invalid test budget')
const backend=process.env.TEAM_WORKSPACE==='git'?'git':'shared'
const trial=process.env.TEAM_TRIAL
const ci=['CI','A','B','C'].includes(trial)
const flags=process.env.TEAM_VARIANT==='R'?'':trial?'\n    teamBusiness: '+ci+'\n    teamATDD: '+ci+'\n    teamDeliveryMode: '+(['B','C'].includes(trial)?'owner':'legacy')+'\n    teamRiskReview: '+(trial==='C')+'\n    teamSpeculation: 0':''
const capacity=limits?'\n    teamGovernance: true\n    '+['teamMaxWorkers','teamModels','teamWriters','teamChecks'].map((key,i)=>key+': '+limits[i]).join('\n    '):''
fs.writeFileSync(join(target,'cordis.patch.yml'),patch.replace('defaultTaskMode: full','defaultTaskMode: full\n    persistentTeam: '+mode+'\n    teamElastic: '+process.env.TEAM_ARM.startsWith('E')+(process.env.TEAM_VARIANT==='R'?'':'\n    teamWorkspace: '+backend)+flags+capacity))
fs.symlinkSync(plugin,join(target,'node_modules/ds-harness-pstack'))
fs.writeFileSync(file('experiment'),process.env.TEAM_ARM)
fs.writeFileSync(file('events'),'')
const inputs=new Map()
let child,closing=false,offset=0,origin,consume
const emit=e=>process.stdout.write(JSON.stringify(e)+'\n')
const delayed=delayWork(emit,Date.now,()=>origin)
const pump=()=>{
  if(!child || !fs.existsSync('../started')) return
  origin??=Date.parse(fs.readFileSync('../started','utf8'))
  delayed.flush()
  consume??=telemetry(inputs,origin,trial?delayed.send:emit)
  const fd=fs.openSync(file('events'),'r')
  const chunk=Buffer.alloc(262144)
  const n=fs.readSync(fd,chunk,0,chunk.length,offset)
  fs.closeSync(fd)
  const end=chunk.subarray(0,n).lastIndexOf(10)+1
  if(!end)return
  for(const row of chunk.subarray(0,end).toString().trimEnd().split('\n')){
    const event=JSON.parse(row)
    if(event.kind==='failed'||event.model && event.model!=='deepseek-v4.1-flash-1017') {
      child.kill()
      throw Error('DSH queue or model mismatch')
    }
    consume(event)
  }
  offset+=end
}
const timer=setInterval(pump,125)
timer.unref()
process.on('exit',()=>child?.kill())
process.on('SIGTERM',()=>process.exit(1))
const cli=process.env.DSH_CLI||'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'
for await (const line of createInterface({input:process.stdin})) {
  const input=JSON.parse(line)
  if(input.type!=='human'||!input.text||!input.id) throw Error('Invalid push')
  inputs.set(input.id,input)
  fs.appendFileSync(file('inputs'),JSON.stringify({...input,received:Date.now()})+'\n')
  if(child) continue
  const fd=fs.openSync(file('native.log'),'a')
  child=spawn(cli,[profile,'--permission-mode','workspace-write','--approval-policy','never','--json','-'],
    {cwd:resolve('.'),env:{...process.env,...trial?{PSTACK_TRIAL_PARENT:resolve(fileURLToPath(new URL('../../../',import.meta.url)))}:{},DSH_HOME:home,GIT_CEILING_DIRECTORIES:resolve('..')},stdio:['pipe',fd,fd]})
  fs.closeSync(fd)
  child.once('exit',code=>{if(!closing||code) process.exit(1)})
  if(process.env.TEAM_VARIANT)setTimeout(()=>{closing=true;child.kill()},3599000).unref()
  child.stdin.end('/pstack '+input.text)
}
closing=true
clearInterval(timer)
fs.writeFileSync(file('done'),'')
if(child) setTimeout(()=>child.kill(),5000).unref()
