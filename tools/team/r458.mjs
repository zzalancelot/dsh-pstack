import {EventEmitter} from 'node:events'
import fs from 'node:fs'
import {spawn,spawnSync} from 'node:child_process'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {timeline,prepare} from './r45.mjs'
import {identity,isolation} from './r45-audit.mjs'
import {sourceId,validateUpgrade} from './r45-safety.mjs'
import {digest} from './r-business.mjs'
import {writes} from './r458-writes.mjs'
import {profile as nativeProfile,stream} from './r458-native.mjs'
import {authorize,personalOnce,selection} from './r458-grant.mjs'
import {readFileSync,lstatSync,realpathSync} from 'node:fs'
import {userInfo} from 'node:os'
import {preflightDigest,nativeDigest} from './r458-grant.mjs'
import {boundary} from './r458-boundary.mjs'
import {transport,recover,provedUnsent} from './r458-connect.mjs'
import {applyGuidance,guidance} from './r458-guidance.mjs'
import {wallet,model,completion} from './r458-meter.mjs'
// No-argument entry never contacts a provider. Private artifacts are outside the checkout.

const baseURL='https://tokenapi.deeptimetoken.com/v1'
export const endpoint=baseURL+'/chat/completions'
const app='/Applications/DeepSeek Harness.app/Contents'
const home=userInfo().homedir+'/.dsh'
const credentials=home+'/.credentials.yaml'
const installedProfile=home+'/profiles/headless/cordis.patch.yml'
const archive=fileURLToPath(new URL('../../artifacts/v5/runs/R30Dev-1/private/profiles/codex-pstack-a/cordis.patch.yml',import.meta.url))

// Validate the installed route against a fixed allowlist. Never load a historical
// profile as executable configuration or take an endpoint from the workspace.
export function matchesRoute(text){
 const rows=text.split(/\r?\n/)
 const start=rows.indexOf('      deeptime:')
 if(start<0||rows.lastIndexOf('      deeptime:')!==start)return false
 const fields=[]
 for(const line of rows.slice(start+1)){
   if(line.trim()&&!line.startsWith('        '))break
   fields.push(line.trim())
 }
 return fields.includes('- id: deepseek-v4.1-flash-1017')&&
   ['apiKeyEnv: DEEPSEEK_API_KEY','api: openai-completions','baseURL: '+baseURL].every(entry=>
     fields.includes(entry)&&fields.filter(f=>f.startsWith(entry.split(':')[0]+':')).length===1)
}
function owned(path){
 const s=lstatSync(path)
 return s.isFile()&&s.uid===process.getuid()&&s.nlink===1&&!(s.mode&0o077)&&realpathSync(path)===path
}
function route(path){
 try{return owned(path)&&matchesRoute(readFileSync(path,'utf8'))}catch{return false}
}
// The installed DSH parser runs without network or writable files. Status mode
// returns only an exit code. Descriptor 3 is private to the authorized supervisor.
function resolve(send){
 if(!owned(credentials)||!route(installedProfile))throw Error('Private DSH route unavailable')
 const sandbox='(version 1)(allow default)(deny network*)(deny file-write*)(deny file-read-data)'+
   '(allow file-read-data (literal "/") (literal '+JSON.stringify(credentials)+') '+
   [app,'/private/var/db/dyld','/private/var/db/timezone','/usr','/System','/Library/Apple','/dev','/private/etc'].map(p=>'(subpath '+JSON.stringify(p)+')').join('')+')'
 const code=`(async()=>{
   const fs=require('node:fs')
   const {parseCredentialsDocument}=await import('file:///Applications/DeepSeek%20Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-credentials-local/lib/index.js')
   const file=process.argv[1]
   const ref=parseCredentialsDocument(fs.readFileSync(file,'utf8'),file).refs.get('DEEPSEEK_API_KEY')
   if(!ref||!/^[!-~]+$/.test(ref))process.exit(2)
   ${send?'fs.writeFileSync(3,ref)':''}
 })().catch(()=>process.exit(3))`
 const result=spawnSync('/usr/bin/sandbox-exec',['-p',sandbox,app+'/MacOS/DeepSeek Harness','--expose-internals','-e',code,credentials],
   {env:{ELECTRON_RUN_AS_NODE:'1'},cwd:'/',stdio:['ignore','ignore','ignore',send?'pipe':'ignore'],timeout:5000,maxBuffer:16384})
 if(result.status!==0)throw Error('DSH reference unavailable')
 if(!send)return true
 const value=result.output[3]
 try{return value.toString()}finally{value.fill(0)}
}
export function installed47(){return resolve(false)}
export function routeStatus(){
 const result={archive:route(archive),installed:route(installedProfile),credentialAvailable:false}
 try{result.credentialAvailable=resolve(false)}catch{}
 return result
}
// Keep failure telemetry bounded. Never serialize an upstream exception, URL or body.
export async function receiveOnce(request,body,signal){
 let stage='headers'
 try{
   const response=await request(body,signal)
   stage='body'
   if(!response.ok){
     stage='HTTP '+response.status
     throw Error()
   }
   return await response.text()
 }catch(error){
   if(provedUnsent(error))throw error
   const code=error?.cause?.code??error?.code
   const known=['EPIPE','ECONNRESET','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','ETIMEDOUT','ENETUNREACH','EHOSTUNREACH','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE']
   throw Error('provider '+stage+' '+(signal.aborted?'aborted':known.includes(code)?code:'unknown'))
 }
}
// Keep the installed secret inside this module. Only the fixed R47 driver
// can consume its single local receipt; no generic credential export.
export async function launch47(){
 const {consume47,exercise}=await import('./r47-once.mjs')
 const root=consume47()
 const key=resolve(true)
 const send=transport(endpoint,key)
 return exercise(root,(body,signal)=>{
   if(JSON.stringify(body).includes(key))throw Error('blocked authentication material')
   return receiveOnce(send,body,signal)
 })
}
// Separate release entry. The offline R48 module graph never imports this adapter.
export async function launchApproved48(){
 const {consume}=await import('./r48-admission.mjs')
 const {exercise}=await import('./r48-exercise.mjs')
 const {scope}=await import('./r48-guard.mjs')
 assert.equal(scope.endpoint,endpoint)
 for(const file of ['/etc/pstack-r458.json',userInfo().homedir+'/.pstack-r458']){
   try{lstatSync(file);throw Error('signed channel required')}catch(e){if(e.code!=='ENOENT')throw e}
 }
 const root=consume()
 const key=resolve(true)
 const send=transport(endpoint,key)
 await exercise(root,(body,signal)=>{
   if(JSON.stringify(body).includes(key))throw Error('blocked authentication material')
   return receiveOnce(send,body,signal)
 },false)
}
function liveSession(file,personal,todo){
 const spec=personal?personalOnce(file,todo):authorize(file)
 const key=spec.credentialSource==='dsh-deeptime'?resolve(true):process.env.PSTACK_R458_TOKEN
 if(!key||spec.endpoint!==endpoint)throw Error('No bound credential')
 const send=transport(endpoint,key)
 const request=(body,signal)=>{
   if(JSON.stringify(body).includes(key))throw Error('blocked authentication material')
   return send(body,signal)
 }
 return {...spec,request}
}
const local=name=>fileURLToPath(new URL(name+'.mjs',import.meta.url))
const clock=()=>process.hrtime.bigint()
const cli='/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'
const save=(file,o)=>fs.writeFileSync(file,JSON.stringify(o,null,2),{flag:'wx',mode:0o600})
const load=file=>fs.readFileSync(file,'utf8')
export const fake={model,input:1000000,output:2000000,currency:'TST',context:64,completion:16,armTokens:200,totalTokens:500,armMoney:300,totalMoney:900,expires:Date.now()+3600000}
export function policy(read,write=[],port,cwd){
 const paths=list=>list.map(p=>'(subpath '+JSON.stringify(p)+')').join('')
 return '(version 1)(allow default)(deny network*)(deny file-read-data)(deny file-write*)'+
   '(allow file-read-data (literal "/") '+(cwd?'(literal '+JSON.stringify(cwd)+')':'')+paths(['/private/var/db/dyld','/private/var/db/timezone','/usr','/System','/Library/Apple','/dev','/bin','/sbin','/private/etc',dirname(process.execPath),...read])+')'+
   '(allow file-write* (literal "/dev/null")'+paths(write)+')'+
   (port?'(allow network-outbound (remote ip "localhost:'+port+'"))':'')
}
export function profile(home,runtime,spec,broker,manifest){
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
       assert.ok((spec.native||spec.endpoint)&&checks<(spec.scenario?16:2)&&remaining()>0)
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
     let body=JSON.parse(raw)
     if(spec.native)state.format={model:body.model,keys:Object.keys(body),stream_options:body.stream_options}
     assert.ok(body.model===model.split('/')[1]&&Array.isArray(body.messages)&&!body.max_completion_tokens&&(!body.n||body.n===1))
     if(spec.native||spec.endpoint){
       applyGuidance(body.messages)
       state.guidance=digest(guidance)
       state.guidedRequests=(state.guidedRequests??0)+1
     }
     if(spec.endpoint)assert.ok(body.stream===true&&body.stream_options?.include_usage===true)
     body.max_tokens=spec.native?4096:spec.quote.completion
     if(body.stream)body.stream_options={include_usage:true}
     if(spec.native||spec.endpoint)body=boundary(body,state)
     assert.ok(!signal.aborted&&remaining()>0&&(!spec.endpoint||spec.expires>Date.now()))
     if(spec.endpoint)assert.ok(remaining()>100,'closing')
     guard()
     const settle=meter.reserve()
     state.requests.push(performance.now())
     journal()
     const deadline=AbortSignal.any([signal,AbortSignal.timeout(Math.max(1,Math.min(60*state.scale,Math.ceil(remaining()))))])
     let text
     if(fault==='local'&&state.inputs.length===11){
       // Local fault injection before any external connection.
       const unavailable=transport(endpoint,'local',()=>{
         const req=new EventEmitter()
         queueMicrotask(()=>req.emit('error',Object.assign(Error(),{code:'ECONNREFUSED'})))
         return req
       })
       try{await unavailable({},deadline)}catch(e){settle.unsent(e);journal();throw Error('connection unavailable before send')}
     }
     if(spec.endpoint){
       assert.ok(remaining()>0&&!signal.aborted)
       guard()
       const call=meter.calls.length
       try{
         text=await recover(()=>{
           guard()
           assert.ok(remaining()>100&&spec.expires>Date.now()&&spec.quote.expires>Date.now()&&!deadline.aborted)
           state.outbound++
           return receiveOnce(spec.request,body,deadline)
         },deadline,remaining,event=>(state.transport??=[]).push({call,...event}))
       }catch(e){
         if(!provedUnsent(e))throw e
         settle.unsent(e)
         journal()
         throw Error('connection unavailable before send')
       }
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
 const state={scenario:spec.scenario,identity:identity(row),inputs:[],events:[],outbound:0,simulated:!spec.endpoint,eligible:false,scale,meter}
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
     const inputs=state.events.filter(e=>e.kind==='input'&&e.primary||e.kind==='deferred')
     for(const e of inputs.filter(x=>x.kind==='deferred')){
       const index=state.inputs.findIndex(x=>x.id===e.rpcId)
       assert.ok(arm==='todo'&&timeline[index]?.id==='pause'&&timeline[index].input===e.text&&e.status==='paused')
       const session=state.events.find(x=>x.kind==='input'&&x.primary).session
       assert.ok(/^[\w-]+$/.test(session))
       const data=JSON.parse(load(join(project,'.pstack/workspace-tasks',session+'.json')))
       assert.ok(data.todoHolds.some(h=>h.id===e.subject&&h.text===e.text&&h.inputs.includes(e.rpcId)))
     }
     const expected=state.inputs.slice(1).map(e=>e.id)
     assert.deepEqual(inputs.filter(e=>expected.includes(e.rpcId)).map(e=>e.rpcId),expected)
     assert.equal(inputs.filter(e=>!e.rpcId).length,1)
     assert.equal(state.guidedRequests,meter.calls.length)
     if(spec.native){
       assert.equal(state.writes.filter(w=>w.phase==='confirmed').length,spec.scenario?19:arm==='todo'?3:2)
       assert.ok(state.frames.every(f=>f.stream===true&&f.usage?.include_usage===true))
       if(!spec.scenario)assert.equal(state.put,arm==='todo'?3:2)
       if(arm!=='single'){
         if(spec.scenario){
           const session=state.events.find(e=>e.kind==='input'&&e.primary).session
           assert.match(session,/^[\w-]+$/)
           const db=JSON.parse(load(join(project,'.pstack/workspace-tasks',session+'.json')))
           const workers=db.tasks.filter(t=>t.role==='worker')
           assert.equal(workers.length,8)
           assert.ok(workers.at(-1).parentReadOnly&&workers.at(-1).mode==='lite')
           assert.ok(workers.slice(0,-1).every(t=>t.mode==='standard'&&t.requiredMode==='standard'))
           assert.equal(used.size,7)
           assert.deepEqual(state.events.filter(e=>e.kind==='upgrade').map(e=>[e.task,e.revision]),workers.slice(0,-1).map(t=>[t.id,t.revision]))
         }else assert.equal(used.size,1)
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
   state.uncertain=meter.calls.some(c=>c.status==='reserved')
   if(state.signal!=='SIGKILL'&&!state.aborted){state.aborted=true;state.stopReason='unconfirmed termination'}
   if(state.aborted){
     let clear=false
     try{readEvents();monitor.check(true);clear=true}catch{}
     state.stopScope=clear&&!state.uncertain&&state.signal==='SIGKILL'&&state.stopReason==='connection unavailable before send'?'arm':'global'
   }
   save(join(dir,'evidence/window.json'),state)
 }
 state.quality=audit(dir,manifest)
 save(join(dir,'evidence/audit458.json'),state.quality)
 return state
}
export async function run({scenario=false,grant,personal=false,todo=false,fault,native=false,scale=native?10:5}={}){
 process.umask(0o077)
 if(scenario)assert.ok(native&&todo&&!grant&&!fault&&scale===100)
 const selected=selection(todo),labels=Object.keys(selected)
 if(grant)assert.ok(!native&&!fault&&(!todo||personal),'incompatible flags')
 const spec=grant?liveSession(grant,personal,todo):native?{native:true,scenario,profile:nativeProfile,quote:{...fake,context:128000,completion:4096,armTokens:4000000,totalTokens:12000000,armMoney:8000000,totalMoney:24000000}}:{quote:fake,profile:{base:'',patch:'@BROKER@\\n@OBSERVER@\\n    @SETTINGS@',package:{}}}
 if(grant){assert.ok(!native);assert.ok(spec.endpoint&&!fault&&spec.request);scale=1000}
 assert.ok(Number.isSafeInteger(scale)&&scale>=2&&scale<=1000)
 const root=fs.mkdtempSync('/private/tmp/r458-')
 console.log(root)
 const account=wallet(spec.quote),rows=[],results=[]
 for(const arm of labels){
   const build=await prepare(root,arm)
   rows.push({...build,arm,series:sourceId(),runId:randomUUID(),home:join(root,arm,'home'),project:join(root,arm,'project')})
 }
 const identities=rows.map(identity)
 const binding=digest([identities,selected,timeline,spec.nonce??'simulation',spec.quote])
 save(join(root,'manifest.json'),{identities,pins:selected,scale,simulation:!grant,quote:spec.quote,binding})
 for(const row of rows){
   assert.ok(isolation(rows))
   assert.deepEqual(rows.map(identity),identities)
   const meter=account.arm()
   meter.binding=digest([binding,identity(row)])
   const state=await observe(row,spec,meter,fault==='local'&&row.arm!=='single'?undefined:fault,scale)
   save(join(root,row.arm,'evidence/receipts.json'),{identity:state.identity,receipts:state.inputs.map(x=>x.receipt),window:digest(state)})
   results.push(state)
   if(state.stopScope==='global'||!state.quality.executed||state.quality.exit===null)break
   assert.ok(!state.uncertain&&!state.unresolved&&state.signal==='SIGKILL')
   if(grant&&spec.expires<=Date.now())break
 }
 save(join(root,'summary.json'),{total:account.total,binding,eligible:false,completeArms:results.filter(r=>!r.aborted&&r.quality.executed&&r.quality.exit!==null).map(r=>r.identity[2]),comparisonComplete:results.length===3&&results.every(r=>!r.aborted&&r.quality.executed&&r.quality.exit!==null),completed:results.filter(x=>!x.aborted).length})
 if(native&&results.length===labels.length)console.log('native capture',digest(results),'failed checks',results.map(r=>r.failedChecks?.length))
 if(!native&&!grant&&!fault&&results.length===labels.length&&!results.some(r=>r.aborted))console.log('preflight',preflightDigest(root,todo))
 Object.defineProperty(results,'root',{value:root})
 return results
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2)
 if(args.length===1&&args[0]==='--route-status'){
   console.log(routeStatus())
   process.exit()
 }
 const todo=args[0]==='--todo-once'||args[0]==='--native-todo'||args[0]==='--local-todo'
 const native=args.length===1&&['--native-local','--native-todo'].includes(args[0])
 assert.ok(native||!args.length||args.length===1&&args[0]==='--local-todo'||args.length===2&&['--authorized-once','--personal-once','--todo-once'].includes(args[0])&&args[1])
 const results=await run({grant:args[1],personal:args[0]==='--personal-once'||args[0]==='--todo-once',native,todo})
 for(const r of results)console.log(r.identity[2],r.stopReason??r.elapsed,r.outbound,r.quality)
 if(results.length!==(todo?1:3)||results.some(r=>r.aborted||!r.quality.executed))process.exitCode=1
 else if(native){
   try{console.log('native admission',nativeDigest(results.root,todo))}
   catch(e){console.error('BLOCKED',e.message);process.exitCode=2}
 }
}
