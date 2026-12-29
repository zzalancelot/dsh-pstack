// Only store stable input ids. A question or a status request can legitimately
// have no dispatch, so surface it for review without manufacturing work.
export function identity(session,event){
 const source=event?.data?.source
 if(event?.type!=='user/message'||source?.kind!=='user'||event.surfaceOp?.op==='replace'||
    session.isOwnSeq?.(event.seq)===false||typeof source.rpcId!=='string')return
 const prefix=session.id+'/resume-intake/'
 return source.rpcId.startsWith(prefix)?source.rpcId.slice(prefix.length):source.rpcId
}
export function observe(data,id,goal,action){
 if(!data.team?.enabled||!id)return false
 const ledger=data.delivery??={inputs:[]}
 let item=ledger.inputs.find(x=>x.id===id)
 const fresh=!item
 if(!item){
   item={id,links:[],at:Date.now()}
   ledger.inputs.push(item)
 }
 if(!goal?.teamId||goal.teamId!==data.team.id)return fresh
 if(item.links.some(x=>x.goal===goal.id&&x.revision===goal.revision&&x.action===action))return fresh
 item.links.push({goal:goal.id,revision:goal.revision,action})
 return true
}
export function capture(data){
 if(!data.team?.enabled)return
 for(const g of data.goals??[]){
   if(g.teamId!==data.team.id)continue
   const rows=g.lifecycle??=[]
   const last=rows.at(-1)
   const state=g.withdrawal?.state??g.status
   if(last?.revision===g.revision&&last.state===state)continue
   rows.push({revision:g.revision,state,at:Date.now()})
 }
}
export function overview(data){
 if(!data.team?.enabled)return
 const inputs=data.delivery?.inputs??[]
 const unmatched=inputs.filter(x=>!x.links.length).map(x=>x.id)
 const unresolved=(data.goals??[]).filter(g=>g.teamId===data.team.id&&
   (g.withdrawal?g.withdrawal.state!=='withdrawn':!['verified','cancelled'].includes(g.status)))
 return {unmatched,unresolved:unresolved.map(g=>[g.id,g.revision,g.withdrawal?.state??g.status])}
}
