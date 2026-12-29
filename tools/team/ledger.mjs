import {receipts,archiveScope} from './r-admission.mjs'
import {auditTool,usageGaps} from './r-evidence.mjs'
import {globSync,readFileSync} from 'node:fs'
import {join,relative,resolve,sep,isAbsolute} from 'node:path'
import {zstdDecompressSync} from 'node:zlib'
import {foldSessionUsage,totalsOfBuckets,usageOfEvent} from '../../lib/usage-fold.mjs'

// Lexical review only. No claim about links, subprocesses or missing events.
export function archivedPaths(cwd,events) {
  const stats={native:0,unresolved:0,outsideFailed:0,outsideSucceeded:0,outsideUnknown:0}
  const results=new Map(events.filter(e=>e.type==='tool/result').map(({data})=>
    [data.message?.toolCallId??data.callId,data.message?.isError??data.isError]))
  for(const {type,data} of events) {
    if(type!=='tool/call'||!['read','write','edit','grep','glob'].includes(data.name))continue
    stats.native++
    try{
      const args=JSON.parse(data.arguments)
      const paths=[args.file_path,args.path,args.cwd,data.name==='glob'?args.pattern:undefined].filter(p=>p!==undefined)
      if(!isAbsolute(cwd)||!paths.length||paths.some(p=>typeof p!=='string'||p.startsWith('~'))) {
        stats.unresolved++
        continue
      }
      if(!paths.some(p=>{
        const rel=relative(cwd,resolve(cwd,p))
        return rel==='..'||rel.startsWith('..'+sep)||/^(?:\.pstack|\.git)(?:\/|$)/i.test(rel)
      }))continue
      const error=data.callId?results.get(data.callId):undefined
      stats[error===true?'outsideFailed':error===false?'outsideSucceeded':'outsideUnknown']++
    }catch{stats.unresolved++}
  }
  return stats
}

// Independent reconciliation. Never use observer counts to fill missing usage.
export function ledger(home,start,end,audit) {
  const result={scope:{},gaps:{messages:0,attempts:0,aborted:0},paths:archivedPaths('',[]),attemptTokens:0,tokens:0,sessions:0,unknown:0,seeded:0,unreadable:0,missingEnd:0,messages:0}
  for(const path of globSync(join(home,'sessions','*','*','session.v4.jsonl.zstd'))) {
    try {
      const [header,...events]=zstdDecompressSync(readFileSync(path),{maxOutputLength:256*1024*1024})
        .toString().trim().split('\n').map(JSON.parse)
      if(header.isSeeded){result.seeded++;continue}
      const window=events.filter(e=>e.time>=start&&e.time<end)
      const gaps=usageGaps(window)
      for(const k of Object.keys(gaps))result.gaps[k]+=gaps[k]
      if(audit){
        const matched=receipts(header.id,window)
        for(const key of matched.controls)audit.controls.add(key)
        for(const key of matched.queries)audit.queries.add(key)
        for(const {type,data,seq} of window){
          if(type!=='tool/call')continue
          const scope=archiveScope(resolve(home,'../project'),header.cwd,data)
          result.scope[scope]=(result.scope[scope]??0)+1
          const key=header.id+'#'+seq
          audit.tools.set(key,{name:data.name,scope:auditTool(data,header.cwd)})
        }
      }
      result.sessions++
      const paths=archivedPaths(header.cwd,window)
      for(const k of Object.keys(paths))result.paths[k]+=paths[k]
      for(const event of window.filter(e=>e.type==='assistant/attempt')){
        const usage=usageOfEvent(event)
        if(usage)result.attemptTokens+=totalsOfBuckets(usage).totalTokens
      }
      const requests=window.filter(e=>e.type==='assistant/message' || e.type==='assistant/attempt')
      result.messages+=requests.length
      result.unknown+=gaps.messages+gaps.attempts
      if(window.findLast(e=>e.type==='turn/start'||e.type==='turn/end')?.type==='turn/start')result.missingEnd++
      for(const b of foldSessionUsage(window).byRoute.values())result.tokens+=totalsOfBuckets(b).totalTokens
    } catch { result.unreadable++ }
  }
  return result
}
