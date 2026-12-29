// Historical data stays local. Only aggregate counts leave the replay.
import assert from 'node:assert/strict'
import {globSync,readFileSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {zstdDecompressSync} from 'node:zlib'
const read=f=>readFileSync(f,'utf8')
const json=f=>JSON.parse(read(f))
const lines=s=>s.trim().split('\n').map(x=>JSON.parse(x))

export async function deliveryReplay(root,runtime){
 const load=name=>import(pathToFileURL(join(runtime,'lib',name+'.mjs')))
 const {contract,required,checkContract}=await load('r-contract')
 const {argumentIssue}=await load('r-tools')
 const {closeout,ready}=await load('r-close')
 const run=join(root,'runs','R22Dev-1')
 const score=json(join(run,'score.json'))
 assert.equal(score.valid,false)
 assert.equal(score.marks.length,8)
 const last=score.marks.at(-1)
 const cwd=join(run,'snapshots',last.id)
 const dir=join(run,'project/.pstack/workspace-tasks')
 const files=readdirSync(dir).filter(x=>x.endsWith('.json'))
 assert.equal(files.length,1)
 const data=json(join(dir,files[0]))
 const candidates=[...new Set(data.tasks.map(t=>t.outputFile).filter(Boolean))]
 function scan(project){
   const spec=contract(project)
   const checked=candidates.filter(f=>required(spec,f)&&existsSync(join(cwd,f))&&existsSync(join(project,f)))
   const results=checked.map(f=>checkContract(project,{contract:spec},f))
   assert.ok(results.every(x=>!x||x.startsWith('Missing named export')))
   return {checked:checked.length,missing:results.filter(Boolean).length}
 }
 const exports=scan(cwd)
 const earlier=scan(join(root,'runs','M11-R','snapshots',last.id))
 assert.deepEqual(exports,{checked:7,missing:6})
 assert.deepEqual(earlier,{checked:7,missing:0})
 const rows=closeout(data)
 const suspended=rows.filter(r=>r.entry&&r.state==='paused'&&r.next)
 assert.equal(suspended.length,1)
 for(const t of data.tasks.filter(t=>t.paused)){
   const g=data.goals.find(g=>g.id===t.goalId)
   assert.ok(!ready(g,t,data.tasks))
 }
 const withdrawn=data.goals.filter(g=>g.withdrawal?.state==='withdrawn')
 assert.ok(withdrawn.length&&withdrawn.every(g=>!rows.some(r=>r.goal===g.id)))
 const pending=data.tasks.filter(t=>t.pendingWrite).length
 assert.equal(pending,7)
 const denied=lines(read(join(run,'private/events'))).filter(e=>e.kind==='scopeDenied')
 const rejected=new Set(denied.map(e=>JSON.stringify([e.session,e.callId])))
 let caught=0,glob=0
 for(const f of globSync(join(run,'private/sessions/*/*/session.v4.jsonl.zstd'))){
   const [h,...events]=lines(zstdDecompressSync(readFileSync(f)).toString())
   for(const e of events){
     if(e.type!=='tool/call'||!rejected.delete(JSON.stringify([h.id,e.data.callId])))continue
     if(argumentIssue(e.data.name,JSON.parse(e.data.arguments),join(run,'project'))){
       caught++
       if(e.data.name==='glob')glob++
     }
   }
 }
 assert.equal(rejected.size,0)
 assert.equal(glob,17)
 assert.equal(caught,denied.length)
 const original=Object.values(last.checks).filter(Boolean).length
 assert.equal(original,5)
 return {original,valid:score.valid,exports,earlier,suspended:suspended.length,withdrawn:withdrawn.length,pending,denied:denied.length,caught,glob}
}
