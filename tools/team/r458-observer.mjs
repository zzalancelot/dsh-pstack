import {apply as intake,name,inject} from './observer.mjs'
import {channel} from 'node:diagnostics_channel'
import {appendFileSync} from 'node:fs'
import {validateUpgrade} from './r45-safety.mjs'
export {name,inject}
export function apply(ctx){
 const write=(kind,data={})=>appendFileSync(process.env.DSH_HOME+'/events',JSON.stringify({kind,...data})+'\n')
 const used=new Set(),questions=ctx.get('userQuestions'),ask=questions?.ask
 let latest
 const save=({data})=>{
   latest=data
   write('pending',{tasks:data.tasks.filter(t=>t.pendingWrite).map(t=>t.id)})
 }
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
 intake(ctx)
 ctx.effect(()=>{clearInterval(timer);channel('pstack.persist').unsubscribe(save);if(ask)questions.ask=ask})
}
