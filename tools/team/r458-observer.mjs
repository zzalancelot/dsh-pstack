import {apply as intake,name} from './observer.mjs'
import {channel} from 'node:diagnostics_channel'
import {appendFileSync} from 'node:fs'
import {validateUpgrade} from './r45-safety.mjs'
export {name}
export const inject=['agents','subagents']
export function apply(ctx){
 const write=(kind,data={})=>appendFileSync(process.env.DSH_HOME+'/events',JSON.stringify({kind,mono:Number(process.hrtime.bigint())/1e6,...data})+'\n')
 const used=new Set(),questions=ctx.get('userQuestions'),ask=questions?.ask
 const pending=new Map(),native=new Set()
 // Single Standard has no Full journal. Bind native writes to their DSH call IDs.
 if(process.env.ARM==='single')ctx.on('session/event',(session,{type,data})=>{
   const op=session.id+'/'+(data.callId??data.message?.toolCallId)
   if(type==='tool/call'&&['write','edit','apply_patch'].includes(data.name)){
     write('write-state',{op,phase:native.has(op)?'unknown':'dispatch'})
     native.add(op)
   }
   if(type==='tool/result'&&native.delete(op))write('write-state',{op,phase:data.message?.isError===false?'confirmed':'unknown'})
 })
 let latest
 const save=({data})=>{
   latest=data
   const current=new Set()
   for(const task of data.tasks){
     const p=task.pendingWrite
     if(!p)continue
     const op=JSON.stringify([data.coordinatorSessionId,task.id,task.revision,task.generation,p.file,p.before,p.backup])
     current.add(op)
     const unknown=p.failure!=null||task.lastTool?.phase==='unknown'||['failed','cancelled','cancelling'].includes(task.status)
     if(!pending.has(op)||unknown){
       const row={op,session:data.coordinatorSessionId,task:task.id,file:p.file,before:p.before,phase:unknown?'unknown':'dispatch',reason:p.failure}
       pending.set(op,{...row,seq:data.writeSeq??0,revision:task.revision,generation:task.generation})
       write('write-state',row)
     }
   }
   for(const [op,row] of pending)if(row.session===data.coordinatorSessionId&&!current.has(op)){
     const task=data.tasks.find(t=>t.id===row.task&&t.revision===row.revision&&t.generation===row.generation)
     const snap=task?.snapshots?.find(s=>s.seq>row.seq&&s.file===row.file&&s.before===row.before&&s.after)
     const phase=snap?'confirmed':task?.lastTool?.phase==='lost-visibility'&&task.lastTool.invoked===false?'not-invoked':'unknown'
     write('write-state',{op,phase,task:row.task,seq:snap?.seq})
     pending.delete(op)
   }
 }
 const deferred=e=>{
   if(process.env.ARM==='todo'&&latest?.coordinatorSessionId===e.session&&latest.todoHolds?.some(h=>h.id===e.deferred&&h.inputs.includes(e.input)&&h.status===e.status))
     write('deferred',{rpcId:e.input,subject:e.deferred,status:e.status,text:e.text})
 }
 channel('pstack.deferred').subscribe(deferred)
 channel('pstack.persist').subscribe(save)
 const timer=setInterval(()=>write('beat'),500)
 if(ask)questions.ask=function(input){
   const [q]=input.questions
   if(input.questions.length!==1||!q.id.startsWith('pstack-approval-')||q.intent?.approve!=='\u5141\u8bb8\u5f00\u542f /pstack')return ask.call(this,input)
   try{
     const card=latest.goals.flatMap(g=>g.approvals??[]).find(c=>'pstack-approval-'+c.id===q.id)
     const t=latest.tasks.find(t=>t.approvalId===card.id)
     if(input.agent.session.id!==latest.coordinatorSessionId)throw Error('owner')
     validateUpgrade(card,t.id,t.revision,used)
     write('upgrade',{card,task:t.id,revision:t.revision})
     return Promise.resolve({answers:[{id:q.id,selected:[q.intent.approve]}]})
   }catch{write('failed');throw Error('unverified upgrade')}
 }
 const find=id=>{
   const agent=ctx.get('agents').get(id)
   if(!agent||agent.session.id!==id||agent.session.header.parentSession)throw Error('unavailable session')
   return agent
 }
 // Headless has the agent registry but no web SessionController.
 const controller={
   async create({cwd}){
     if(cwd!==process.cwd())throw Error('workspace')
     const {agent}=await ctx.get('agents').create({sessionId:'session-'+crypto.randomUUID(),meta:{cwd},agentOptions:{...ctx.get('agentDefaultModel').currentSelection()}})
     return {sessionId:agent.session.id}
   },
   async resolveAgent(id){return {agent:find(id)}},
   async state({sessionId}){
     const agent=find(sessionId)
     return {running:agent.status!=='idle',queue:[...agent.inbox.nextTurn,...agent.inbox.nextStep],pendingInput:null}
   },
   async wait({sessionId}){await find(sessionId).whenIdle();return this.state({sessionId})},
   async cancel({sessionId}){
     const agent=find(sessionId)
     if(agent.status==='idle')return {accepted:true}
     if(typeof agent.cancel!=='function')throw Error('Unsupported cancellation')
     const response=await agent.cancel({kind:'user'})
     return {accepted:response!==false&&response?.accepted!==false}
   },
   async prompt({sessionId,requestId,content}){
   const {createUserMessage}=await import('file:///Applications/DeepSeek%20Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js')
   const agent=ctx.get('agents').get(sessionId)
   if(!agent||agent.session.id!==sessionId||agent.session.header.parentSession)throw Error('not primary')
   agent.followup(createUserMessage({content,source:{kind:'user',rpcId:requestId}}))
   return {accepted:true}
 }}
 ctx.provide?.('sessionController',controller)
 intake({get:key=>key==='sessionController'?controller:ctx.get(key),on:ctx.on.bind(ctx),effect:ctx.effect.bind(ctx)})
 ctx.effect(()=>()=>{clearInterval(timer);channel('pstack.deferred').unsubscribe(deferred);channel('pstack.persist').unsubscribe(save);if(ask)questions.ask=ask})
}
