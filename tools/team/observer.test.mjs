import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {telemetry} from './telemetry.mjs'
import {analyze} from './report.mjs'
import {apply} from './observer.mjs'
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
