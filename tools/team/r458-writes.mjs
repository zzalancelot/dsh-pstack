// Per-operation monotonic deadlines. A missing transition is not a receipt.
export function writes(state,limit,now=()=>performance.now()){
 const open=new Map(),log=state.writes=[]
 let fault
 function stop(reason){
   fault??=reason
   state.unresolved??=[...open.values()]
   throw Error(fault)
 }
 function check(final=false){
   if(fault)stop(fault)
   for(const item of open.values())if(now()-item.at>=limit||final)stop('pending write timeout')
 }
 function update(event){
   check()
   const {op,phase}=event
   const lag=event.mono==null?0:Math.max(0,Number(process.hrtime.bigint())/1e6-event.mono)
   const at=now()-lag
   log.push({...event,seen:now(),at})
   if(!op||phase==='unknown'){
     open.set(op,event)
     stop('unknown write')
   }
   if(phase==='dispatch'){
     if(!open.has(op))open.set(op,{op,at,task:event.task,file:event.file})
     check()
   }else if(['confirmed','not-invoked'].includes(phase)&&open.has(op))open.delete(op)
   else stop('missing write telemetry')
 }
 return {check,update}
}
