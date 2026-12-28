// Disposable DSH profile only. No access to the evaluator or its schedule.
import { channel } from 'node:diagnostics_channel'
import { appendFileSync, readFileSync, existsSync } from 'node:fs'
import { safePath } from '../../lib/workspace-scopes.mjs'
import { createUsageAccumulator,applyUsageEvent,totalsOfBuckets } from '../../lib/usage-fold.mjs'
import { join, relative, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
export const name = 'pstack-intake-observer'
export const inject = ['sessionController','subagents']
export function outsideProject(name,args,cwd) {
  if(!['read','glob','grep','write','edit'].includes(name))return false
  const paths=[args?.path,args?.file_path,args?.cwd].filter(p=>p!==undefined)
  if(name==='glob'){
    const pattern=args?.pattern
    if(typeof pattern!=='string'||!pattern||pattern.startsWith('/')||pattern.startsWith('~')||
      /[\\{}[\]()!]/.test(pattern)||pattern.split('/').some(s=>s.startsWith('.')&&s!=='.'))return true
  }
  return paths.some(p=>{
    if(typeof p!=='string'||p.startsWith('~')||p.includes('\0'))return true
    const rel=relative(cwd,resolve(cwd,p))
    return rel!=='' && (!safePath(cwd,p)||/^\.(?:pstack|git)(?:\/|$)/i.test(rel))
  })
}
export function metering(){
  const sessions=new Map()
  return (id,event)=>{
    if(!sessions.has(id))sessions.set(id,{state:createUsageAccumulator(),reported:0})
    const meter=sessions.get(id)
    applyUsageEvent(meter.state,event)
    if(!['assistant/message','llm/retry-started','turn/end','step/end'].includes(event.type))return
    const total=[...meter.state.byRoute.values()].reduce((n,b)=>n+totalsOfBuckets(b).totalTokens,0)
    const delta=total-meter.reported
    if(delta<0)return
    meter.reported=total
    return delta
  }
}
export function apply(ctx) {
  const dir = process.env.DSH_HOME
  if (!dir || !existsSync(join(dir,'experiment'))) throw Error('Missing isolated experiment')
  const log = (kind, fields) => appendFileSync(join(dir,'events'), JSON.stringify({kind,at:Date.now(),...fields})+'\n')
  const controller = ctx.get('sessionController'), agents = ctx.get('subagents')
  const original = agents.waitForTreeWork
  const measure=metering()
  const seen = new Map(), work = new Set()
  // Test authorization is scoped to the native task upgrade card only.
  const questions=ctx.get('userQuestions'), ask=questions?.ask
  if (ask && process.env.TEAM_APPROVE_STANDARD==='1') questions.ask=function(input) {
    const [q]=input.questions
    if(input.questions.length===1 && q.id.startsWith('pstack-approval-') &&
        q.intent?.approve==='允许开启 /pstack' && input.agent.session.id===root) {
      log('upgrade',{id:q.id})
      return Promise.resolve({answers:[{id:q.id,selected:[q.intent.approve]}]})
    }
    return ask.call(this,input)
  }
  const timers=[]
  if(process.env.TEAM_RESIZE==='burst') {
    for(const [seconds,n] of [[12,1],[40,2]]) timers.push(setTimeout(()=>{
      channel('pstack.capacity.resize').publish({models:n,workers:n})
    },seconds*1000))
  }
  let root, cursor = 1, stopped = false
  function record({at,data}) {
    if (data.coordinatorSessionId !== root) return
    for (const t of data.tasks) {
      const goal = data.goals?.find(g => g.id === t.goalId)
      for(const step of t.activity ?? []) {
        const key=t.id+'/'+step.callId
        if(work.has(key)) continue
        work.add(key)
        log('work',{...step,task:t.id,goal:t.goalId,session:t.sessionId,job:t.parallelId,member:t.memberId})
      }
      const row = {task:t.id,session:t.sessionId,goal:t.goalId,revision:t.revision,job:t.parallelId,
        wait:t.waits?.at(-1)?.end===undefined?t.waits?.at(-1)?.reason:undefined,
        approvalKind:goal?.approvals.find(a=>a.id===t.approvalId)?.kind,
        phase:t.phase,approval:t.approvalId,paused:t.paused,blockers:t.blockers,granted:t.granted,claimed:t.pool?.claimedAt,
        contract:goal?.business?.status,qa:t.contractTask?.kind,red:!!t.redTest,repairReview:t.businessReview,
        proof:t.businessProof?.status,issued:t.businessProof?.attempt,
        regression:t.businessProof?.checks.filter(c=>!c.key.startsWith(t.goalId+'/')).map(c=>c.passed),
        generated:goal?.business?.items.filter(i=>i.generated).length,
        locked:goal?.business?.items.filter(i=>i.generated&&i.hash).length,
        integrated:t.integrated?.at,repair:t.repairOf,resumed:t.resumePoint?.consumed,speculation:t.proposal?.status,
        failure:t.status==='failed'?(/conflict/i.test(t.error)?'conflict':/closeout/i.test(t.error)?'closeout':'other'):undefined,
        space:t.space?.id,member:t.memberId,generation:t.generation,priority:t.priority,mode:t.mode,status:t.status,role:t.role,start:t.startedAt,output:t.outputVersion,
        report:t.report?.verdict,checks:t.checks?.map(c=>[c.id,c.passed]),state:goal?.status,
        approvals:goal?.approvals.filter(a=>a.taskIds.includes(t.id)).map(a=>[a.kind,a.at,a.resolvedAt,a.status])}
      const value = JSON.stringify(row)
      if (seen.get(t.id) === value) continue
      seen.set(t.id,value)
      log('saved',{at,...row})
    }
  }
  const listeners = {capacity:e=>log('capacity',e), persist:record, dispatch:e=>log('dispatch',e), receipt:e=>log('receipt',e)}
  for (const [key,fn] of Object.entries(listeners)) channel('pstack.'+key).subscribe(fn)
  async function pump() {
    while (!stopped) {
      const rows = readFileSync(join(dir,'inputs'),'utf8').split('\n')
      while (cursor < rows.length-1) {
        const {id,text} = JSON.parse(rows[cursor++])
        log('submit',{id})
        const result = await controller.prompt({sessionId:root,requestId:id,mode:'queue',
          content:[{type:'text',text}]},AbortSignal.timeout(30000))
        log('accepted',{id,accepted:result.accepted})
        if (!result.accepted) throw Error('Queue rejected')
      }
      await sleep(50)
    }
  }
  ctx.on('tools/pre-execute',async (exec,next)=>{
    if(outsideProject(exec.name,exec.arguments,exec.agent?.session?.header?.cwd??process.cwd())){
      log('scopeDenied',{name:exec.name,session:exec.agent?.session?.id,callId:exec.callId})
      return {kind:'deny',reason:'Experiment tools are confined to the assigned project.'}
    }
    return next()
  },{prepend:true})
  ctx.on('session/event',(session,{type,data,seq})=>{
    if (!root && type==='user/message' && data.source?.kind==='user' && !session.header?.parentSession) {
      root=session.id
      pump().catch(()=>log('failed',{}))
    }
    const meta={session:session.id,parent:session.header?.parentSession,primary:session.id===root,seq}
    if (type==='user/message' && data.source?.kind==='user') log('input',{...meta,rpcId:data.source?.rpcId})
    if (type==='turn/end') log('end',{...meta,reason:data.reason?.kind})
    if (type==='tool/call') {
      let outside
      try {
        const args=JSON.parse(data.arguments)
        const paths=[args.file_path,args.path,args.cwd].filter(v=>typeof v==='string')
        if(paths.length)outside=paths.some(p=>{
          const cwd=session.header?.cwd??process.cwd()
          const rel=relative(cwd,resolve(cwd,p))
          return rel==='..'||rel.startsWith('..'+sep)||/^\.(?:pstack|git)(?:\/|$)/i.test(rel)
        })
      } catch { /* Unparsed arguments have unknown scope. */ }
      log('tool',{...meta,name:data.name,outside})
    }
    if (type==='request/context') log('request',{...meta,model:data.model})
    const tokens=measure(session.id,{type,data,seq})
    if(tokens&&type!=='assistant/message')log('attemptUsage',{...meta,tokens})
    if (type==='assistant/message') {
      const parts=data.message?.content??[]
      log('assistant',{...meta,tokens,tools:parts.filter(p=>p.type==='tool-call').map(p=>p.name),
        text:meta.primary?parts.filter(p=>p.type==='text').map(p=>p.text).join(''):undefined})
    }
  })
  agents.waitForTreeWork=async function(agent,...args) {
    const joined=await original.call(this,agent,...args)
    if (agent.session.id===root && !joined) while (!stopped && !existsSync(join(dir,'done'))) await sleep(100)
    return joined
  }
  ctx.effect(()=>()=>{timers.forEach(clearTimeout);stopped=true;agents.waitForTreeWork=original
    if(ask) questions.ask=ask
    for(const [key,fn] of Object.entries(listeners)) channel('pstack.'+key).unsubscribe(fn)
  })
}
