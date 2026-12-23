import { isRecord } from './contracts.mjs'
import type { BoardPost } from './board.mjs'

interface Member {
  id: string
  job?: string
  timeline?: unknown[]
  activity?: unknown[]
  tokens?: number
}
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === 'string')
function transition(v: unknown) {
  if (!isRecord(v) || typeof v.at !== 'number' || !Number.isFinite(v.at) || typeof v.status !== 'string' ||
      !ids(v.held) || !ids(v.blockers)) return
  return {at:v.at, status:v.status, paused:v.paused === true, seq:v.seq, held:v.held,
    blockers:v.blockers, dependencies:ids(v.dependencies) ? v.dependencies : undefined,
    lease:typeof v.lease === 'string' ? v.lease : undefined}
}
type State = NonNullable<ReturnType<typeof transition>>
type Event = {at:number, id:string, state:State} | {at:number, post:BoardPost}

export function boardHistory(tasks: Member[], posts: BoardPost[] = []) {
  const members = tasks.filter(t=>t.job)
  const events: Event[] = posts.map(post=>({at:post.at,post}))
  let incomplete = posts.some((p,i)=>p.seq !== i+1)
  const intervals = new Map<string, [number,number][]>()
  for (const t of members) {
    const timeline = Array.isArray(t.timeline) ? t.timeline : []
    if (!timeline.length) incomplete = true
    let last = 0
    timeline.forEach((row,i) => {
      const state = transition(row)
      if (!state || state.at < last || state.seq !== i+1 || !state.dependencies) incomplete = true
      if (!state) return
      last = state.at
      events.push({at:last,id:t.id,state})
    })
    const spans: [number,number][] = []
    for (const row of Array.isArray(t.activity) ? t.activity : []) {
      if (!isRecord(row) || typeof row.start !== 'number' || typeof row.end !== 'number' ||
          !Number.isFinite(row.start) || !Number.isFinite(row.end) || row.end < row.start) incomplete = true
      else spans.push([row.start,row.end])
    }
    intervals.set(t.id,spans.sort((a,b)=>a[0]-b[0]))
  }
  events.sort((a,b)=>a.at-b.at)
  function frame(index:number) {
    const at = events[index]?.at ?? 0
    const states = new Map<string,State>()
    const waits = new Map<string,number>()
    const messages: BoardPost[] = []
    function accrue(id:string,end:number) {
      const prev = states.get(id)
      if (prev && !prev.paused && (prev.blockers.length || ['waiting','parked','queued'].includes(prev.status)))
        waits.set(id,(waits.get(id) ?? 0) + end-prev.at)
    }
    for (const event of events.slice(0,index+1)) {
      if ('post' in event) messages.push(event.post)
      else {
        accrue(event.id,event.at)
        states.set(event.id,event.state)
      }
    }
    const nodes = members.flatMap(t=>{
      const state = states.get(t.id)
      if (!state) return []
      accrue(t.id,at)
      let end = 0, toolMs = 0
      const spans = intervals.get(t.id) ?? []
      for (const [start,stop] of spans) {
        toolMs += Math.max(0,Math.min(at,stop)-Math.max(start,end))
        end = Math.max(end,stop)
      }
      return [{...state,id:t.id,job:t.job,waitMs:waits.get(t.id) ?? 0,toolMs:spans.length ? toolMs : undefined}]
    })
    return {at,nodes,messages}
  }
  return {events,incomplete,frame}
}
