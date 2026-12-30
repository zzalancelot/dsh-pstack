import {createHash} from 'node:crypto'
export async function operate(inflight,id,args,actor,locked,open,save,apply){
 const {operationId,goalId,revision}=args
 if(!/^[\w.-]{1,96}$/.test(operationId)||typeof operationId!=='string'||!goalId||!Number.isSafeInteger(revision)||revision<1)throw Error('Expected operationId, goalId and revision')
 const key=JSON.stringify([id,operationId])
 const hash=createHash('sha256').update(JSON.stringify([actor,Object.entries(args).sort(([a],[b])=>a.localeCompare(b))])).digest('hex')
 const verify=old=>{if(old.hash!==hash)throw Error('Conflicting operationId')}
 const pending=inflight.get(key)
 if(pending){verify(pending);return {...await pending.promise,replayed:true}}
 const update=fn=>locked(id,async()=>{
   const tree=await open(id),rows=tree.data.controlOps??=[]
   const row=rows.find(r=>r.operationId===operationId)
   if(row)verify(row)
   const result=fn(rows,row)
   await save(tree)
   return result
 })
 const promise=(async()=>{
   const existing=await update((rows,row)=>{
     if(row){
       if(row.state!=='done')throw Error('Operation outcome unknown; reconcile before retry')
       return {...row.receipt,replayed:true}
     }
     rows.push({operationId,goalId,revision,hash,state:'pending'})
   })
   if(existing)return existing
   const result=await apply()
   await update((rows,row)=>{row.state='done';row.receipt=structuredClone(result)})
   return result
 })()
 inflight.set(key,{hash,promise})
 try{return await promise}finally{inflight.delete(key)}
}
