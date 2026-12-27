// relay.mjs NAME node /absolute/path/to/host.mjs
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {join,basename,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const home=process.env.TEAM_HOME, source=process.env.TEAM_PROFILE
if (!home || !source || !['F','T','S'].includes(process.env.TEAM_ARM)) throw Error('Set TEAM_HOME, TEAM_PROFILE and TEAM_ARM')
process.umask(0o077)
fs.mkdirSync(home)
const file=name=>join(home,name), profile=basename(source), target=file('profiles/'+profile)
fs.mkdirSync(join(target,'node_modules'),{recursive:true})
const manifest=JSON.parse(fs.readFileSync(join(source,'package.json'),'utf8'))
manifest.dependencies['ds-harness-pstack']='link:'+fileURLToPath(new URL('../../',import.meta.url))
fs.writeFileSync(join(target,'package.json'),JSON.stringify(manifest))
for(const name of ['cordis.yml']) fs.copyFileSync(join(source,name),join(target,name))
const yaml=fs.readFileSync(join(source,'cordis.patch.yml'),'utf8')
const observer=fileURLToPath(new URL('observer.mjs',import.meta.url))
const patch=yaml.replace(/name: ['"][^'"]*\/(?:join-work|coord-observer)\.mjs['"]/,()=>"name: '"+observer+"'")
if(patch===yaml||!patch.includes('defaultTaskMode: full')||!patch.includes('model: deepseek-v4.1-flash-1017')) throw Error('Expected isolated 1017 Full profile with observer slot')
const mode={F:'off',T:'lite',S:'standard'}[process.env.TEAM_ARM]
fs.writeFileSync(join(target,'cordis.patch.yml'),patch.replace('defaultTaskMode: full','defaultTaskMode: full\n    persistentTeam: '+mode))
fs.symlinkSync(fileURLToPath(new URL('../../',import.meta.url)),join(target,'node_modules/ds-harness-pstack'))
fs.writeFileSync(file('experiment'),process.env.TEAM_ARM)
fs.writeFileSync(file('events'),'')
let child,closing=false
const cli=process.env.DSH_CLI||'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'
for await (const line of createInterface({input:process.stdin})) {
  const input=JSON.parse(line)
  if(input.type!=='human'||!input.text||!input.id) throw Error('Invalid push')
  fs.appendFileSync(file('inputs'),JSON.stringify({...input,received:Date.now()})+'\n')
  if(child) continue
  const fd=fs.openSync(file('native.log'),'a')
  child=spawn(cli,[profile,'--permission-mode','workspace-write','--approval-policy','never','--json','-'],
    {cwd:resolve('.'),env:{...process.env,DSH_HOME:home,GIT_CEILING_DIRECTORIES:resolve('..')},stdio:['pipe',fd,fd]})
  fs.closeSync(fd)
  child.once('exit',code=>{if(!closing||code) process.exit(1)})
  child.stdin.end('/pstack '+input.text)
}
closing=true
fs.writeFileSync(file('done'),'')
if(child) setTimeout(()=>child.kill(),5000).unref()
