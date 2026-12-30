import {zstdDecompressSync} from 'node:zlib'
import {inspect} from './r-round.mjs'
import {plan} from './r-pairs.mjs'
import {probe} from './r-probe.mjs'
import {edition} from './r-edition.mjs'
import {deliveryReplay} from './r29-replay.mjs'
import {boundaries,replayIntake} from './r-history.mjs'
import {digest} from './r-business.mjs'
import {readFileSync,writeFileSync,globSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const [root,out]=process.argv.slice(2)
if(!out||process.env.TEAM_LIVE||process.env.TEAM_PROFILE)throw Error('Offline only')
const history=[]
for(const name of ['M11-R','RepeatR-1','RepeatR-2','RepeatR-3','TrialR-recovery','TrialR-elastic','TrialR-fresh','TrialR-all','R22Dev-1','R30Dev-1']){
 const p=await inspect(root,name)
 assert.equal(p.official.valid,false)
 history.push({name,inputs:p.rows.length,unknown:p.archive.unknown,curve:p.marks.map(m=>Object.values(m.checks).filter(Boolean).length)})
}
const records=boundaries(root,history.slice(0,8))
const steps=plan('Offline','r36'),results=[]
const dir=join(root,'runs/R30Dev-1/project')
const data=JSON.parse(readFileSync(globSync(join(dir,'.pstack/workspace-tasks/*.json'))[0]))
const task=n=>data.tasks.find(t=>t.id==='task-'+n)
const unknown=[]
for(const f of globSync(join(root,'runs/R30Dev-1/private/sessions/*/*/session.v4.jsonl.zstd'))){
 const [h,...events]=zstdDecompressSync(readFileSync(f)).toString().trim().split('\n').map(JSON.parse)
 for(const {type,data:d,seq} of events){
   if(type!=='tool/result'||!d.message?.isError||!/unknown tool/i.test(JSON.stringify(d.message)))continue
   const call=events.find(e=>e.type==='tool/call'&&e.seq<seq&&e.data.callId===d.message.toolCallId)
   assert.ok(['write','edit'].includes(call?.data.name))
   const args=JSON.parse(call.data.arguments)
   const owner=data.tasks.find(t=>t.sessionId===h.id&&t.pendingWrite&&
     resolve(h.cwd,args.path??args.file_path)===resolve(h.cwd,t.pendingWrite.file))
   assert.ok(owner)
   unknown.push(owner.id)
 }
}
assert.deepEqual(unknown.sort(),[28,35,43].map(i=>task(i).id))
const tmp=mkdtempSync(join(tmpdir(),'r36-'))
try{
 for(const step of steps.slice(0,2)){
   const dest=join(tmp,step.arm),build=edition('.',dest,step.flags)
   for(const s of steps.filter(s=>s.arm===step.arm))s.fingerprint=digest(build)
   const load=k=>import(resolve(dest,'lib/r-'+k+'.mjs'))
   const {ordered}=await load('lineage'),{bindComponent}=await load('scope')
   const versions=ordered(data,task(18),[task(16),task(17)])
   assert.deepEqual(versions,[task(17).outputVersion])
   assert.ok([28,35,43].every(n=>task(n).pendingWrite))
   const unrelated=task(23).checks.find(c=>c.componentFile&&c.passed)
   assert.throws(()=>bindComponent(dir,task(23),unrelated.componentFile),/Unrelated/)
   const {contract,checkContract,required}=await load('contract')
   const goal={contract:contract(dir)}
   const files=[...new Set(data.tasks.map(t=>t.outputFile).filter(f=>required(goal.contract,f)))]
   const missing=files.filter(file=>checkContract(dir,goal,file)?.includes('Missing named export')).length
   assert.equal(missing,5)
   assert.ok((await probe(dest,step.arm,true)).passed)
   results.push({missing,pending:unknown.length,ordered:versions.length,unrelatedRejected:true,
      intake:await replayIntake(await load('intake'),records),prior:await deliveryReplay(root,dest)})
 }
 assert.deepEqual(results[0],results[1])
 writeFileSync(join(out,'preflight.json'),JSON.stringify({steps,history,results},null,2),{flag:'wx',mode:0o600})
}finally{rmSync(tmp,{recursive:true,force:true})}