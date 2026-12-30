// Recovery uses the durable input link, never similarity of titles or prompts.
export function controlReceipt(data,id,args){
 if(!id||!data.team?.enabled)return
 const links=data.delivery?.inputs.find(x=>x.id===id)?.links??[]
 const link=links.find(x=>x.action==='revise')
 if(!link){
   if(args&&links.some(x=>x.action==='dispatch'))throw Error('Input already dispatched')
   return
 }
 const goal=data.goals.find(g=>g.id===link.goal)
 if(!goal?.todo)return
 if(args&&(args.goalId!==goal.id||args.revision!=null&&args.revision!==link.revision-1||
    link.targets&&JSON.stringify(link.targets)!==JSON.stringify(args.taskIds)))throw Error('Conflicting input receipt')
 const tasks=data.tasks.filter(t=>t.goalId===goal.id&&t.revision===link.revision&&(!link.tasks||link.tasks.includes(t.id)))
 return {replayed:true,action:link.action,goalId:goal.id,revision:link.revision,currentRevision:goal.revision,
   status:goal.revision!==link.revision?'superseded':goal.status,tasks:tasks.map(t=>({id:t.id,status:t.status})),
   jobs:tasks.map(t=>[t.id,t.status,t.blockers??[]]),message:'Revision already recorded. No dispatch.'}
}
