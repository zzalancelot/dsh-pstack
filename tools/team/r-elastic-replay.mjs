// Same arrivals, independent review capacity and horizon in both exports.
// Host admission is real. Work time, artifact values and reviews are simulated.
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {edition} from './r-edition.mjs'

export function deliveryRate(rows,ticks){
  assert.ok(Number.isSafeInteger(ticks)&&ticks>0)
  const current=new Map()
  for(const row of rows){
    assert.ok(row.id&&Number.isSafeInteger(row.revision))
    const old=current.get(row.id)
    if(!old||old.revision<=row.revision)current.set(row.id,row)
  }
  const retained=[...current.values()].filter(r=>r.status==='verified'&&r.passes===true).length
  return {retained,perTick:retained/ticks}
}

async function exercise(runtime,kind){
  const load=name=>import(pathToFileURL(join(runtime,'lib',name+'.mjs')))
  const {createTaskScheduler}=await load('workspace-scheduler')
  const {normalizeConfig}=await load('settings')
  const {grant}=await load('workspace-goals')
  const {syncMembers}=await load('persistent-team')
  const elastic=normalizeConfig({persistentTeam:'standard'}).teamElastic
  const stop=new AbortController()
  const limits={workers:4,models:4,writers:3,checks:2}
  const team={enabled:true,members:[{id:'preferred',generation:0}]}
  if(elastic)team.elastic={min:0,max:limits.workers,idleMs:60000}
  const tasks=Array.from({length:8},(_,i)=>({
    id:'task-'+i,goalId:'unit-'+i,revision:1,role:'worker',memberId:'preferred',
    status:'queued',mode:'standard',requiredMode:'standard',createdAt:1,queueSeq:i,
    granted:false,writeScopes:[kind==='shared'?'common':'file-'+i],
    ...(elastic&&kind!=='bound'?{pool:{preferred:'preferred'}}:{})
  }))
  const goals=tasks.map(t=>({id:t.goalId,revision:1,status:'developing'}))
  const tree={data:{enabled:true,team,tasks,goals},cwd:runtime,session:{id:'root'},
    budget:{limits,saturated:()=>false}}
  const running=new Set(),review=[],horizon=20
  let tick=0,peak=0,queueTicks=0,peakChecks=0,peakWriters=0,started=0,reviewTicks=0,blockedTicks=0
  const scheduler=createTaskScheduler({
    trees:new Map([['root',tree]]),signal:stop.signal,concurrency:limits.workers,
    // Only virtual ticks drive admission. Ignore background timer callbacks.
    locked:async()=>{},warn:assert.fail,visible:()=>true,save:async t=>syncMembers(t.data),
    lifecycle:{abortRequested:()=>false,launch(_,t){
      t.status='running'
      t.sessionId='session-'+t.memberId
      if(!t.plan)started++
      t.plan='write'
      running.add(t)
    }}
  })
  try{
    for(;tick<=horizon;tick++){
      for(const t of running)if(t.end===tick){
        t.status='completed'
        t.granted=false
        t.report={verdict:'PASS'}
        const i=t.queueSeq
        // Inject a defective submission and retract a separate delivery.
        review.push({i,actual:i===2?-1:i*i})
        running.delete(t)
      }
      const batch=review.splice(0,limits.checks)
      peakChecks=Math.max(peakChecks,batch.length)
      reviewTicks+=review.length
      for(const {i,actual} of batch){
        const g=goals[i]
        g.passes=actual===i**2
        g.status=g.passes?'verified':'failed'
        if(i===1)g.status='cancelled'
      }
      if(tick===horizon)break
      syncMembers(tree.data)
      for(const t of tasks.filter(t=>t.status==='parked')){
        if(await grant(tree,t))t.status='queued'
      }
      await scheduler.schedule(tree)
      assert.ok(running.size<=limits.models)
      for(const t of running)if(!t.end){
        if(t.granted||await grant(tree,t))t.end=tick+4
        else{
          t.status='parked'
          t.phase='resources'
          running.delete(t)
        }
      }
      blockedTicks+=tasks.filter(t=>t.status==='parked').length
      assert.equal(new Set([...running].map(t=>t.memberId)).size,running.size)
      assert.equal(new Set([...running].map(t=>t.writeScopes[0])).size,running.size)
      assert.ok(running.size<=limits.models&&running.size<=limits.writers)
      peak=Math.max(peak,running.size)
      peakWriters=Math.max(peakWriters,running.size)
      queueTicks+=tasks.filter(t=>t.status==='queued').length
    }
    return {horizon,started,peak,peakChecks,peakWriters,queueTicks,blockedTicks,reviewTicks,...deliveryRate(goals,horizon)}
  }finally{stop.abort()}
}

export async function comparePool(stage){
  const root=mkdtempSync(join(tmpdir(),'r11-'))
  try{
    const result={independent:{},bound:{},shared:{}}
    for(const variant of ['fixed','elastic']){
      const dir=join(root,variant)
      edition('.',dir,[...stage?[stage]:['integration','reconcile','waits'],...variant==='elastic'?['elastic']:[]])
      for(const [kind,record] of Object.entries(result))record[variant]=await exercise(dir,kind)
    }
    return result
  }finally{rmSync(root,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await comparePool(),null,2))
