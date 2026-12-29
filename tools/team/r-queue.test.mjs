import test from 'node:test'
import assert from 'node:assert/strict'
import {createRecovery,guard} from './r-intake.mjs'
import {observe} from './r-ledger.mjs'

function fixture(){
 const events=[],requests=[],s={id:'root',snapshotEvents:()=>events}
 const tree={session:s,data:{enabled:true,team:{id:'unit',enabled:true},goals:[]}}
 const state={running:false,queue:[],pendingInput:[]}
 const signal=new AbortController()
 const host={trees:new Map([[s.id,tree]]),signal:signal.signal,visible:()=>true,locked:(_,fn)=>fn(),
   stateOf:()=>state,save:async()=>{},warn:()=>{},controller:()=>({prompt:async r=>{
     assert.equal(tree.data.delivery.inputs.find(i=>i.recovery?.requestId===r.requestId)?.recovery.state,'submitting')
     requests.push(r)
     return {accepted:true}
   }})}
 const emit=(type,data)=>events.push({seq:events.length+1,type,data})
 function input(rpcId,text=rpcId){
   emit('user/message',{source:{kind:'user',rpcId},content:[{type:'text',text}]})
   return events.at(-1)
 }
 const end=(kind='max-tokens')=>emit('turn/end',{reason:{kind}})
 const retry=()=>createRecovery(host)(s,true)
 const arrive=i=>input(requests[i].requestId,requests[i].content[0].text)
 return {s,tree,emit,end,input,requests,host,retry,arrive,state,signal}
}

test('r20 cold idle, busy, duplicate callbacks, FIFO and bounded retruncation',async()=>{
 const f=fixture()
 f.input('one');f.end()
 f.input('two');f.end()
 let polls=0
 f.host.stateOf=()=>({running:!polls++})
 const recover=createRecovery(f.host)
 await Promise.all(Array.from({length:50},()=>recover(f.s)))
 assert.equal(f.requests.length,1)
 await f.retry()
 assert.equal(f.requests.length,1)
 guard(f.tree,f.arrive(0))
 f.end()
 await f.retry()
 guard(f.tree,f.arrive(1))
 f.end()
 await f.retry()
 guard(f.tree,f.arrive(2))
 f.end('completed')
 await f.retry()
 assert.deepEqual(f.requests.map(r=>r.content[0].text),['one','one','two'])
 assert.deepEqual(f.tree.data.delivery.inputs.map(i=>i.recovery.state),['exhausted','ended'])
})
test('r20 never replay side effects, visible answers, aborted turns, foreign events or later cancellation',async()=>{
 for(const action of [
   f=>f.emit('tool/call',{name:'pstack_task_control'}),
   f=>f.emit('tool/result',{message:{toolCallId:'orphan'}}),
   f=>f.emit('assistant/message',{message:{content:[{type:'text',text:'visible'}]}}),
   f=>f.end('aborted'),f=>{f.s.isOwnSeq=()=>false},
   f=>{f.end();f.input('withdraw');f.end('completed')},
   f=>{f.tree.data.goals.push({requestId:'one',withdrawal:{state:'pending'}})},
   f=>observe(f.tree.data,'one',{teamId:'unit',id:'goal',revision:1},'approve'),
   f=>{f.input('one','other text')},f=>{f.signal.abort()}
 ]){
   const f=fixture()
   f.input('one');action(f);f.end()
   await f.retry()
   assert.equal(f.requests.length,0,String(action))
 }
})
test('r20 queued content cannot bypass a newer revision, cancellation or changed text',async()=>{
 for(const change of [f=>{f.tree.data.goals[0].revision++},
   f=>{f.tree.data.goals[0].withdrawal={state:'pending'}},
   f=>{f.input('later');f.end('completed')},
   f=>{f.requests[0].content[0].text='changed'}]){
   const f=fixture()
   f.tree.data.goals.push({id:'goal',revision:1})
   f.input('one');f.end()
   await f.retry()
   change(f)
   assert.throws(()=>guard(f.tree,f.arrive(0)),/Stale/)
 }
})
test('r20 durable intent survives lost acknowledgements and failed persistence',async()=>{
 for(const failure of ['throw','empty','persist','reject']){
   const f=fixture()
   f.input('one');f.end()
   let calls=0
   f.host.controller=()=>({prompt:async()=>{
     calls++
     if(failure==='throw')throw Error('lost')
     if(failure==='reject')return {accepted:false}
   }})
   if(failure==='persist')f.host.save=async()=>{throw Error('disk full')}
   await f.retry()
   f.tree.data=structuredClone(f.tree.data)
   await f.retry()
   assert.equal(calls,failure==='reject'?2:failure==='persist'?0:1)
 }
})
test('r20 unstarted input resumes only on cold idle without pending approval',async()=>{
 const f=fixture()
 f.input('one')
 observe(f.tree.data,'one')
 await createRecovery(f.host)(f.s)
 assert.equal(f.requests.length,0)
 f.state.pendingInput.push({id:'approval'})
 await f.retry()
 assert.equal(f.requests.length,0)
 f.state.pendingInput=[]
 await f.retry()
 await f.retry()
 assert.equal(f.requests.length,1)
 guard(f.tree,f.arrive(0))
})
test('r20 linking one resumed dispatch still allows the next independent waiting input',async()=>{
 const f=fixture()
 f.input('one');f.end()
 f.input('two');f.end()
 await f.retry()
 const raw=f.arrive(0)
 f.emit('tool/call',{name:'pstack_task_parallel'})
 guard(f.tree,raw)
 observe(f.tree.data,'one',{teamId:'unit',id:'goal',revision:1},'dispatch')
 f.end('completed')
 await f.retry()
 assert.deepEqual(f.requests.map(x=>x.content[0].text),['one','two'])
 guard(f.tree,f.arrive(1))
})
