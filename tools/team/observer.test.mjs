import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {apply} from './observer.mjs'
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
