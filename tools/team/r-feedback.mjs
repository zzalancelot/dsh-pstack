// Admission only. Never revoke a grant, move an assigned owner or delay
// a resumed attempt, approval or independent review.
export function windowLimit(units,max,now=Date.now()){
 let retained=0,lost=0,reviews=0
 for(const data of units){
   for(const goal of data.goals??[]){
     const history=goal.lifecycle
     if(!history?.length||history.at(-1).at<now-60000)continue
     if(goal.status==='verified'&&goal.productVerdict==='PASS')retained++
     else if(goal.status==='failed'||history.some(x=>x.state==='verified'&&x.at>=now-60000))lost++
   }
   reviews+=data.tasks.filter(t=>t.role==='acceptance'&&t.status==='queued'&&!t.paused&&!t.approvalId).length
 }
 // One outcome per unit in the rolling minute. Reserve capacity for
 // verification when failures offset progress, then reopen as they expire.
 return Math.max(1,max-(lost&&lost>=retained?1:0)-Math.min(reviews,max-1))
}
const paths=t=>t.writeScopes?.length?t.writeScopes:t.outputFile?[t.outputFile]:t.pool?.writes??[]
export function deferClaim(task,live,peers,limit,elsewhere,overlap){
 if(!task.pool||task.pool.claimedAt||task.role!=='worker'||task.sessionId||task.granted||
   task.plan||task.retryOf||task.priority>0)return false
 if(live.some(t=>t.status==="running"||t.status==="starting")&&live.length+elsewhere>=limit)return true
 const files=paths(task)
 return files.length>0&&[...live,...peers].some(other=>other!==task&&other.role==='worker'&&(other.status==='running'||other.status==='starting'||live.includes(other)&&other.status==='queued')&&
   !other.paused&&paths(other).length&&overlap(files,paths(other)))
}
