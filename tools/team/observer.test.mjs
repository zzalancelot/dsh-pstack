import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {admissions,delayWork,telemetry} from './telemetry.mjs'
import {throughput,flow} from './metrics.mjs'
import {archivedPaths} from './ledger.mjs'
import {analyze,productStats} from './report.mjs'
import {apply,metering,outsideProject} from './observer.mjs'
test('model metering reports a retry once and does not count completed steps twice',()=>{
  const meter=metering()
  const data={turn:1,step:1,usage:{inputTokens:9,outputTokens:2}}
  const report=type=>meter('a',{type,data})
  assert.equal(report('assistant/message'),11)
  assert.equal(report('step/end'),0)
  assert.equal(report('llm/retry-started'),0)
  assert.equal(report('assistant/message'),11)
  assert.equal(report('turn/end'),0)
})
test('trial dispatch delays work observations without changing their time or delaying replies',()=>{
  let now=0
  const rows=[],q=delayWork(r=>rows.push(r),()=>now,()=>-2000)
  const e={type:'work',start:1,stop:2}
  q.send(e)
  q.send({type:'decision'})
  now=249;q.flush()
  assert.deepEqual(rows,[{type:'decision'}])
  now=250;q.flush();q.flush()
  assert.deepEqual(rows,[{type:'decision'},e])
})
test('work cannot precede its measured stop and only seated requests count',()=>{
  let now=1000
  const out=[],q=delayWork(e=>out.push(e),()=>now,()=>1000)
  q.send({type:'work',stop:2})
  now=3249;q.flush();assert.equal(out.length,0)
  now++;q.flush();assert.equal(out.length,1)
  const seat=(id,action)=>({kind:'capacity',resource:'models',id,action})
  const request=session=>({kind:'assistant',session,parent:'root'})
  assert.deepEqual(admissions([{kind:'assistant',primary:true},{kind:'saved',session:'a'},seat('a','acquire'),
    request('a'),seat('a','release'),seat('b','acquire'),request('b'),seat('b','release'),request('c')]),
    {primary:1,worker:1,nested:1,unknown:1,duplicate:0,peak:1,unmatched:0})
})
test('product recovery excludes retries, stale revisions and revoked verification',()=>{
  const attempt={task:'r',goal:'g',revision:1,issued:'id',proof:'failed',regression:[false,true]}
  const fix={task:'f',goal:'g',revision:1,repairReview:'r'}
  const done={task:'z',goal:'g',revision:1,state:'verified',contract:'passed',integrated:10}
  const rows=[attempt,attempt,fix,done]
  assert.equal(productStats(rows).observedFailureRate,0.5)
  assert.equal(productStats(rows).priorChecks,2)
  assert.equal(productStats(rows).recoveryRate,1)
  rows.push({...done,state:'failed'})
  assert.equal(productStats(rows).invalidated,1)
  assert.equal(productStats(rows).recoveryRate,0)
  assert.equal(productStats([]).recoveryRate,null)
})
test('archive review resolves relative to the assigned worktree and requires explicit tool results',()=>{
  const call=(path,callId)=>({type:'tool/call',data:{callId,name:'write',arguments:JSON.stringify({path})}})
  const error={type:'tool/result',data:{message:{toolCallId:'b',isError:true}}}
  assert.deepEqual(archivedPaths('/project/.pstack/work',[call('file','a'),call('../file','b'),
    call('/project/file','c'),call(undefined,'d'),error]),{
    native:4,unresolved:1,outsideFailed:1,outsideSucceeded:0,outsideUnknown:1})
})
test('experiment reader cannot inspect a parent, private state or an escaping glob',()=>{
  for(const path of ['..','../private/inputs','../started','/etc','.pstack/log'])assert.equal(outsideProject('read',{path},process.cwd()),true)
  assert.equal(outsideProject('glob',{pattern:'../**'},process.cwd()),true)
  for(const pattern of ['.pstack/**','./.git/**','**/.pstack/*','{.git,src}/**','[.]pstack/**'])
    assert.equal(outsideProject('glob',{pattern},process.cwd()),true)
  assert.equal(outsideProject('glob',{pattern:'src/**/*.mjs'},process.cwd()),false)
  assert.equal(outsideProject('grep',{path:'.'},process.cwd()),false)
  assert.equal(outsideProject('read',{path:'package.json'},process.cwd()),false)
})
test('business gates deduplicate, retract and recover without counting unknown usage',()=>{
  const gates=[{at:10,checks:{a:true,b:false}},{at:20,checks:{a:true,b:true}},{at:30,checks:{a:false}}]
  const r=throughput(gates,30,null)
  assert.deepEqual(r.curve.map(x=>x.valid),[1,2,1])
  assert.equal(r.confirmed,0)
  assert.equal(r.invalidated,1)
  assert.equal(r.retainedPerHour,120)
  assert.equal(r.tokenCost,null)
  assert.equal(r.completedAt,null)
  const final=throughput([...gates,{at:40,checks:{a:true,b:true}}],40,100)
  assert.equal(final.completedAt,40)
  assert.equal(final.tokenCost,50)
  assert.equal(throughput([{at:0,checks:{a:false}}],1,100).tokenCost,null)
})
test('overlap counts wall time once and distinguishes explicit blockers from independent work',()=>{
  const x=flow([{task:'a',status:'parked',wait:'question',at:0},{task:'b',status:'parked',wait:'pause',at:2},
    {task:'c',status:'parked',blockers:['b'],at:3},{task:'d',status:'running',at:4},
    {task:'a',status:'completed',at:5}],0,8)
  assert.equal(x.humanWallMs,8)
  assert.equal(x.overlapMs,3)
  assert.deepEqual(x.explicitlyBlocked,['c'])
})
test('backlog time separates approval and queue and accounts for unfinished tasks',()=>{
  const data=flow([{task:1,status:'parked',approval:'yes',approvalKind:'upgrade',at:1},{task:1,status:'queued',at:5},
    {task:2,status:'queued',at:6},{task:1,status:'running',at:8}],0,10)
  assert.equal(data.peak,2)
  assert.equal(data.remaining,1)
  assert.deepEqual(data.blockedTaskMs,{upgrade:4,queue:7})
  assert.deepEqual(data.wallByReason,{upgrade:4,queue:5})
  assert.equal(data.wallMs,9)
  assert.equal(flow([{task:2,status:'parked',blockers:['x'],at:1}],0,5).blockedTaskMs.unknown,4)
})
test('unassigned input has no dispatch metrics and missing sessions cannot prove reuse',t=>{
  const dir=mkdtempSync(join(tmpdir(),'team-report-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  mkdirSync(join(dir,'private'))
  writeFileSync(join(dir,'started'),new Date(0).toISOString())
  const rows=(path,events)=>writeFileSync(join(dir,path),events.map(e=>JSON.stringify(e)+'\n').join(''))
  rows('trace.jsonl',[{type:'human',id:'info'},{type:'human',id:'job'}])
  rows('private/inputs',[{id:'info',received:1},{id:'job',received:2}])
  const saved={kind:'saved',member:'a',role:'worker',state:'verified',report:'PASS',checks:[['x',false]]}
  rows('private/events',[
    {kind:'receipt',rpcId:'job',at:6,goal:'g'},
    {...saved,task:'2',at:7,status:'queued'},
    {...saved,task:'1',at:9,start:7,status:'completed',goal:'g'},
    {...saved,task:'2',at:12,start:12,status:'running'}
  ])
  const result=analyze(dir)
  assert.equal(result.rows[0].started,undefined)
  assert.equal(result.p90Ms,4)
  assert.equal(result.missing,1)
  assert.equal(result.switches[0].reused,false)
  assert.equal(result.verifiedWithChecks,0)
})
test('audit observations exclude notification replies and merge simultaneous work',()=>{
  const out=[], accept=telemetry(new Map([['q',{at:0}]]),1000,e=>out.push(e))
  accept({kind:'input',primary:true})
  accept({kind:'receipt',goal:'g',tasks:['t'],session:'parent'})
  for(const end of [2000,2200,2200])accept({kind:'work',task:'t',session:'child',goal:'g',start:1100,end})
  accept({kind:'input',primary:true,rpcId:'notify'})
  accept({kind:'assistant',primary:true,tokens:12,text:'late'})
  assert.deepEqual(out.map(e=>e.type),['decision','work','work','usage'])
  assert.equal(out[1].stop,out[2].start)
})
test('inflight primary accepts further pushes without turn/end',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'intake-')), old=process.env.DSH_HOME
  process.env.DSH_HOME=dir
  let emit,dispose
  t.after(()=>{dispose(); if(old)process.env.DSH_HOME=old;else delete process.env.DSH_HOME;rmSync(dir,{recursive:true})})
  writeFileSync(join(dir,'experiment'),'F')
  writeFileSync(join(dir,'inputs'),[1,2,3].map(id=>JSON.stringify({id,text:String(id)})).join('\n')+'\n')
  const calls=[],agents={}
  apply({get:key=>key==='subagents'?agents:{prompt:async args=>{calls.push(args);return {accepted:true}}},
    on:(_,cb)=>emit=cb,effect:fn=>dispose=fn()})
  emit({id:'root'},{type:'user/message',data:{source:{kind:'user'}}})
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls.map(c=>[c.mode,c.requestId]),[['queue',2],['queue',3]])
})
