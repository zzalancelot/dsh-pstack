import { BoardGraph } from './board-graph'
import { React } from './host'
import type { Goal } from './tasks'

interface Props {
  goal: Goal
  busy: boolean
  act(action: string, fields: object): void
}

export function Board({goal, busy, act}: Props) {
  const [expanded, setExpanded] = React.useState(false)
  const [member, setMember] = React.useState('')
  const [prompt, setPrompt] = React.useState('')
  const [readOnly, setReadOnly] = React.useState(true)
  const [filter, setFilter] = React.useState('')
  const [evidence, setEvidence] = React.useState('')
  const members = goal.tasks.filter(t => t.job)
  const name = (id: string) => members.find(t => t.id === id)?.job ?? id
  const posts = (goal.board ?? []).filter(p => !filter || p.from === filter || p.to.includes(filter))
  const checks = members.flatMap(t => (t.checks ?? []).map(c => ({...c, task:t.id})))
  const editable = !busy && !goal.approvals.some(a => a.status === 'pending') &&
    ['developing','paused','dispatched','blocked'].includes(goal.status)
  const selected = checks.find(c => c.task + '/' + c.id === evidence)
  return <div style={{overflowWrap:'anywhere'}}>
    <details>
      <summary>成员与交接</summary>
      {members.filter(t => t.revision === goal.revision && !t.retriedBy).map(t => {
        const fields = {taskId:t.id}
        const waiting = t.boardWait?.from ?? t.blockers ?? []
        return <div key={t.id} style={{marginBlock:8}}>
          <b>{t.job}</b> · {t.paused ? '已暂停' : t.status} · {t.model ?? '模型待确认'}
          {waiting.length > 0 && <div>等待 {waiting.map(name).join('、')}</div>}
          <div>{t.error || t.progress || t.checkpoint?.evidence || t.title}</div>
          {editable && t.paused && <>
            <select aria-label={'切换模型 ' + t.job} value="" disabled={!goal.routes?.length}
              onChange={e => act('switch-model',{...fields,model:e.target.value})}>
              <option value="" disabled>{goal.routes?.length ? '切换模型' : '无可切换模型'}</option>
              {goal.routes?.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            <button type="button" onClick={() => act('replace-member',fields)}>新会话交接并重派依赖</button>
          </>}
        </div>
      })}
      {editable && <div>
        <input aria-label="成员名" placeholder="成员名" maxLength={40} value={member} onChange={e=>setMember(e.target.value)} />
        <textarea aria-label="分工" placeholder="分工与验收要求" maxLength={2000} value={prompt} onChange={e=>setPrompt(e.target.value)} />
        <label><input type="checkbox" checked={readOnly} onChange={e=>setReadOnly(e.target.checked)} />只读</label>
        <button type="button" disabled={!member.trim() || !prompt.trim()} onClick={()=>act('add-member',{member,prompt,readOnly})}>加入团队</button>
      </div>}
    </details>
    <details>
      <summary>消息与证据 · {posts.length} 条消息 · {checks.length} 次检查</summary>
      <select aria-label="按收发成员筛选" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">全部成员</option>
        {members.map(t=><option key={t.id} value={t.id}>{t.job} · {t.id}</option>)}
      </select>
      {posts.map(p=><p key={p.seq}>R{p.revision} #{p.seq} {name(p.from)} → {p.to.map(name).join('、')} · {p.kind} {p.message}
        {p.checkId && <button type="button" onClick={()=>setEvidence(p.from+'/'+p.checkId)}>{p.checkId}</button>}
      </p>)}
      {checks.map(c=><button type="button" key={c.task+'/'+c.id} onClick={()=>setEvidence(c.task+'/'+c.id)}>
        {name(c.task)} · {c.id} · {c.suite} · {c.passed ? '通过' : '失败'}
      </button>)}
      {selected && <pre style={{whiteSpace:'pre-wrap'}}>{selected.id} {selected.output}</pre>}
    </details>
    <details onToggle={e=>setExpanded(e.currentTarget.open)}>
      <summary>关系图与事件回放</summary>
      {expanded && <BoardGraph goal={goal} />}
    </details>
  </div>
}
