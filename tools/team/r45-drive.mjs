// Appended only to a sibling test file in an isolated export. Scripted
// engineer actions are intentionally separate from the product runtime.
async function exercise(t){
 const fs=await import('node:fs/promises')
 const {drive}=await import(adapter)
 const {timeline,stops}=await import(protocol)
 const {manifest,fingerprint}=JSON.parse(await readFile(join(dir,'manifest.json')))
 const arm=manifest.arm,single=arm==='single'
 const f=await fullFixture(t,{team:single?'off':'standard',concurrency:4})
 const get=name=>readFile(join(f.cwd,name),'utf8')
 const db=async()=>JSON.parse(await get('.pstack/workspace-tasks/root.json'))
 const read=async file=>get(file).catch(e=>{if(e.code!=='ENOENT')throw e;return null})
 assert.equal(f.cwd,join(dir,'project'))
 const {validateUpgrade}=await import(safety)
 const used=new Set()
 let witness,tick=0,owner,count,badge,overlap,assist,paused=false
 const events=[],snapshots=[]
 const approve=async(goalId,id)=>{
   const a=(await f.view()).goals.find(g=>g.id===goalId).approvals.find(x=>x.status==='pending')
   if(a){
     const task=(await db()).tasks.find(t=>t.id===id)
     validateUpgrade(a,id,task.revision,used)
     assert.equal(task.approvalId,a.id)
     await f.control(goalId,{action:'decide',answer:'approve',approvalId:a.id},'user')
     events.push({kind:'fixture-upgrade',id,goalId,revision:task.revision,approval:a.id,at:tick})
   }
   const active=await f.started(f.tasks.get(f.root,id))
   assert.equal(active.status,'running',JSON.stringify([id,active.status]))
   assert.equal(active.mode,'standard')
   return {...active,goalId}
 }
 const start=async(e,path)=>{
   if(single){
     if(owner)return owner
     const job=await f.started(f.tasks.create(f.root,{title:e.id,prompt:e.input,writeScopes:['index.mjs','counter.mjs','badge.mjs','library.test.mjs']}))
     assert.equal(job.status,'running')
     return job
   }
   const r=await teamBatch(f,e.input,[{id:e.id,prompt:e.input,priority:e.id==='urgent'?10:0}])
   const job=await approve(r.goalId,r.tasks[0].id)
   if(arm==='old')await f.plan(job,path)
   return job
 }
 const put=async(task,path,body,pause)=>{
   const apply=async()=>{
     if(pause)await pause()
     await writeFile(join(f.cwd,path),body)
     events.push({kind:'write',task:task.id,path,at:tick})
     return {isError:false}
   }
   if(single){
     const denied=f.tasks.writeDenial(f.agents.get(task.sessionId).session,f.cwd,{path})
     assert.equal(denied,undefined)
   }
   return f.tasks.withWriteLease(f.agents.get(task.sessionId).session,f.cwd,{path},apply)
 }
 const label='export const version=1\nexport const label=s=>s.trim()'
 const revised=label+'.toUpperCase()'
 const slug="\nexport const slug=s=>s.trim().toLowerCase().replace(/\\s+/g,'-')"
 const counter='export const count=a=>a.length'
 const sum='\nexport const sum=a=>a.reduce((x,y)=>x+y,0)'
 const clock={now:()=>tick,until:async n=>{assert.ok(n>=tick);tick=n}}
 const result=await drive({runId,arm,fingerprint,series,cap:110,clock,timeline,stops,estimate:()=>10,deliver:async e=>{
   const index='index.mjs',cnt='counter.mjs',urgent='badge.mjs'
   const before=events.length
   switch(e.id){
    case 'original':
      owner=await start(e,index);await put(owner,index,label);assert.equal(await get(index),label);break
    case 'append':
      count=await start(e,cnt);await put(count,cnt,counter);assert.equal(await get(cnt),counter);break
    case 'revise':
      if(!single){
        await f.control(owner.goalId,{action:'revise',taskIds:[owner.id],prompt:e.input},'user')
        await f.sync()
        const next=(await db()).tasks.find(x=>x.goalId===owner.goalId&&x.revision===2)
        owner=await approve(owner.goalId,next.id)
        if(arm==='old')await f.plan(owner,index)
      }
      await put(owner,index,revised);assert.equal(await get(index),revised);break
    case 'contend':
      if(arm==='todo'){
        const {taskId}=await f.work(owner,{action:'assist',key:'slug',revision:2,message:e.input})
        const helper=await approve(owner.goalId,taskId)
        const ready=deferred(),release=deferred(),queued=deferred()
        const bus=(await import('node:diagnostics_channel')).channel('pstack.persist')
        const listener=({data})=>{
          const w=data.tasks.find(x=>x.id===taskId)?.fileWaits?.[0]
          const p=data.tasks.find(x=>x.id===owner.id)
          if(w&&p?.pendingWrite&&!witness){
            const {agent,lease,file}=p.fileLease
            witness={wait:structuredClone(w),hold:{agent,task:p.id,lease,file,before:p.pendingWrite.before}}
            queued.resolve(structuredClone(w))
          }
        }
        bus.subscribe(listener)
        const started=performance.now()
        const instant=()=>tick+(performance.now()-started)/1000
        try{
          if(serialHelp){witness={}}else{
          const active=put(owner,index,revised+'\n',async()=>{overlap={writer:owner.id,waiter:taskId,file:index,held:instant()};ready.resolve();await release.promise;overlap.released=instant()})
          await Promise.race([ready.promise,active])
          const pending=put(helper,index,'must never write')
          const wait=await Promise.race([queued.promise,pending])
          overlap.queued=instant()
          assert.equal(wait.file,index)
          events.push({kind:'contention',writer:owner.id,helper:taskId,wait,at:tick})
          release.resolve()
          await active
          assert.equal((await pending).value.state,'reread')
          overlap.resumed=instant()
          }
          await put(helper,index,(await get(index))+slug)
          await f.work(owner,{action:'join',revision:2,to:[taskId],condition:'all-completed'})
          f.stop(owner);await f.sync()
          await f.check(helper)
          await f.work(helper,{action:'report',verdict:'PASS',evidence:'scripted slug example'})
          finishChild(f,helper);f.stop(helper);await f.sync()
          owner=await f.started(f.tasks.get(f.root,owner.id))
          const joined=(await db()).tasks.find(x=>x.id===owner.id).joinResult
          assert.equal(joined.result,'ready')
          const raw=await db()
          const child=raw.tasks.find(x=>x.id===taskId)
          witness.helper={task:taskId,owner:owner.id,session:helper.sessionId,status:child.status,revision:joined.revision}
          if(!serialHelp){
          const previous=raw.tasks.find(x=>x.id===owner.id).snapshots.at(-1)
          const next=raw.tasks.find(x=>x.id===taskId).snapshots.at(-1)
          assert.ok(next.seq>previous.seq)
          assert.equal(previous.agent,witness.hold.agent)
          assert.equal(next.agent,witness.wait.agent)
          witness.end={seq:previous.seq,file:previous.file,before:previous.before,after:previous.after,read:next.before,
            lease:witness.hold.lease,writer:owner.id,waiter:taskId}
          witness.overlap=structuredClone(overlap)
          }
          assist={owner:owner.id,child:taskId,joined:true}
          tick=instant()
          witness.join={kind:'join',owner:owner.id,helper:taskId,result:joined,at:tick}
          events.push(structuredClone(witness.join))
        }finally{bus.unsubscribe(listener);release.resolve()}
      }else await put(owner,index,revised+slug)
      assert.ok((await get(index)).endsWith(slug));break
    case 'urgent':
      badge=await start(e,urgent);await put(badge,urgent,'export const badge=()=>"ready"')
      assert.ok(await get(urgent));break
    case 'query':{
      const snapshot=single?events.length:(await db()).tasks.length
      if(!single){await f.view();assert.equal((await db()).tasks.length,snapshot)}
      assert.equal(events.length,before)
      events.push({kind:'query',snapshot,at:tick});break
    }
    case 'withdraw':
      if(single)await fs.unlink(join(f.cwd,urgent))
      else{
        await f.control(badge.goalId,{action:'withdraw',revision:1},'user')
        await f.sync()
      }
      assert.equal(await read(urgent),null);break
    case 'pause':
      if(!single)await f.control(count.goalId,{action:'pause',taskId:count.id},'user')
      assert.equal(await get(cnt),counter)
      paused=true;break
    case 'resume':
      assert.ok(paused);assert.equal(await get(cnt),counter)
      if(!single){
        await f.control(count.goalId,{action:'resume',taskId:count.id},'user')
        count=await f.started(f.tasks.get(f.root,count.id))
        assert.equal(count.status,'running')
        if(arm==='old')await f.plan(count,cnt)
      }
      paused=false
      await put(count,cnt,counter+sum)
      assert.equal(await get(cnt),counter+sum);break
    case 'integrate':
      await put(owner,index,(await get(index))+"\nexport * from './counter.mjs'")
      if(arm==='old')await f.plan(owner,'library.test.mjs')
      await put(owner,'library.test.mjs',"import assert from 'node:assert/strict';import {label,sum} from './index.mjs';assert.equal(label(' a '),'A');assert.equal(sum([1,2]),3)")
      break
    case 'verify':
      assert.equal(await read(urgent),null)
      for(const name of [index,cnt,'version.test.mjs','library.test.mjs']){
        assert.ok((await fs.lstat(join(f.cwd,name))).isFile())
        assert.equal((await fs.lstat(join(f.cwd,name))).nlink,1)
      }
      break
    default:throw Error('Unknown action')
   }
   const files=await Promise.all([index,cnt,urgent,'version.test.mjs','library.test.mjs'].map(read))
   snapshots.push({id:e.id,files,events:events.slice(before)})
   const outcome=(await import('node:crypto')).createHash('sha256').update(JSON.stringify([e.id,files,events.slice(before)])).digest('hex')
   const health=Object.fromEntries(stops.map(k=>[k,0]))
   if(!single)health.unconfirmed=(await db()).tasks.filter(x=>x.pendingWrite).length
   return {checked:true,usage:10,outcome,health}
 }})
 if(witness){
   witness.binding=[series,result.runId,arm,fingerprint,'contend',result.inputs.find(r=>r.id==='contend').receipt]
   await writeFile(join(dir,'evidence','observations.json'),JSON.stringify(witness,null,2),{flag:'wx'})
 }
 const trace={...result,overlap,assist,events,snapshots,project:join(dir,'project'),home:join(dir,'home'),actualContention:events.some(e=>e.kind==='contention'),reviewed:false}
 await writeFile(join(dir,'evidence','simulation.json'),JSON.stringify(trace,null,2),{flag:'wx'})
}

import {readFileSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {identity} from './r45-audit.mjs'
import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {traceIssues} from './r45-controller.mjs'
import {sourceId} from './r45-safety.mjs'
import {evidence} from './r45-audit.mjs'
export function simulate(root,arm,timeline,records=new Map(),serialHelp=false){
 const dir=join(root,arm),runtime=join(dir,'runtime')
 const adapter=new URL('r45-controller.mjs',import.meta.url).href
 const protocol=new URL('r45.mjs',import.meta.url).href
 const safety=new URL('r45-safety.mjs',import.meta.url).href
 const config={dir,adapter,protocol,series:sourceId(),safety,runId:randomUUID(),serialHelp}
 const seal={identity:identity({...config,arm,fingerprint:JSON.parse(readFileSync(join(dir,'manifest.json'))).fingerprint,project:join(dir,'project'),home:join(dir,'home')})}
 const fixture=readFileSync(join(runtime,'scripts/workspace-tasks.test.mjs'),'utf8')
   .replace("const cwd = await mkdtemp(join(tmpdir(), 'pstack-tasks-'));","const cwd = join(dir,'project');")
   .replace("await rm(cwd, { recursive: true, force: true, maxRetries: 3 });","assert.equal(cwd,join(dir,'project'));")
   .replace('normalizeConfig({ teamElastic: options.elastic','normalizeConfig({ teamGovernance:true,teamMaxWorkers:4,teamModels:4,teamWriters:3,teamChecks:2,teamElastic: options.elastic')
 assert.ok(fixture.includes("const cwd = join(dir,'project');")&&fixture.includes("assert.equal(cwd,join(dir,'project'));"))
 assert.ok(fixture.includes('teamGovernance:true,teamMaxWorkers:4,teamModels:4,teamWriters:3,teamChecks:2'))
 const file=join(runtime,'scripts/short-offline.mjs')
 writeFileSync(file,fixture+'\nconst {dir,adapter,protocol,series,safety,runId,serialHelp}='+JSON.stringify(config)+'\ntest("offline45 rehearsal",'+exercise.toString()+')\n',{flag:'wx'})
 const run=(cwd,name,...args)=>{
   const p=spawnSync(process.execPath,['--test','--test-reporter=tap',...args],{cwd,timeout:20000,encoding:'utf8',env:{PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,HOME:join(dir,'home'),DSH_HOME:join(dir,'home')}})
   writeFileSync(join(dir,'evidence',name+'.log'),p.stdout+p.stderr,{flag:'wx'})
   assert.equal(p.status,0,(p.stdout+p.stderr).slice(0,1600))
   return Number(p.stdout.match(/# pass (\d+)/)?.[1])
 }
 assert.equal(run(runtime,'host','--test-name-pattern=^offline45',file),1)
 const quality={external:run(dir,'oracle','audit.test.mjs'),project:run(join(dir,'project'),'project','version.test.mjs','library.test.mjs')}
 assert.deepEqual(quality,{external:8,project:2})
 const trace=JSON.parse(readFileSync(join(dir,'evidence','simulation.json')))
 assert.deepEqual(traceIssues(trace,timeline),[])
 const record=arm==='todo'?JSON.parse(readFileSync(join(dir,'evidence','observations.json'))):undefined
 assert.deepEqual(evidence(trace,timeline,record),[])
 assert.deepEqual(identity(trace),seal.identity)
 seal.receipts=trace.inputs.map(r=>r.receipt)
 ;(records.seals??=[]).push(seal)
 if(record)records.set(trace.runId,record)
 const manifest=JSON.parse(readFileSync(join(dir,'manifest.json')))
 const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
 assert.equal(hash(manifest.manifest),trace.fingerprint)
 assert.equal(hash(readFileSync(join(dir,'audit.test.mjs'),'utf8')),manifest.manifest.oracle)
 assert.deepEqual(trace.events,trace.snapshots.flatMap(s=>s.events))
 for(const [i,row] of trace.inputs.entries()){
   const {id,files,events}=trace.snapshots[i]
   assert.equal(hash([id,files,events]),row.outcome)
   assert.equal(id,row.id)
   assert.equal(files[3],trace.snapshots[0].files[3])
   if(id==='query'||id==='pause')assert.deepEqual(files,trace.snapshots[i-1].files)
   if(id==='urgent')assert.ok(files[2]?.includes('ready'))
   if(row.at>=230)assert.equal(files[2],null)
   if(row.at<305)assert.ok(!files[1]?.includes('sum='))
   if(row.at>=305)assert.ok(files[1]?.includes('sum='))
 }
 const final=['index.mjs','counter.mjs',null,'version.test.mjs','library.test.mjs'].map(name=>name&&readFileSync(join(dir,'project',name),'utf8'))
 assert.deepEqual(trace.snapshots.at(-1).files,final)
 const overlaps=trace.events.filter(e=>e.kind==='contention')
 if(arm==='todo'&&!serialHelp){
   assert.equal(overlaps.length,1)
   const [event]=overlaps
   assert.equal(event.wait.task,event.helper)
   assert.notEqual(event.writer,event.helper)
   const joined=trace.events.find(e=>e.kind==='join')
   assert.equal(joined.owner,event.writer)
   assert.equal(joined.helper,event.helper)
   assert.equal(joined.result.result,'ready')
 }
 writeFileSync(join(dir,'evidence','audit.json'),JSON.stringify({simulated:true,arm,series:trace.series,runId:trace.runId,
   trace:hash(trace),manifest:trace.fingerprint,checks:quality.external,projectChecks:quality.project,overlaps,reviewed:false,eligible:false},null,2),{flag:'wx'})
 assert.equal(trace.actualContention,arm==='todo'&&!serialHelp)
 return {...trace,quality}
}
