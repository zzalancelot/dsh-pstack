export function ordered(data,task,parents){
 const files=new Map()
 for(const p of parents)if(p.outputVersion){
   const file=p.outputVersion.file
   if(!files.has(file))files.set(file,[])
   files.get(file).push(p)
 }
 const out=[]
 for(const [file,list] of files){
   if(list.length===1){out.push(list[0].outputVersion);continue}
   const g=data.goals.find(g=>g.id===task.goalId)
   const queues=g?.integrations?.filter(q=>q.file===file&&q.revision===task.revision)
   if(!g?.teamId||g.teamId!==data.team?.id||g.withdrawal||g.status==='cancelled'||g.revision!==task.revision||queues?.length!==1)return
   const jobs=queues[0].jobs
   const chain=list.slice().sort((a,b)=>jobs.indexOf(a.parallelId)-jobs.indexOf(b.parallelId))
   let prior,seq=0
   for(const p of chain){
     if(p.goalId!==g.id||p.revision!==g.revision||p.status!=='completed'||p.report?.verdict!=='PASS'||p.retriedBy||
       p.pendingWrite||p.outputFile!==file||!p.outputVersion.digest||!jobs.includes(p.parallelId)||new Set(jobs).size!==jobs.length)return
     if(prior&&(!p.plannedDependencies?.includes(prior.id)||jobs.indexOf(p.parallelId)!==jobs.indexOf(prior.parallelId)+1))return
     const writes=p.snapshots?.filter(s=>s.file===file)
     if(!writes?.length)return
     let before=prior?.outputVersion.digest??writes[0].before
     for(const w of writes){
       if(!Number.isSafeInteger(w.seq)||w.seq<=seq||w.before!==before||!w.after)return
       seq=w.seq
       before=w.after
     }
     if(before!==p.outputVersion.digest)return
     prior=p
   }
   out.push(prior.outputVersion)
 }
 return out
}
export function regressions(data,goal,jobs){
 if(!goal.teamId)return []
 const paths=new Set(jobs.flatMap(t=>[t.outputFile,...(t.snapshots??[]).map(s=>s.file)]).filter(Boolean))
 return data.tasks.filter(t=>t.goalId!==goal.id&&paths.has(t.outputVersion?.file)&&
   data.goals.some(g=>g.id===t.goalId&&g.teamId===goal.teamId&&g.revision===t.revision&&
    !g.withdrawal&&g.status!=='cancelled'&&g.history?.some(h=>h.event==='verified')))
   .map(t=>({goal:t.goalId,task:t.id,revision:t.revision,file:t.outputVersion.file}))
}