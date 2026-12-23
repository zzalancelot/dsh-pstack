import { React } from './host'
import { boardHistory } from '../shared/board-graph.mjs'
import type { Goal } from './tasks'

export function BoardGraph({goal}: {goal:Goal}) {
  const history = React.useMemo(()=>boardHistory(goal.tasks,goal.board),[goal])
  const [cursor,seek] = React.useState<number | null>(null)
  const [playing,play] = React.useState(false)
  const last = history.events.length-1
  const index = Math.min(cursor ?? last,last)
  React.useEffect(()=>{
    if (!playing) return
    if (index >= last) { play(false); return }
    const timer = setTimeout(()=>seek(index+1),750)
    return ()=>clearTimeout(timer)
  },[index,last,playing])
  if (last < 0) return <p>暂无可回放的事件</p>
  const {at,nodes,messages} = history.frame(index)
  const name = (id:string) => (goal.tasks.find(t=>t.id===id)?.job ?? '') + ' ' + id
  const label = (kind:string,ids:string[]) => ids.length ? <div>{kind} → {ids.map(name).join('、')}</div> : null
  const edges = nodes.flatMap(t=>[
    ...(t.dependencies ?? []).map(id=>[name(t.id),'依赖',name(id)]),
    ...t.blockers.map(id=>[name(t.id),'等待',name(id)]),
    ...t.held.map(path=>[name(t.id),'写权',path]),
    ...(t.lease ? [[name(t.id),'资源',t.lease]] : []),
    ...messages.filter(p=>p.from===t.id).flatMap(p=>p.to.map(id=>[name(t.id),'消息',name(id)]))
  ])
  const links = [...new Map(edges.map(edge=>[JSON.stringify(edge),edge])).values()]
  const compact = (s='') => s.length > 16 ? s.slice(0,7)+'…'+s.slice(-8) : s
  return <div>
    {history.incomplete && <p>历史不完整，缺失的关系和时长无法还原。</p>}
    <button type="button" onClick={()=>{ if (index===last) seek(0); play(!playing) }}>{playing?'暂停回放':'播放'}</button>
    <input type="range" min={0} max={last} aria-label="事件位置" value={index}
      onChange={e=>{play(false); seek(Number(e.target.value))}} />
    <button type="button" onClick={()=>{play(false); seek(null)}}>最新</button>
    <div>{index+1}/{last+1} · {new Date(at).toLocaleString()}</div>
    {links.length > 0 && <div style={{maxHeight:240,overflow:'auto'}}>
      <svg role="img" aria-label="成员、消息与资源关系" width="100%" style={{minWidth:340}}
        viewBox={'0 0 400 '+links.length*36}>
        {links.map(([from,kind,to],i)=><g key={i} transform={'translate(0 '+(i*36+18)+')'}
          fontSize={11} fill="currentColor" textAnchor="middle">
          <title>{from} → {kind} → {to}</title>
          {[0,252].map(x=><rect key={x} x={x} y={-14} width={148} height={28} rx={6} opacity={0.09}/>)}
          <text x={74} y={4}>{compact(from)}</text>
          <text x={326} y={4}>{compact(to)}</text>
          <text x={200} y={-3}>{kind}</text>
          <path d="M148 4 H250 M244 -1 L250 4 L244 9" fill="none" strokeWidth={1.6}
            stroke={kind==='等待'?'#d38b28':kind==='消息'?'#538ce8':'currentColor'} />
        </g>)}
      </svg>
    </div>}
    {nodes.map(t=><div key={t.id} style={{borderLeft:'3px solid currentColor',paddingLeft:8,marginBlock:10}}>
      <b>{name(t.id)}</b> · {t.paused?'暂停':t.status}
      {label('依赖',t.dependencies ?? [])}{label('等待',t.blockers)}
      {t.held.length > 0 && <div>写权 → {t.held.join('、')}</div>}
      {t.lease && <div>资源 → {t.lease}</div>}
      {messages.filter(p=>p.from===t.id).map(p=><div key={p.seq}>消息 #{p.seq} → {p.to.map(name).join('、')} · {p.message}</div>)}
      <small>等待 {t.waitMs} ms · 工具 {t.toolMs == null ? '未知' : t.toolMs+' ms'}</small>
    </div>)}
    <div>当前累计 Token（不随回放变化）</div>
    {goal.tasks.filter(t=>t.job).map(t=><div key={t.id}>{name(t.id)} · {t.tokens ?? '未知'}</div>)}
  </div>
}
