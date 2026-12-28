// Evaluate only named business assertions from the unmodified evaluator.
// A later failure retracts an earlier pass. Absent checks are not re-tested.
export function throughput(marks, seconds, tokens) {
  const active = new Map(), seen = new Set(), curve=[]
  let invalidated=0
  for(const {at,checks} of marks) {
    if (!Number.isFinite(at) || at < (curve.at(-1)?.at ?? 0) || at>seconds) throw Error('Invalid measurement time')
    const before=active.size
    let added=0, lost=0
    for (const [key,value] of Object.entries(checks)) {
      if(typeof value!=='boolean') throw Error('Expected a boolean check')
      seen.add(key)
      if(value && !active.has(key)){active.set(key,at); added++}
      if(!value && active.delete(key)){invalidated++;lost++}
    }
    const confirmed=Object.values(checks).filter(Boolean).length
    curve.push({at,confirmed,tested:Object.keys(checks).length,confirmedPerHour:at?confirmed*3600/at:null,added,lost,net:active.size-before,valid:active.size,assessed:seen.size,
      ratePerHour:at ? active.size*3600/at : null})
  }
  const final=curve.at(-1)
  return {curve,confirmed:final?.confirmed??0,confirmedPerHour:seconds>0&&final?final.confirmed*3600/seconds:null,
    confirmedAccuracy:final?.tested?final.confirmed/final.tested:null,distinct:seen.size,retained:active.size,invalidated,
    accuracy:seen.size?active.size/seen.size:null,
    retainedPerHour:seconds>0?active.size*3600/seconds:null,
    completedAt:seen.size && active.size===seen.size?Math.max(...active.values()):null,
    tokenCost:final?.confirmed && Number.isSafeInteger(tokens) && tokens>0?tokens/final.confirmed:null}
}

export function flow(saved,origin,end) {
  const status=new Map(), durations={},curve=[]
  const pending=new Set(['queued','parked','waiting'])
  const intervals=[]
  let peak=0
  function advance(task,at) {
    const old=status.get(task)
    if(!old || (!old.wait&&!pending.has(old.status)))return
    const reason=old.wait??(old.paused?'pause':old.approval?old.approvalKind??'unknown':
      old.status==='queued'?'queue':'unknown')
    const start=Math.max(old.at,origin),stop=Math.min(end,at)
    if(stop<=start)return
    intervals.push({task,reason,start,stop})
    durations[reason]=(durations[reason]??0)+stop-start
  }
  for(const row of saved) {
    advance(row.task,row.at)
    status.set(row.task,row)
    const n=[...status.values()].filter(x=>pending.has(x.status)).length
    if(n!==(curve.at(-1)?.depth??0)) curve.push({at:(row.at-origin)/1000,depth:n})
    peak=Math.max(peak,n)
  }
  for(const task of status.keys())advance(task,end)
  function union(rows) {
    let frontier=origin,total=0
    for(const r of rows.sort((a,b)=>a.start-b.start)){
      total+=Math.max(0,r.stop-Math.max(frontier,r.start))
      frontier=Math.max(frontier,r.stop)
    }
    return total
  }
  const wallByReason=Object.fromEntries(Object.keys(durations).map(k=>[k,union(intervals.filter(i=>i.reason===k))]))
  const human=intervals.filter(i=>i.reason==='pause'||i.reason==='question')
  const humanWallMs=union(human)
  const overlapMs=(wallByReason.pause??0)+(wallByReason.question??0)-humanWallMs
  const explicitlyBlocked=new Set(saved.filter(row=>row.blockers?.some(id=>human.some(i=>
    i.task===id&&i.start<=row.at&&row.at<i.stop&&row.task!==id))).map(row=>row.task))
  return {humanWallMs,overlapMs,explicitlyBlocked:[...explicitlyBlocked],intervals,wallByReason,wallMs:union(intervals),peak,remaining:curve.at(-1)?.depth??0,curve,blockedTaskMs:durations}
}
