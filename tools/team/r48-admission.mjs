import fs from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {physical,hash} from './r48-full.mjs'
import {version} from './r48-files.mjs'
import {scope} from './r48-guard.mjs'
import {exercise} from './r48-exercise.mjs'

function build(){
 const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim()
 assert.equal(git('branch','--show-current'),'codex/pstack-delivery-runtime')
 assert.equal(git('status','--porcelain'),'')
 const sha=file=>createHash('sha256').update(fs.readFileSync('/Applications/DeepSeek Harness.app/Contents/Resources/'+file)).digest('hex')
 return {commit:git('rev-parse','HEAD'),app:sha('app.asar'),cli:sha('runtime/cli/bin/dsh'),scope}
}
export function audit(root){
 const read=file=>fs.readFileSync(join(root,file),'utf8')
 const summary=JSON.parse(read('summary.json')),ledger=JSON.parse(read('ledger.json'))
 const db=new DatabaseSync(join(root,'state.db'),{readOnly:true})
 const state=JSON.parse(db.prepare('select body from state').get().body)
 db.close()
 const events=read('events.jsonl').trim().split('\n').map(s=>JSON.parse(s))
 assert.deepEqual(state.events,events)
 assert.equal(summary.snapshot.cursor,events.length)
 assert.equal(state.pending.length+state.unknown.length,0)
 assert.equal(summary.stats.residual+summary.stats.reserved+summary.stats.active,0)
 const {expires,...actual}=ledger.quote
 assert.deepEqual(actual,scope)
 assert.ok(ledger.reconciled&&!ledger.failure&&ledger.elapsed<=600000&&ledger.peak<=2)
 assert.equal(ledger.offline?0:ledger.calls.length,ledger.outbound)
 const total=ledger.calls.reduce((acc,c)=>{
   assert.equal(c.status,'settled')
   acc.tokens+=c.i+c.o
   const money=Math.ceil((c.i*scope.input+c.o*scope.output)/1000000)
   assert.equal(c.paid,money)
   acc.money+=money
   return acc
 },{tokens:0,money:0})
 assert.deepEqual(ledger.usage,total)
 assert.ok(total.tokens<=scope.totalTokens&&total.money<=scope.totalMoney)
 const hosts=events.filter(e=>e.type==='host')
 assert.equal(hosts.length,4)
 assert.equal(new Set(hosts.map(h=>h.home.ino)).size,4)
 assert.equal(new Set(Object.values(state.sessions)).size,4)
 const ids=new Set()
 for(const {p,project,home} of hosts){
   assert.deepEqual(project,physical(join(root,'project')))
   assert.deepEqual(home,physical(join(root,p,'home')))
   const row=ledger.rows[p]
   assert.equal(row.requests.length,row.boundary.length)
   const log=read(p+'/home/events').trim().split('\n').map(x=>JSON.parse(x))
   const count=log.filter(e=>e.kind==='assistant').reduce((n,e)=>n+e.tokens,0)
   assert.equal(row.tokens,count)
   assert.equal(row.reported,count)
   for(const {id,n} of row.requests){
     assert.ok(!ids.has(id))
     ids.add(id)
     const call=ledger.calls[n-1]
     assert.equal(events.find(e=>e.type==='settle'&&e.p===p&&e.id===id)?.tokens,call.i+call.o)
   }
 }
 assert.equal(ids.size,ledger.calls.length)
 assert.equal(events.filter(e=>e.type==='request').length,ids.size)
 const project=join(root,'project')
 for(const t of state.todos)if(t.state==='submitted'){
   for(const x of t.evidence.inputs)assert.equal(version(project,x.file),x.digest)
 }
 if(ledger.offline){
   assert.equal(events.filter(e=>e.type==='submitted').length,4)
   assert.ok(summary.business.length===4&&summary.business.every(Boolean))
   assert.ok(new Set(ledger.calls.map(c=>c.i+c.o)).size>1)
   for(const [file,label] of [['shared','ALPHA'],['shared','BETA'],['notice','NOTICE'],['urgent','URGENT']]){
     assert.ok(read('project/'+file+'.txt').includes(label+': '))
   }
 }
 return {digest:hash([summary,ledger,state]),offline:ledger.offline,requests:ids.size,outbound:ledger.outbound,total,
   coverage:summary.coverage,business:summary.business,states:state.todos.map(t=>t.state)}
}
export async function preflight(){
 const root=fs.mkdtempSync('/private/tmp/r487-check-')
 console.log(root)
 const version=build()
 const {responder}=await import('./r48-fixture.mjs')
 await exercise(root,responder(),true)
 const report=audit(root)
 fs.writeFileSync(join(root,'proof.json'),JSON.stringify({issued:Date.now(),version,report}),{flag:'wx',mode:0o600})
 console.log(report)
}
export function validatePlan(plan,version,now){
 assert.deepEqual(plan.version,version)
 assert.ok(plan.issued<=now&&plan.issued>now-600000&&plan.report.offline===true&&plan.report.outbound===0)
}
// The proof is not authorization. Only a separately approved operator launch
// can enter this code. No history, fallback route or reusable run token.
export function consume(){
 const [,,action,proof,commit]=process.argv
 assert.equal(fs.realpathSync(process.argv[1]),new URL('./r48-release.mjs',import.meta.url).pathname)
 assert.equal(action,'--approved-r487')
 assert.match(proof,/^\/private\/tmp\/r487-check-[A-Za-z0-9]{6}$/)
 const dir=fs.lstatSync(proof)
 assert.ok(dir.isDirectory()&&dir.uid===process.getuid()&&!(dir.mode&0o077))
 const plan=JSON.parse(fs.readFileSync(join(proof,'proof.json')))
 const current=build()
 validatePlan(plan,current,Date.now())
 assert.equal(commit,current.commit)
 assert.deepEqual(plan.report,audit(proof))
 const root=fs.mkdtempSync('/private/tmp/r487-run-')
 const record=JSON.stringify({root,current,issued:Date.now(),proof,digest:hash(plan)})
 fs.writeFileSync('/private/tmp/r487-462f22dc-aeb9-4a2a-b587-33697630a61b.used',record,{flag:'wx',mode:0o600})
 fs.writeFileSync(join(root,'plan.json'),record,{flag:'wx',mode:0o600})
 console.log(root)
 return root
}
