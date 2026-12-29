// Archived turn boundaries, simulated parent controller. Never dispatch or
// persist prompts, raw IDs, tool results or user text outside the archive.
import assert from 'node:assert/strict'
import {globSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {zstdDecompressSync} from 'node:zlib'
import {analyze} from './report.mjs'

function turn(events,rpc){
 const matches=events.filter(e=>e.type==='user/message'&&e.data.source?.rpcId===rpc)
 if(!matches.length)return []
 assert.equal(matches.length,1)
 const i=events.indexOf(matches[0])
 const end=events.findIndex((e,j)=>j>i&&e.type==='turn/end')
 assert.ok(end>i)
 assert.equal(events[end].data.reason?.kind,'max-tokens')
 return events.slice(i,end+1)
}
export function boundaries(root,history){
 const cases=[],streams=[]
 for(const {name} of history){
   const dir=join(root,'runs',name)
   const ids=analyze(dir).rows.filter(x=>x.outcome==='truncated').map(x=>x.id)
   const input=readFileSync(join(dir,'private/events'),'utf8').trim().split('\n').map(JSON.parse)
     .filter(e=>e.primary&&e.kind==='input')
   const targets=input.filter(e=>ids.includes(e.rpcId))
   assert.equal(targets.length,ids.length)
   for(const file of globSync(join(dir,'private/sessions/*/*/session.v4.jsonl.zstd'))){
     if(!input.some(e=>file.includes(e.session)))continue
     const [session,...events]=zstdDecompressSync(readFileSync(file),{maxOutputLength:256*1024*1024})
       .toString().trim().split('\n').map(JSON.parse)
     if(!input.some(e=>e.session===session.id))continue
     streams.push({s:session.id,events})
     for(const {session:s,rpcId:id} of targets){
       if(session.id!==s)continue
       const initial=turn(events,id),retry=turn(events,s+'/resume-intake/'+id)
       assert.ok(initial.length)
       cases.push({s,id,initial,retry})
     }
   }
 }
 assert.equal(streams.length,history.length)
 return {cases,streams}
}

function mockParent(s,events){
   const requests=[]
   const session={id:s,snapshotEvents:()=>events}
   const tree={session,data:{enabled:true,team:{enabled:true,id:'offline'},goals:[]}}
   const host={trees:new Map([[s,tree]]),stateOf:()=>({running:false,queue:[],pendingInput:[]}),
     signal:new AbortController().signal,locked:(_,fn)=>fn(),visible:()=>true,save:async()=>{},
     controller:()=>({prompt:async r=>{requests.push(r);return {accepted:true}}}),warn:()=>assert.fail('Recovery warning')}
   return {session,tree,requests,host}
}

export async function replayIntake({createRecovery,guard},{cases,streams}){
 // Whole transcripts simulate an idle restart with no saved goal links.
 // Later decisions must fence old inputs even without the goal store.
 let review=0,queued=0
 for(const {s,events} of streams){
   const {session,tree,requests,host}=mockParent(s,events)
   await createRecovery(host)(session,true)
   tree.data=structuredClone(tree.data)
   await createRecovery(host)(session,true)
   assert.ok(requests.length<=1)
   queued+=requests.length
   review+=tree.data.delivery?.inputs.filter(i=>i.recovery.state==='review').length??0
 }
 let attempts=0,second=0,queries=0
 for(const {s,id,initial,retry} of cases){
   const events=initial.slice()
   const {session,tree,requests,host}=mockParent(s,events)
   if(initial.some(e=>e.type==='tool/call'&&e.data.name==='pstack_task_status'))queries++
   for(const boundary of [initial,...retry.length?[retry]:[]]){
     if(boundary===retry){
       second++
       events.push(retry[0])
       guard(tree,retry[0])
       events.push(...retry.slice(1))
     }
     const recover=createRecovery(host)
     await Promise.all([recover(session),recover(session)])
     tree.data=structuredClone(tree.data)
     await createRecovery(host)(session)
     const n=boundary===initial?1:2
     assert.equal(requests.length,n)
     const request=requests.at(-1)
     assert.ok(request.sessionId===s&&request.mode==='queue'&&request.requestId===s+
       (n===1?'/resume-intake/':'/resume-intake-2/')+id)
     assert.ok(request.content[0].text===initial[0].data.content.map(p=>p.text).join('\n'))
     assert.equal(tree.data.delivery.inputs.length,1)
     assert.equal(tree.data.delivery.inputs[0].links.length,0)
     attempts++
   }
 }
 return {simulatedRestart:{streams:streams.length,review,queued},archivedInitial:cases.length,archivedWithStatus:queries,archivedRetry:second,
   simulatedQueueRequests:attempts,simulatedDispatches:0}
}
