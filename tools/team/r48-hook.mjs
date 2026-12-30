// Copied into the private CLI profile only. No dispatch from chat text.
import {appendFileSync} from 'node:fs'
import {target,classify} from './r48-view.mjs'
import {registerPublicTool} from '../../lib/tool-surface.mjs'
import {apply as install} from './r458-observer.mjs'
export const name='shared-project-guard'
export const inject=['agents','subagents','tools']
export function apply(ctx){
 const endpoint=new URL(process.env.BROKER+'/tool')
 if(endpoint.protocol!=='http:'||endpoint.hostname!=='127.0.0.1')throw Error('offline only')
 install({get:k=>k==='userQuestions'?undefined:ctx.get(k),provide:ctx.provide.bind(ctx),effect:ctx.effect.bind(ctx),on:ctx.on.bind(ctx)})
 const open=new Map(),views=new Map()
 ctx.on('tools/execute',async(exec,next)=>{
   const op=exec.agent.session.id+'/'+exec.callId
   if(!views.has(op)){
     if(exec.name==='read'&&target(process.cwd(),exec.arguments.file_path??exec.arguments.path)==='directory')
       throw Error('missing authorized view')
     return next()
   }
   const text=JSON.stringify(views.get(op))
   const value={path:'.',offset:1,lines:[{number:1,text}],totalLines:1}
   views.delete(op)
   return {isError:false,value,content:[{type:'text',text}]}
 },{prepend:true})
 let root
 const post=async data=>{
   const result=await fetch(endpoint,{method:'POST',redirect:'error',body:JSON.stringify(data),signal:AbortSignal.timeout(15000)})
   if(!result.ok)throw Error('dispatch unavailable')
   return result.json()
 }
 registerPublicTool(ctx.get('tools'),{
   name:'pstack_delivery',description:'Report only your current assignment. Submission requires an independent host check.',
   parameters:{type:'object',additionalProperties:false,required:['status','reason'],properties:{
     status:{type:'string',enum:['submit','blocked']},reason:{type:'string',minLength:1,maxLength:500}}},
   output:{schema:{type:'object',additionalProperties:true},render:(_,v)=>[{type:'text',text:JSON.stringify(v)}]},
   async execute({status,reason},exec){
     if(!root||exec.agent?.session?.id!==root)throw Error('not primary')
     return post({stage:'report',root,status,reason})
   }
 },agent=>!agent.session.header?.parentSession)
 ctx.on('session/event',(s,{type,data})=>{
   if(type==='user/message'&&!s.header?.parentSession)root??=s.id
   if(type==='tool/call'&&['read','write','edit'].includes(data.name)){
     let kind='unsafe'
     try{kind=classify(process.cwd(),JSON.parse(data.arguments))}catch{}
     appendFileSync(process.env.DSH_HOME+'/events',JSON.stringify({kind:'path-check',risk:kind,callId:data.callId})+'\n')
   }
   if(type!=='tool/result')return
   const op=s.id+'/'+data.message?.toolCallId
   views.delete(op)
   if(!open.delete(op))return
   post({op,stage:'finish',ok:data.message.isError===false}).catch(()=>process.exit(74))
 })
 ctx.on('tools/pre-execute',async(exec,next)=>{
   const deny=reason=>({kind:'deny',reason})
   const s=exec.agent?.session,a=exec.arguments??{}
   if(!root||!s||!exec.callId)return deny('missing session')
   // No escape through shell, patch, filesystem management, custom checks or jobs.
   if(exec.name==='pstack_delivery'&&s.id===root)return next()
   if(['todo_write','list_agents','wait_agent','subagent','subagent_fork'].includes(exec.name))return next()
   if(!['write','read','edit'].includes(exec.name))return deny('unsupported in shared experiment')
   const file=a.file_path??a.path
   if(classify(process.cwd(),a)==='unsafe'){
     await post({stage:'security'})
     return deny('unsafe tool')
   }
   const op=s.id+'/'+exec.callId
   const result=await post({stage:'begin',op,agent:s.id,file,tool:exec.name,root})
   if(!result.ok)return deny(result.reason)
   if(result.listing)views.set(op,result.listing)
   else open.set(op,true)
   return next()
 },{prepend:true})
}
