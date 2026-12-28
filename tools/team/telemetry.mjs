// Controller time is sampled before it drains the observations file. Hold
// work records for two pump cycles, preserving their original measurement.
// A delayed record beyond the trial window remains unscored.
export function delayWork(emit,clock=Date.now){
  const waiting=[]
  return {
    send(row){
      if(row.type==='work'||row.type==='rework')waiting.push({row,ready:clock()+250})
      else emit(row)
    },
    flush(){
      const now=clock()
      while(waiting.length&&waiting[0].ready<=now)emit(waiting.shift().row)
    }
  }
}

// Only audited host events count. Time zero is the controller's start marker.
export function telemetry(inputs, origin, emit) {
  const refs=new Map(), done=new Set(), last=new Map()
  let active, first=true, tokens=0, latest
  return e=>{
    const evidence=e.session+'#'+(e.seq??e.callId??e.task??e.at)
    if(e.kind==='input' && e.primary){
      const id=e.rpcId??(first?inputs.keys().next().value:undefined)
      first=false
      active=inputs.has(id)?id:undefined
      latest=active??latest
    }
    if(e.kind==='receipt'){
      const ref=e.rpcId??active
      if(!inputs.has(ref))return
      refs.set(e.goal,ref)
      // This is the host-visible dispatch receipt, never an invented assistant reply.
      emit({type:'decision',ref,actor:'Primary',evidence,text:[e.goal,...e.tasks].join(' '),verified:true})
    }
    if(e.kind==='assistant'){
      if(e.primary && active && e.text?.trim())emit({type:'decision',ref:active,actor:'Primary',text:e.text.slice(0,2500),verified:true,evidence})
      if(latest && Number.isSafeInteger(e.tokens) && e.tokens>0){
        tokens+=e.tokens
        emit({type:'usage',ref:latest,actor:e.primary?'Primary':e.session,verified:true,evidence,tokens})
      }
    }
    if(e.kind==='tool' && e.primary && latest && ['write','edit','bash','pstack_check'].includes(e.name))
      emit({type:'violation',ref:latest,actor:'Primary',verified:true,evidence:evidence+'/'+e.name})
    const ref=refs.get(e.goal)
    if(!ref||!e.session||e.role==='acceptance'||e.role==='analyst')return
    const actor=e.session, job=e.job??e.task
    if(e.kind==='work'){
      // Activity spans begin at step/start. Collapse overlapping calls of one actor.
      const start=Math.max((e.start-origin)/1000,inputs.get(ref).at,last.get(actor)??0)
      const stop=(e.end-origin)/1000
      if(stop<=start)return
      last.set(actor,stop)
      emit({type:'work',ref,actor,job,evidence,start,stop,verified:true})
    }
    if(e.kind==='saved' && ['worker','repair'].includes(e.role) && e.status==='completed' && e.report==='PASS' && !done.has(e.task)){
      done.add(e.task)
      emit({type:'delivery',ref,actor,job,evidence:evidence+'/'+e.revision,verified:true})
    }
  }
}
