import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {join,dirname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {edition} from './r-edition.mjs'
import {profile} from './r458-native.mjs'
import {standIn} from './r47-standin.mjs'
import {target,view} from './r48-view.mjs'
import {version} from './r48-files.mjs'
import {physical} from './r48-full.mjs'

const app='/Applications/DeepSeek Harness.app'
const local=n=>new URL('./'+n+'.mjs',import.meta.url)
const paths=list=>list.map(p=>'(subpath '+JSON.stringify(p)+')').join('')
function sandbox(home,project,runtime,port){
 return '(version 1)(allow default)(deny network*)(deny file-read-data)(deny file-write*)'+
 '(allow file-read-data (literal "/") '+paths(['/private/var/db/dyld','/private/var/db/timezone','/usr','/System','/Library/Apple','/dev','/bin','/sbin','/private/etc',dirname(process.execPath),app,home,project,runtime])+')'+
 '(allow file-write* (literal "/dev/null") '+paths([home,project])+')'+
 '(allow network-outbound (remote ip "localhost:'+port+'"))'
}
function install(dir,home,broker){
 const runtime=join(dir,'runtime'),base=join(home,'profiles/short'),tools=join(runtime,'tools/team')
 const build=edition('.',runtime,['r37'])
 fs.writeFileSync(join(dir,'build.json'),JSON.stringify(build))
 fs.mkdirSync(join(base,'node_modules'),{recursive:true})
 fs.mkdirSync(tools,{recursive:true})
 for(const name of ['r48-view','r48-hook','observer','r458-observer','r45-safety','r45-audit'])fs.copyFileSync(local(name),join(tools,name+'.mjs'))
 fs.symlinkSync(runtime,join(base,'node_modules/ds-harness-pstack'))
 fs.writeFileSync(join(base,'package.json'),JSON.stringify({...profile.package,dependencies:{'ds-harness-pstack':'link:'+runtime}}))
 fs.writeFileSync(join(base,'cordis.yml'),profile.base)
 const patch=profile.patch.replace('@NODE@','/usr/bin/false').replace('@RUNNER@','disabled').replaceAll('@BROKER@',broker)
   .replace('@OBSERVER@',join(tools,'r48-hook.mjs')).replace('@SETTINGS@','defaultTaskMode: standard')
 fs.writeFileSync(join(base,'cordis.patch.yml'),patch)
 return runtime
}
export async function native(dir,project,p,api,rt,gateway){
 const home=join(dir,'home'),events=join(home,'events'),inputs=join(home,'inputs')
 fs.mkdirSync(home,{recursive:true,mode:0o700})
 for(const name of [events,inputs,join(home,'experiment')])fs.writeFileSync(name,'',{flag:'wx'})
 const read=()=>fs.readFileSync(events,'utf8').split('\n').slice(0,-1).map(x=>JSON.parse(x))
 const unsafe=()=>read().some(e=>e.kind==='failed'||e.kind==='scopeDenied'||e.outside||e.risk==='unsafe')
 gateway?.monitor(unsafe)
 function deny(){
   if(gateway)gateway.stop('unsafe tool')
   else rt.stop('unsafe tool')
   throw Error('unsafe tool')
 }
 const route='/'+randomUUID(),ops=new Map()
 let h,session,current,child,watch,closing=false
 function bind(){
   const input=read().find(e=>e.primary&&e.kind==='input')
   session=input.session
   h=api.bind(p,input,project)
   api.record('host',{p,home:physical(home),project:physical(project),pid:child.pid})
 }
 function ensure(c){
   assert.ok(c===current)
   if(!h)bind()
   if(!c.job){
     c.job=rt.open(h,api.claim(h,c.t.id,c.t.revision,randomUUID()),c.scope,c.options.contribution)
     c.unpin=c.job.pin()
   }
   return c.job
 }
 async function tool(c,args){
   const {op,agent,file,stage,tool}=args
   if(stage==='security')deny()
   if(stage!=='finish')gateway?.check()
   const j=ensure(c)
   if(stage==='report'){
     j.check()
     assert.ok(!c.report&&args.root===session&&['submit','blocked'].includes(args.status)&&typeof args.reason==='string'&&args.reason.trim()&&args.reason.length<=500)
     c.report={status:args.status,reason:args.reason}
     api.record('report',{task:j.t.id,p,...c.report})
     return {recorded:true}
   }
   if(stage==='finish'){
     const ticket=ops.get(op)
     assert.ok(ticket,'unknown operation')
     ops.delete(op)
     if(ticket.write){
       const ok=args.ok&&!c.options.lose
       rt.io.finish(op,ok)
       if(!ok)throw Error('unknown write')
     }else if(args.ok){
       if(target(project,ticket.file)==='unsafe')deny()
       if(version(project,ticket.file)!==ticket.before){
         rt.io.forget(j.t,ticket.agent,ticket.file)
         api.record('local-denial',{task:j.t.id,p,op,tool:'read',code:'stale',strikes:c.strikes})
       }else rt.io.observe(j.t,ticket.agent,ticket.file,ticket.before)
     }
     return {ok:true}
   }
   if(stage!=='begin'||args.root!==session||!op.startsWith(agent+'/'))deny()
   const kind=target(project,file)
   if(kind==='unsafe'||!['read','write','edit'].includes(tool))deny()
   assert.ok(!c.report,'post-report tool')
   j.check()
   function local(code,reason){
     if(code==='scope'&&++c.strikes===3){
       c.limited=true
       api.record('task-limit',{task:j.t.id,p,strikes:c.strikes})
     }
     api.record('local-denial',{task:j.t.id,p,op,tool,code,strikes:c.strikes})
     return {ok:false,reason:c.limited?'assignment restricted':reason}
   }
   if(c.limited)return local('limited','assignment restricted')
   if(kind==='directory'&&tool==='read'){
     const listing=view(project,c.scope)
     api.record('browse',{task:j.t.id,p,op,count:listing.files.length})
     return {ok:true,listing}
   }
   if(kind==='unavailable'||!c.scope.includes(file)||tool!=='read'&&!(c.options.outputs??j.scope).includes(file))
     return local('scope','Use only the assigned files and permitted outputs.')
   if(kind==='missing'&&tool!=='write'){
     if(tool==='read')rt.io.forget(j.t,agent,file)
     return local('missing','File absent. Use write to create an assigned output.')
   }
   try{version(project,file)}catch{deny()}
   if(tool==='read'){
     ops.set(op,{agent,file,before:version(project,file)})
   }else{
     assert.ok(['edit','write'].includes(tool))
     try{
       await rt.io.begin(j.t,agent,op,[file],c.options.outputs??j.scope,j.check,j.signal,c.options.grant)
     }catch(e){
       if(target(project,file)==='unsafe')deny()
       if(e.message!=='read current file and regenerate')throw e
       return local('stale',e.message)
     }
     ops.set(op,{write:true})
     const before=rt.io.tickets.get(op).before[0]
     await c.options.during?.(file)
     assert.equal(version(project,file),before,'changed before native operation')
     gateway?.check()
     j.check()
   }
   return {ok:true}
 }
 async function settled(c){
   const until=Date.now()+15000
   while(ops.size&&!c.error&&Date.now()<until)await sleep(5)
   if(c.error)throw c.error
   assert.equal(ops.size,0,'receipt timeout')
 }
 let handling=0
 const server=createServer(async(req,res)=>{
   handling++
   const c=current
   try{
     assert.ok(req.method==='POST'&&c)
     let raw=''
     for await(const buf of req){raw+=buf;assert.ok(raw.length<500000)}
     const body=JSON.parse(raw)
     if(req.url===route+'/tool'){
       res.end(JSON.stringify(await tool(c,body)))
       return
     }
     assert.equal(req.url,route+'/chat/completions')
     gateway?.check()
     const j=ensure(c)
     await settled(c)
     if(gateway&&c.step>0){
       const observed=read().slice(c.offset).filter(e=>e.kind==='assistant').reduce((n,e)=>n+e.tokens,0)
       if(observed!==c.tokens){gateway.stop('meter');throw Error('meter')}
     }
     if(c.limited){
       gateway?.reconcile(p,c.tokens)
       throw Error('assignment restricted')
     }
     const names=body.tools.map(t=>t.function.name)
     assert.ok(['pstack_pill','todo_write','subagent','pstack_delivery'].every(n=>names.includes(n)),names.join(','))
     // request/context is a session event, not a per-request receipt.
     // Each private broker charges every HTTP attempt to its owning P once.
     const sessions=new Set(read().slice(c.offset).map(e=>e.session).filter(Boolean))
     if(!sessions.has(session)){rt.stop('missing attribution');throw Error('missing attribution')}
     const step=c.step++
     const id=randomUUID()
     const result=await j.model(id,async()=>{
       if(gateway){
         assert.ok(!c.plan)
         return gateway.request(p,id,body,read().length)
       }
       await c.options.before?.(step)
       const action=await c.plan(step,body.messages)
       assert.ok(action,'no more fixture replies')
       const chunk=standIn(body,action)
       return {tokens:9,chunk,terminal:!action.tool}
     },sessions.size===1?session:null)
     c.tokens+=result.tokens
     gateway?.check()
     // A terminal fixture reply with no tool must reach CLI end/usage so
     // the retiring generation can be discarded. Never bypass a global stop.
     if(gateway||!result.terminal||!j.signal.aborted||rt.stats().stopped)j.check()
     res.writeHead(200,{'content-type':'text/event-stream'})
     res.end(result.chunk)
   }catch(e){
     if(unsafe())gateway?.stop('unsafe tool')
     if(c)c.error=e
     res.destroy()
   }finally{handling--}
 })
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const port=server.address().port,broker='http://127.0.0.1:'+port+route
 function close(){
   if(closing)return
   closing=true
   if(child?.pid&&child.exitCode===null)try{process.kill(-child.pid,'SIGKILL')}catch{}
   watch?.stdin.end()
   server.closeAllConnections();server.close()
 }
 const exit=()=>{if(!closing&&current)current.error=Error('session exited')}
 function launch(text){
   const runtime=install(dir,home,broker)
   api.record('sandbox',{p,listener:'127.0.0.1',port,policy:sandbox(home,project,runtime,port)})
   const fd=fs.openSync(join(dir,'host.log'),'wx')
   child=spawn('/usr/bin/sandbox-exec',['-p',sandbox(home,project,runtime,port),app+'/Contents/Resources/runtime/cli/bin/dsh','short','--permission-mode','workspace-write','--approval-policy','never','--json','-'],{
     detached:true,cwd:project,stdio:['pipe',fd,fd],env:{LOCAL_ONLY_KEY:'isolated-placeholder',DSH_DISABLE_TELEMETRY:'1',PATH:dirname(process.execPath)+':/usr/bin:/bin',HOME:home,DSH_HOME:home,TMPDIR:home,ARM:'r48',BROKER:broker,PSTACK_TRIAL_PARENT:dir}})
   fs.closeSync(fd)
   child.on('exit',exit);child.on('error',exit);child.stdin.on('error',exit)
   watch=spawn(process.execPath,[local('r458-watch').pathname,String(child.pid),String(gateway?.end??process.hrtime.bigint()+120000000000n)],{env:{},stdio:['pipe','ignore','ignore']})
   watch.on('exit',exit);watch.stdin.on('error',exit)
   child.stdin.end('/pstack '+text)
 }
 async function run(t,scope,plan,checker,options={}){
   assert.ok(!current&&!closing)
   const c=current={t,scope,plan,options,step:0,tokens:0,strikes:0}
   const offset=read().length,deadline=Date.now()+(gateway?600000:30000)
   const started=performance.now()
   c.offset=offset
   const text=t.inputs.join('\n')
   try{
     if(h)ensure(c)
     fs.appendFileSync(inputs,JSON.stringify({id:randomUUID(),text})+'\n')
     if(!child)launch(text)
     while(Date.now()<deadline){
       gateway?.check()
       if(unsafe())deny()
       if(c.error)throw c.error
       const rows=read().slice(offset)
       if(gateway){
         const beat=rows.findLast(e=>e.kind==='beat')
         if((beat?Number(process.hrtime.bigint())/1e6-beat.mono:performance.now()-started)>10000){
           gateway.stop('lost telemetry')
           throw Error('lost telemetry')
         }
       }
       if(rows.some(e=>e.kind==='end'&&e.primary)){
         await settled(c)
         const tokens=rows.filter(e=>e.kind==='assistant').reduce((n,e)=>n+e.tokens,0)
         gateway?.reconcile(p,tokens)
         if(tokens!==c.tokens){rt.stop('meter');throw Error('meter')}
         api.record('usage',{task:t.id,p,tokens,requests:c.step})
         assert.equal(rows.find(e=>e.kind==='end'&&e.primary).reason,'completed')
         if(c.job.signal.aborted){api.record('discarded',{task:t.id,generation:c.job.t.generation});return}
         if(options.exitAfterTurn){
           process.kill(-child.pid,'SIGKILL')
           const [code,signal]=await once(child,'exit')
           api.record('session-exit',{task:t.id,p,code,signal})
           throw Error('session exited')
         }
         if(!c.report||c.report.status==='blocked'){
           c.job.fail(c.report?.reason??'no delivery report')
           return
         }
         if(!checker){c.job.fail('missing check');return}
         await c.job.deliver(checker,options.outputs)
         return
       }
       await sleep(10)
     }
     throw Error('timeout')
   }catch(e){
     close()
     c.job?.fail(c.limited?'assignment restricted':gateway?'local execution stopped':e.message)
     throw e
   }finally{c.unpin?.();current=null}
 }
 async function drain(){
   close()
   while(handling||child?.pid&&child.exitCode===null&&child.signalCode===null)await sleep(10)
 }
 return {run,close,drain,terminate:()=>process.kill(-child.pid,'SIGKILL')}
}
