// No-argument entry never contacts a provider. Private artifacts are outside the checkout.
import fs from 'node:fs'
import {spawn,spawnSync} from 'node:child_process'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {timeline,arms,pins,prepare} from './r45.mjs'
import {identity,isolation} from './r45-audit.mjs'
import {sourceId,validateUpgrade} from './r45-safety.mjs'
import {digest} from './r-business.mjs'
import {writes} from './r458-writes.mjs'
import {profile as nativeProfile,stream} from './r458-native.mjs'
import {authorize,preflightDigest,nativeDigest} from './r458-grant.mjs'
import {wallet,model,completion} from './r458-meter.mjs'
const local=name=>fileURLToPath(new URL(name+'.mjs',import.meta.url))
const clock=()=>process.hrtime.bigint()
const cli='/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'
const save=(file,o)=>fs.writeFileSync(file,JSON.stringify(o,null,2),{flag:'wx',mode:0o600})
const load=file=>fs.readFileSync(file,'utf8')
export const fake={model,input:1000000,output:2000000,currency:'TST',context:64,completion:16,armTokens:200,totalTokens:500,armMoney:300,totalMoney:900,expires:Date.now()+3600000}
function policy(read,write=[],port,cwd){
 const paths=list=>list.map(p=>'(subpath '+JSON.stringify(p)+')').join('')
 return '(version 1)(allow default)(deny network*)(deny file-read-data)(deny file-write*)'+
   '(allow file-read-data (literal "/") '+(cwd?'(literal '+JSON.stringify(cwd)+')':'')+paths(['/private/var/db/dyld','/private/var/db/timezone','/usr','/System','/Library/Apple','/dev','/bin','/sbin','/private/etc',dirname(process.execPath),...read])+')'+
   '(allow file-write* (literal "/dev/null")'+paths(write)+')'+
   (port?'(allow network-outbound (remote ip "localhost:'+port+'"))':'')
}
function profile(home,runtime,spec,broker,manifest){
 const path=join(home,'profiles/short'),tools=join(runtime,'tools/team')
 fs.mkdirSync(join(path,'node_modules'),{recursive:true})
 fs.mkdirSync(tools,{recursive:true})
 for(const name of ['r458-runner','observer','r458-observer','r45-safety','r45-audit'])fs.copyFileSync(local(name),join(tools,name+'.mjs'))
 fs.symlinkSync(runtime,join(path,'node_modules/ds-harness-pstack'))
 save(join(path,'package.json'),{...spec.profile.package,dependencies:{...spec.profile.package.dependencies,'ds-harness-pstack':'link:'+runtime}})
 fs.writeFileSync(join(path,'cordis.yml'),spec.profile.base)
 const settings=Object.entries(manifest.settings).map(([k,v])=>k+': '+v).join('\n    ')
 fs.writeFileSync(join(path,'cordis.patch.yml'),spec.profile.patch.replace('@NODE@',process.execPath).replace('@RUNNER@',join(tools,'r458-runner.mjs')).replaceAll('@BROKER@',broker).replace('@OBSERVER@',join(tools,'r458-observer.mjs')).replace('@SETTINGS@',settings))
}
export async function isolatedCheck(project,signal,ms){
 assert.ok(ms>0&&fs.realpathSync(project)===project)
 signal.throwIfAborted()
 const sandbox=policy([project])+'(deny file-read-data (subpath '+JSON.stringify(join(project,'.git'))+') (subpath '+JSON.stringify(join(project,'.pstack'))+'))(deny signal (require-not (target self)))'
 const end=clock()+BigInt(Math.floor(ms*1e6))
 const test=spawn('/usr/bin/sandbox-exec',['-p',sandbox,process.execPath,'--test'],{
   cwd:project,detached:true,env:{PATH:dirname(process.execPath)+':/usr/bin:/bin'},stdio:['ignore','pipe','pipe']})
 const watch=spawn(process.execPath,[local('r458-watch'),String(test.pid),String(end)],{env:{},stdio:['pipe','ignore','ignore']})
 const abort=()=>{try{process.kill(-test.pid,'SIGKILL')}catch{}}
 const result={stdout:'',stderr:''}
 let overflow=false
 for(const key of ['stdout','stderr'])test[key].setEncoding('utf8').on('data',chunk=>{
   if(result[key].length+chunk.length>256000){overflow=true;abort()}
   else result[key]+=chunk
 })
 signal.addEventListener('abort',abort,{once:true})
 watch.stdin.on('error',abort)
 watch.on('error',abort)
 watch.on('exit',abort)
 const timer=setTimeout(abort,ms)
 try{
   const code=await new Promise((ok,no)=>test.once('error',no).once('close',ok))
   assert.ok(!overflow&&Number.isInteger(code)&&clock()<end&&!signal.aborted)
   return {...result,code}
 }finally{
   signal.removeEventListener('abort',abort)
   clearTimeout(timer)
   abort()
   watch.stdin.end()
 }
}
async function brokerFor(spec,meter,state,fault,fail,signal,remaining,journal,guard){
 let active=0,checks=0
 const route='/'+randomUUID()
 const server=createServer(async(req,res)=>{
   let reserved=false
   try{
     if(req.method==='POST'&&req.url===route+'/node-check'){
       assert.ok((spec.native||spec.endpoint)&&checks<2&&remaining()>0)
       guard()
       checks++
       const abort=new AbortController()
       res.once('close',()=>abort.abort())
       try{
         const result=await isolatedCheck(state.identity[4][0],AbortSignal.any([signal,abort.signal]),Math.min(remaining(),120000))
         ;(state.sandboxChecks??=[]).push({code:result.code,hash:digest(result)})
         res.end(JSON.stringify(result))
       }finally{checks--}
       return
     }
     reserved=true
     assert.ok(++active<=4&&req.method==='POST'&&req.url===route+'/chat/completions')
     let raw=''
     for await(const buf of req){raw+=buf;assert.ok(raw.length<=8000000)}
     const body=JSON.parse(raw)
     if(spec.native)state.format={model:body.model,keys:Object.keys(body),stream_options:body.stream_options}
     assert.ok(body.model===model.split('/')[1]&&Array.isArray(body.messages)&&!body.max_completion_tokens&&(!body.n||body.n===1))
     if(spec.endpoint)assert.ok(body.stream===true&&body.stream_options?.include_usage===true)
     body.max_tokens=spec.native?4096:spec.quote.completion
     if(body.stream)body.stream_options={include_usage:true}
     assert.ok(!signal.aborted&&remaining()>0&&(!spec.endpoint||spec.expires>Date.now()))
     if(spec.endpoint)assert.ok(remaining()>100,'closing')
     guard()
     const settle=meter.reserve()
     state.requests.push(performance.now())
     journal()
     const deadline=AbortSignal.any([signal,AbortSignal.timeout(Math.max(1,Math.min(60*state.scale,Math.ceil(remaining()))))])
     let text
     if(spec.endpoint){
       const key=process.env.PSTACK_R458_TOKEN
       assert.ok(key,'missing supervisor credential')
       assert.ok(remaining()>0&&!signal.aborted)
       guard()
       state.outbound++
       const response=await fetch(spec.endpoint,{method:'POST',signal:deadline,
         redirect:'error',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body)})
       assert.ok(response.ok,'provider failure')
       text=await response.text()
     }else{
       if(['timeout','pending','unknown','late','concurrent'].includes(fault))await wait(60000,null,{signal:deadline})
       text=spec.native?stream(body,state):JSON.stringify({usage:fault==='missing'?undefined:{prompt_tokens:7,completion_tokens:2,total_tokens:9}})
     }
     settle(completion(text))
     journal()
     res.setHeader('content-type',body.stream?'text/event-stream':'application/json')
     res.end(text)
   }catch(e){fail(e);res.destroy()}finally{if(reserved)active--}
 })
 await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok))
 return {server,route}
}
function audit(dir,manifest){
 const file=join(dir,'audit.test.mjs')
 assert.equal(digest(load(file)),manifest.oracle)
 const p=spawnSync('/usr/bin/sandbox-exec',['-p',policy([file,join(dir,'project')],[],null,dir),process.execPath,'--test','--test-isolation=none','--test-reporter=tap',file],
   {cwd:dir,timeout:5000,killSignal:'SIGKILL',env:{},encoding:'utf8'})
 fs.writeFileSync(join(dir,'evidence/oracle.log'),p.stdout+p.stderr)
 return {executed:/^# tests [1-9]/m.test(p.stdout),exit:p.status,passed:Number(p.stdout?.match(/# pass (\d+)/)?.[1]??0),reviewed:false}
}
async function observe(row,spec,meter,fault,scale){
 const {project,home,arm,manifest}=row,dir=dirname(home),runtime=join(dir,'runtime')
 const state={identity:identity(row),inputs:[],events:[],outbound:0,simulated:!spec.endpoint,eligible:false,scale,meter}
 const journal=()=>fs.appendFileSync(join(dir,'evidence/ledger'),JSON.stringify(meter)+'\n',{flush:true})
 const controller=new AbortController(),{signal}=controller
 let error,child,watch,end,timer,closed=false,offset=0,beat=0
 const used=new Set()
 state.requests=[]
 const monitor=writes(state,spec.endpoint||spec.native?2000:100)
 const fail=e=>{
   if(closed||error)return
   error=e
   state.stopAt=performance.now()
   state.requestsAtStop=state.requests.length
   controller.abort()
 }
 const remaining=()=>Number(end-clock())/1e6
 const {server,route}=await brokerFor(spec,meter,state,fault,fail,signal,remaining,journal,()=>readEvents())
 const port=server.address().port,broker='http://127.0.0.1:'+port+route
 const readEvents=()=>{
   const data=load(join(home,'events')).split('\n')
   assert.ok(offset<data.length)
   if(signal.aborted&&data.at(-1)!=='')throw Error('truncated telemetry')
   while(offset<data.length-1){
     const e=JSON.parse(data[offset++])
     if(e.kind==='beat'){beat=performance.now()-(e.mono?Math.max(0,Number(clock())/1e6-e.mono):0);continue}
     if(e.kind==='write-state')monitor.update(e)
     if(e.kind==='pending')throw Error('obsolete write telemetry')
     if(e.kind==='upgrade')validateUpgrade(e.card,e.task,e.revision,used)
     if(['failed','scopeDenied'].includes(e.kind)||e.outside||e.accepted===false)throw Error('unsafe host')
     state.events.push(e)
   }
   monitor.check()
   if(performance.now()-beat>(spec.native||spec.endpoint?10000:650))throw Error('missing heartbeat')
 }
 try{
   for(const name of ['events','inputs','experiment'])fs.writeFileSync(join(home,name),'',{flag:'wx'})
   if(spec.profile)profile(home,runtime,spec,broker,manifest)
   const native=spec.native||spec.endpoint
   const command=native?[cli,'short','--permission-mode','workspace-write','--approval-policy','never','--json','-']:[process.execPath,local('r458-double')]
   const sb=policy([project,home,runtime,native?'/Applications/DeepSeek Harness.app':local('r458-double')],[project,home],port)
   const fd=fs.openSync(join(dir,'evidence/host.log'),'wx')
   const start=clock()
   end=start+BigInt(600*scale)*1000000n
   state.start=performance.now()
   const now=()=>Number(clock()-start)/1e6/scale
   const kill=()=>{if(child?.pid)try{process.kill(-child.pid,'SIGKILL')}catch{}}
   signal.addEventListener('abort',kill)
   const expire=()=>{
     if(remaining()>0)timer=setTimeout(expire,Math.ceil(remaining()))
     else controller.abort()
   }
   expire()
   child=spawn('/usr/bin/sandbox-exec',['-p',sb,...command],{detached:true,cwd:project,stdio:['pipe',fd,fd],
     env:{LOCAL_ONLY_KEY:'isolated-placeholder',DSH_DISABLE_TELEMETRY:'1',PATH:dirname(process.execPath)+':/usr/bin:/bin',HOME:home,DSH_HOME:home,TMPDIR:home,ARM:arm,FAULT:fault??'',BROKER:broker,PSTACK_TRIAL_PARENT:dir}})
   fs.closeSync(fd)
   child.on('error',fail)
   child.stdin.on('error',fail)
   child.on('exit',()=>{if(remaining()>5&&!signal.aborted)fail(Error('child exit'))})
   watch=spawn(process.execPath,[local('r458-watch'),String(child.pid),String(end)],{env:{},stdio:['pipe','ignore','ignore']})
   watch.on('error',fail)
   watch.stdin.on('error',()=>{if(remaining()>5)fail(Error('watchdog lost'))})
   watch.on('exit',()=>{if(remaining()>5&&!signal.aborted)fail(Error('watchdog exit'))})
   beat=performance.now()
   while(remaining()>0){
     if(error)throw error
     if(signal.aborted)throw Error('early abort')
     readEvents()
     if(performance.now()-beat>(native?10000:650))throw Error('missing heartbeat')
     const e=timeline[state.inputs.length],sent=now()
     if(e&&sent>=e.at){
       assert.ok(sent<=e.at+(spec.endpoint?1:20)&&sent<600,'late input')
       const id=row.runId+'-'+e.id
       fs.appendFileSync(join(home,'inputs'),JSON.stringify({id,text:e.input})+'\n')
       if(!e.at)child.stdin.end('/pstack '+e.input)
       state.inputs.push({id,sent,receipt:digest([state.identity,e,id,sent])})
     }
     await wait(Math.max(1,Math.min(20,Math.ceil(remaining()),e?Math.ceil((e.at-now())*scale):20)))
   }
   controller.abort()
   state.measured=now()
   if(state.measured>600+(spec.endpoint?1:20))throw Error('clock overrun')
   readEvents()
   if(error)throw error
   if(performance.now()-beat>(native?10000:650))throw Error('missing heartbeat')
   monitor.check(true)
   assert.equal(state.inputs.length,11)
   assert.ok(meter.calls.length&&meter.calls.every(x=>x.status==='settled'),'unsettled')
   const accepted=state.events.filter(e=>e.kind==='accepted'&&e.accepted===true)
   for(const input of state.inputs.slice(native?1:0))assert.equal(accepted.filter(e=>e.id===input.id).length,1)
   if(native){
     const inputs=state.events.filter(e=>e.kind==='input'&&e.primary)
     const expected=state.inputs.slice(1).map(e=>e.id)
     assert.deepEqual(inputs.filter(e=>expected.includes(e.rpcId)).map(e=>e.rpcId),expected)
     assert.equal(inputs.filter(e=>!e.rpcId).length,1)
     if(spec.native){
       assert.equal(state.writes.filter(w=>w.phase==='confirmed').length,2)
       assert.ok(state.frames.every(f=>f.stream===true&&f.usage?.include_usage===true))
       assert.equal(state.put,2)
       if(arm!=='single'){
         assert.equal(used.size,1)
         assert.ok(state.events.some(e=>e.kind==='saved'&&e.mode==='standard'&&e.session))
       }
     }
     assert.ok(state.events.some(e=>e.kind==='request'))
     assert.equal(state.events.filter(e=>['assistant','attemptUsage'].includes(e.kind)).reduce((n,e)=>n+e.tokens,0),meter.arm.tokens,'native meter mismatch')
   }
   assert.deepEqual(identity(row),state.identity)
   // The host persists a false placeholder before the terminal receipt for the same attempt.
   const attempts=new Map(state.events.filter(e=>e.kind==='saved').flatMap(e=>e.checks??[]))
   state.failedChecks=[...attempts].filter(([,pass])=>pass!==true).map(([id])=>id)
   state.elapsed=600
 }catch(e){
   fail(e)
   state.stopReason=String(e.message).slice(0,160)
   state.elapsed=end?Math.min(600,600-remaining()/scale):0
   state.aborted=true
 }finally{
   closed=true
   clearTimeout(timer)
   controller.abort()
   watch?.stdin.end()
   server.closeAllConnections()
   server.close()
   if(child?.pid&&child.exitCode===null&&!child.signalCode)await Promise.race([new Promise(ok=>child.once('exit',ok)),wait(500)])
   state.signal=child?.signalCode
   state.stoppedAt=performance.now()
   state.uncertain=meter.calls.some(c=>c.status!=='settled')
   if(state.signal!=='SIGKILL'&&!state.aborted){state.aborted=true;state.stopReason='unconfirmed termination'}
   save(join(dir,'evidence/window.json'),state)
 }
 state.quality=audit(dir,manifest)
 save(join(dir,'evidence/audit458.json'),state.quality)
 return state
}
export async function run({grant,fault,native=false,scale=native?10:5}={}){
 process.umask(0o077)
 if(grant)assert.ok(!native&&!fault&&process.env.PSTACK_R458_TOKEN,'missing supervisor credential or incompatible flags')
 const spec=grant?authorize(grant):native?{native:true,profile:nativeProfile,quote:{...fake,context:128000,completion:4096,armTokens:4000000,totalTokens:12000000,armMoney:8000000,totalMoney:24000000}}:{quote:fake,profile:{base:'',patch:'@BROKER@\\n@OBSERVER@\\n    @SETTINGS@',package:{}}}
 if(grant){assert.ok(!native);assert.ok(spec.endpoint&&!fault&&process.env.PSTACK_R458_TOKEN);scale=1000}
 assert.ok(Number.isSafeInteger(scale)&&scale>=2&&scale<=1000)
 const root=fs.mkdtempSync('/private/tmp/r458-')
 console.log(root)
 const account=wallet(spec.quote),rows=[],results=[]
 for(const arm of arms){
   const build=await prepare(root,arm)
   rows.push({...build,arm,series:sourceId(),runId:randomUUID(),home:join(root,arm,'home'),project:join(root,arm,'project')})
 }
 const identities=rows.map(identity)
 save(join(root,'manifest.json'),{identities,pins,scale,simulation:!grant,quote:spec.quote})
 for(const row of rows){
   assert.ok(isolation(rows))
   assert.deepEqual(rows.map(identity),identities)
   const state=await observe(row,spec,account.arm(),fault,scale)
   save(join(root,row.arm,'evidence/receipts.json'),{identity:state.identity,receipts:state.inputs.map(x=>x.receipt),window:digest(state)})
   results.push(state)
   if(state.aborted||!state.quality.executed||state.quality.exit===null)break
 }
 save(join(root,'summary.json'),{total:account.total,eligible:false,completed:results.filter(x=>!x.aborted).length})
 if(native&&results.length===3)console.log('native capture',digest(results),'failed checks',results.map(r=>r.failedChecks?.length))
 if(!native&&!grant&&!fault&&results.length===3&&!results.some(r=>r.aborted))console.log('preflight',preflightDigest(root))
 Object.defineProperty(results,'root',{value:root})
 return results
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2)
 const native=args.length===1&&args[0]==='--native-local'
 assert.ok(native||!args.length||args.length===2&&args[0]==='--authorized-once'&&args[1])
 const results=await run({grant:args[1],native})
 for(const r of results)console.log(r.identity[2],r.stopReason??r.elapsed,r.outbound,r.quality)
 if(results.length!==3||results.some(r=>r.aborted||!r.quality.executed))process.exitCode=1
 else if(native){
   try{console.log('native admission',nativeDigest(results.root))}
   catch(e){console.error('BLOCKED',e.message);process.exitCode=2}
 }
}
