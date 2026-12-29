// Validate the persisted graph before restoring any worker. No attempt to
// infer ownership or an IO result from current file contents.
const indexes=new WeakMap()
function requireSafe(condition){
 if(!condition)throw Error('Unsafe delivery checkpoint. Inspect stored revisions and ownership before recovery.')
}
export function inputIndex(inputs){
 const prior=indexes.get(inputs)
 if(prior?.size===inputs.length)return prior
 const index=new Map(inputs.map(row=>[row.id,row]))
 requireSafe(index.size===inputs.length)
 indexes.set(inputs,index)
 return index
}
export function restore(data){
 if(!data.team)return false
 let changed=false
 const goals=new Map((data.goals??[]).map(g=>[g.id,g]))
 const tasks=new Map(data.tasks.map(t=>[t.id,t]))
 requireSafe(tasks.size===data.tasks.length&&goals.size===(data.goals?.length??0))
 const inputs=data.delivery?.inputs??[]
 requireSafe(Array.isArray(inputs))
 inputIndex(inputs)
 for(const row of inputs)requireSafe(typeof row.id==='string'&&Array.isArray(row.links)&&row.links.every(link=>{
   const g=goals.get(link.goal)
   return g?.teamId===data.team.id&&Number.isSafeInteger(link.revision)&&link.revision>0&&link.revision<=g.revision
 }))
 const requests=new Set()
 for(const g of goals.values()){
   if(!g.teamId)continue
   requireSafe(g.teamId===data.team.id)
   if(g.requestId){
     requireSafe(!requests.has(g.requestId))
     requests.add(g.requestId)
   }
   if(g.withdrawal){
     const w=g.withdrawal
     requireSafe(w.goalId===g.id&&w.teamId===g.teamId&&w.revision===g.revision&&w.requestId===g.requestId&&Array.isArray(w.reserved))
   }
   for(const q of g.integrations??[]){
     requireSafe(q.revision===g.revision&&q.file&&Array.isArray(q.jobs)&&q.jobs.length&&new Set(q.jobs).size===q.jobs.length)
     for(const job of q.jobs){
       const owners=data.tasks.filter(t=>t.goalId===g.id&&t.revision===q.revision&&!t.retriedBy&&t.parallelId===job)
       requireSafe(owners.length===1&&owners[0].outputFile===q.file)
     }
   }
 }
 const validated=new Set()
 for(const t of tasks.values()){
   const chain=new Set()
   for(let node=t;node.retriedBy&&!validated.has(node);node=tasks.get(node.retriedBy)){
     const next=tasks.get(node.retriedBy)
     requireSafe(next&&!chain.has(node)&&next.goalId===node.goalId)
     chain.add(node)
   }
   for(const node of chain)validated.add(node)
   if(!t.pendingWrite)continue
   const g=goals.get(t.goalId)
   requireSafe(g&&t.pendingWrite.file)
   const w=g.withdrawal
   if(w&&(w.state!=='pending'||!w.reserved.includes(t.pendingWrite.file))){
     w.state='pending'
     if(!w.reserved.includes(t.pendingWrite.file))w.reserved.push(t.pendingWrite.file)
     w.unresolved=['pending-write']
     changed=true
   }
 }
 return changed
}
