const reads=new WeakMap()
const key=(t,actor,file)=>JSON.stringify([t.sessionId,t.revision,t.generation,actor,file])
export function remember(t,actor,file,digest,seq){
 if(!reads.has(t))reads.set(t,new Map())
 reads.get(t).set(key(t,actor,file),{digest,seq})
}
export function witnessed(t,actor,file,digest,seq){
 const seen=reads.get(t)?.get(key(t,actor,file))
 return seen?.digest===digest&&seen.seq===seq
}
function chain(data,file){
 return data.tasks.flatMap(t=>t.snapshots??[]).filter(s=>s.file===file).sort((a,b)=>a.seq-b.seq)
}
export function head(data,file){return chain(data,file).at(-1)}
// The first grant remains immutable. Only bridge a gap via sealed successors.
export function contiguous(data,t,file,last,expected,actual,handoff){
 if(!handoff||!t.autoFiles||!last||handoff.before!==actual||!last.stamp||last.failure)return false
 let p=last
 for(const s of chain(data,file).filter(x=>x.seq>last.seq)){
   if(s.before!==expected||s.index!==p.index||s.beforeStamp!==p.stamp||!s.stamp||s.failure||
      !s.agent||s.dispatch&&s.receipt?.phase!=='returned'||s.seq<=p.seq)return false
   expected=s.after
   p=s
 }
 return p!==last&&p.seq===handoff.seq&&expected===actual
}
