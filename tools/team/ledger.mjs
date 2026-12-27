import {globSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {zstdDecompressSync} from 'node:zlib'
import {foldSessionUsage,totalsOfBuckets,usageOfEvent} from '../../lib/usage-fold.mjs'

// Independent reconciliation. Never use observer counts to fill missing usage.
export function ledger(home,start,end) {
  const result={tokens:0,sessions:0,unknown:0,seeded:0,unreadable:0,missingEnd:0,messages:0}
  for(const path of globSync(join(home,'sessions','*','*','session.v4.jsonl.zstd'))) {
    try {
      const [header,...events]=zstdDecompressSync(readFileSync(path),{maxOutputLength:256*1024*1024})
        .toString().trim().split('\n').map(JSON.parse)
      if(header.isSeeded){result.seeded++;continue}
      const window=events.filter(e=>e.time>=start&&e.time<end)
      result.sessions++
      const requests=window.filter(e=>e.type==='assistant/message' || e.type==='assistant/attempt')
      result.messages+=requests.length
      result.unknown+=requests.filter(e=>!usageOfEvent(e)).length
      if(window.findLast(e=>e.type==='turn/start'||e.type==='turn/end')?.type==='turn/start')result.missingEnd++
      for(const b of foldSessionUsage(window).byRoute.values())result.tokens+=totalsOfBuckets(b).totalTokens
    } catch { result.unreadable++ }
  }
  return result
}
