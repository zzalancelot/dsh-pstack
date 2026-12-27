// Launch against an isolated copy of the unmodified evaluator.
import {spawn,execFileSync} from 'node:child_process'
import {existsSync,openSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const [directory,arm,name]=process.argv.slice(2)
if (!directory || !['F','T','S'].includes(arm) || !/^\w[\w-]*$/.test(name??'') ||
    !process.env.TEAM_PROFILE || process.env.TEAM_LIVE!=='1017') throw Error('TEAM_LIVE=1017 TEAM_PROFILE=... node run.mjs V5_COPY F|T|S NAME')
const root=resolve(directory),run=join(root,'runs',name)
if(existsSync(run)) throw Error('Refusing to overwrite or rerun')
process.umask(0o077)
const host=fileURLToPath(new URL('./host.mjs',import.meta.url))
const node=(...args)=>execFileSync(process.execPath,args,{cwd:root,encoding:'utf8'})
node('benchmark.mjs','init',name)
const env={...process.env,TEAM_ARM:arm,TEAM_HOME:join(run,'private'),TEAM_APPROVE_STANDARD:'1'}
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
