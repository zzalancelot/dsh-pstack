// Offline by default. Each Standard has its own installed CLI, private profile and
// loopback responder. No provider configuration or credentials are loaded.
import fs from 'node:fs'
import {join,dirname} from 'node:path'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {prepare} from './r45.mjs'
import {policy,profile,isolatedCheck} from './r458.mjs'
import {profile as spec} from './r458-native.mjs'

export async function standard(root,id,registry,gate){
 const base=join(root,id)
 fs.mkdirSync(base,{mode:0o700})
 const {manifest}=await prepare(base,'single')
 const dir=join(base,'single'),home=join(dir,'home'),project=join(dir,'project'),runtime=join(dir,'runtime')
 const route='/'+randomUUID(),events=join(home,'events'),inputs=join(home,'inputs')
 for(const f of [events,inputs,join(home,'experiment')])fs.writeFileSync(f,'',{flag:'wx'})
 const pending=new Set(),frames=[]
 let failure,child,script,handle,watch,busy=false
 const abort=new AbortController()
 const server=createServer(async(req,res)=>{
   try{
     assert.equal(req.method,'POST')
     if(req.url===route+'/node-check'){
       assert.ok(!gate)
       res.end(JSON.stringify(await isolatedCheck(project,abort.signal,10000)))
       return
     }
     assert.equal(req.url,route+'/chat/completions')
     let raw=''
     for await(const chunk of req){raw+=chunk;assert.ok(raw.length<500000)}
     const {tools,model,stream,messages}=JSON.parse(raw)
     assert.ok(stream&&busy&&frames.length<64)
     const names=tools.map(x=>x.function.name)
     assert.ok(['pstack_pill','subagent','todo_write'].every(n=>names.includes(n)),names.join(','))
     if(gate){
       const chunk=await gate.request(id,project,JSON.parse(raw),script)
       res.writeHead(200,{'content-type':'text/event-stream'})
       res.end(chunk)
       return
     }
     const action=script.shift()
     if(action?.gate)await action.gate()
     assert.ok(action,'unexpected inference')
     const msg={role:'assistant',content:action.text??''}
     if(action.tool){
       assert.ok(names.includes(action.tool),names.join(','))
       msg.tool_calls=[{id:randomUUID(),type:'function',index:0,function:{name:action.tool,arguments:JSON.stringify(action.args)}}]
     }
     frames.push({at:Date.now(),tools:names,call:action.tool,last:messages.at(-1).role})
     const chunks=[{choices:[{index:0,delta:msg,finish_reason:null}]},{choices:[{index:0,delta:{},finish_reason:action.tool?'tool_calls':'stop'}]},{choices:[],usage:{prompt_tokens:7,completion_tokens:2,total_tokens:9}}]
     res.writeHead(200,{'content-type':'text/event-stream'})
     res.end(chunks.map(c=>'data: '+JSON.stringify({id:randomUUID(),model,object:'chat.completion.chunk',created:1,...c})+'\n\n').join('')+'data: [DONE]\n\n')
   }catch(e){failure=e;gate?.stop(e);res.destroy()}
 })
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const port=server.address().port,broker='http://127.0.0.1:'+port+route
 function close(){
   if(abort.signal.aborted)return
   abort.abort()
   watch?.stdin.end()
   if(handle)registry.detach(handle)
   if(child?.pid&&child.exitCode===null)try{process.kill(-child.pid,'SIGKILL')}catch{}
   server.closeAllConnections()
   server.close()
 }
 const read=()=>fs.readFileSync(events,'utf8').split('\n').slice(0,-1).map(s=>JSON.parse(s))
 async function turn(text,actions){
   assert.ok(!busy&&!abort.signal.aborted)
   busy=true
   script=actions.slice()
   gate?.begin(id,text)
   const offset=read().length,deadline=Date.now()+(gate?180000:20000)
   fs.appendFileSync(inputs,JSON.stringify({id:randomUUID(),text})+'\n')
   if(!offset||!handle)child.stdin.end('/pstack '+text)
   while(Date.now()<deadline){
     gate?.guard()
     if(failure)throw failure
     assert.equal(child.exitCode,null,'CLI exited')
     const rows=read().slice(offset)
     for(const e of rows){
       if(['failed','scopeDenied'].includes(e.kind)||e.outside||e.phase==='unknown')throw Error('unsafe event')
     }
     if(rows.some(e=>e.primary&&e.kind==='end')){
       assert.equal(rows.find(e=>e.primary&&e.kind==='end').reason,'completed')
       assert.equal(script.length,0)
       gate?.finish(id,rows)
       for(const e of rows.filter(e=>e.kind==='write-state')){
         if(e.phase==='dispatch')pending.add(e.op)
         else assert.ok(pending.delete(e.op))
       }
       assert.equal(pending.size,0)
       const input=rows.find(e=>e.primary&&e.kind==='input')
       handle??=registry.bind(id,project,input)
       assert.equal(registry.who(handle).session,input.session)
       busy=false
       return rows.filter(e=>e.primary&&e.kind==='assistant').at(-1).text
     }
     await sleep(20)
   }
   throw Error('turn timeout')
 }
 try{
   gate?.guard()
   profile(home,runtime,{profile:spec},broker,manifest)
   const app='/Applications/DeepSeek Harness.app'
   const fd=fs.openSync(join(dir,'evidence/host.log'),'wx')
   child=spawn('/usr/bin/sandbox-exec',['-p',policy([project,home,runtime,app],[project,home],port),app+'/Contents/Resources/runtime/cli/bin/dsh','short','--permission-mode','workspace-write','--approval-policy','never','--json','-'],{
     detached:true,cwd:project,stdio:['pipe',fd,fd],env:{LOCAL_ONLY_KEY:'isolated-placeholder',DSH_DISABLE_TELEMETRY:'1',PATH:dirname(process.execPath)+':/usr/bin:/bin',HOME:home,DSH_HOME:home,TMPDIR:home,ARM:'single',BROKER:broker,PSTACK_TRIAL_PARENT:dir}})
   fs.closeSync(fd)
   child.on('error',e=>failure=e)
   child.stdin.on('error',e=>failure=e)
   if(gate){
     gate.register(id,read,close,project)
     watch=spawn(process.execPath,[new URL('./r458-watch.mjs',import.meta.url).pathname,String(child.pid),String(gate.end)],{env:{},stdio:['pipe','ignore','ignore']})
     const lost=()=>{if(!abort.signal.aborted)gate.stop(Error('lost host'))}
     watch.on('error',lost);watch.on('exit',lost);watch.stdin.on('error',lost);child.on('exit',lost)
   }
   await turn('Open independent Standard workspace '+id+'; do not use tools. Reply only Ready.',gate?[]:[{text:'Ready for assignments.'}])
   return {id,handle,project,turn,close,frames,read,pending}
 }catch(e){close();throw e}
}
