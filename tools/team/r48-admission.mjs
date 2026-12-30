import fs from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {physical,hash} from './r48-full.mjs'
import {version} from './r48-files.mjs'
import {scope,action as approvedAction} from './r48-scope.mjs'
import {account} from './r48-account.mjs'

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
 const digest=hash([summary,ledger,state])
 assert.equal(JSON.parse(read('seal.json')).digest,digest,'artifact changed')
 const accounting=account(root,ledger,state)
 assert.deepEqual(JSON.parse(JSON.stringify(accounting)),summary.accounting)
 const stopped=!!ledger.failure
 const stops=events.filter(e=>e.type==='global-stop')
 assert.equal(stops.length,Number(stopped))
 assert.equal(summary.stats.stopped,stopped)
 assert.equal(summary.stats.cause,ledger.failure)
 assert.equal(stops[0]?.reason,ledger.failure)
 if(stopped){
   assert.equal(ledger.sendsAtStop,ledger.sends)
   assert.ok(events.slice(stops[0].seq).every(e=>!['dispatch','request','submitted','revalidated'].includes(e.type)))
 }
 assert.deepEqual(summary.snapshot.todos.map(({progress,dependencies,...t})=>t),state.todos)
 assert.deepEqual([...new Set(state.unknown)].sort(),summary.snapshot.quarantine.sort())
 assert.equal(state.pending.length,summary.snapshot.locks.length)
 assert.equal(summary.stats.residual,summary.snapshot.queue.length+summary.snapshot.slots.length)
 assert.equal(summary.stats.used,events.filter(e=>e.type==='settle').length)
 assert.equal(summary.stats.reserved,events.filter(e=>e.type==='request').length-summary.stats.used)
 assert.equal(summary.stats.residual+summary.stats.active,0)
 assert.equal(ledger.sends,Object.values(ledger.rows).flatMap(row=>row.requests).filter(r=>r.sent!==undefined).length)
 const {expires,...actual}=ledger.quote
 assert.deepEqual(actual,scope)
 assert.ok(ledger.peak<=2)
 if(!stopped)assert.ok(ledger.reconciled&&ledger.elapsed<=600000&&!accounting.unresolved)
 assert.equal(ledger.offline?0:ledger.sends,ledger.outbound)
 const total=ledger.calls.reduce((acc,c)=>{
   if(c.status==='reserved'){
     assert.ok(stopped)
     assert.equal(c.tokens,scope.context+scope.completion)
     assert.equal(c.money,Math.ceil((scope.context*scope.input+scope.completion*scope.output)/1000000))
     acc.tokens+=c.tokens;acc.money+=c.money
     return acc
   }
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
 const states=state.todos.map(t=>t.state)
 const common={auditConsistent:true,stopped,reason:ledger.failure??null,unresolved:accounting.unresolved,
   businessSuccess:!stopped&&states.length===4&&states.every(x=>x==='submitted')&&summary.business.every(Boolean)}
 if(stopped)return {...common,digest,offline:ledger.offline,requests:ledger.calls.length,outbound:ledger.outbound,total,states,
   receipts:accounting.result.map(r=>r.status)}
 assert.equal(state.pending.length+state.unknown.length+summary.stats.reserved,0)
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
 for(const e of events.filter(e=>['local-denial','browse'].includes(e.type))){
   assert.ok(!events.some(x=>x.type==='dispatch'&&x.op===e.op))
   const host=read(e.p+'/home/events').trim().split('\n').map(x=>JSON.parse(x))
   const path=host.find(x=>x.kind==='path-check'&&e.op.endsWith('/'+x.callId))
   assert.ok(path&&path.risk!=='unsafe')
   if(e.type==='browse')assert.equal(path.risk,'directory')
 }
 if(ledger.offline&&common.businessSuccess){
   assert.equal(events.filter(e=>e.type==='submitted').length,4)
   assert.ok(summary.business.length===4&&summary.business.every(Boolean))
   assert.ok(new Set(ledger.calls.map(c=>c.i+c.o)).size>1)
   for(const [file,label] of [['shared','ALPHA'],['shared','BETA'],['notice','NOTICE'],['urgent','URGENT']]){
     assert.ok(read('project/'+file+'.txt').includes(label+': '))
   }
 }
 return {...common,digest,offline:ledger.offline,requests:ids.size,outbound:ledger.outbound,total,
   coverage:summary.coverage,business:summary.business,states:state.todos.map(t=>t.state)}
}
export async function preflight(){
 const root=fs.mkdtempSync('/private/tmp/r489-1017-check-')
 console.log(root)
 const version=build()
 const {exercise}=await import('./r48-exercise.mjs')
 const {responder}=await import('./r48-fixture.mjs')
 await exercise(root,responder(),true)
 const report=audit(root)
 eligible(report)
 fs.writeFileSync(join(root,'proof.json'),JSON.stringify({issued:Date.now(),version,report}),{flag:'wx',mode:0o600})
 verifyAdmission(root,version.commit)
 console.log(report)
 return root
}
export function eligible(report){
 assert.ok(report.auditConsistent&&report.offline===true&&report.outbound===0&&!report.stopped&&
   report.businessSuccess&&report.unresolved===0&&report.states.length===4&&report.states.every(x=>x==='submitted'))
}
export function validatePlan(plan,version,now){
 assert.deepEqual(plan.version,version)
 assert.ok(Number.isSafeInteger(plan.issued)&&plan.issued<=now&&plan.issued>now-600000&&plan.report.offline===true&&plan.report.outbound===0)
}
const marker='/private/tmp/r489-1017-09734b50-140d-4e33-9c9e-8bfec6a3f558.used'
// Read-only. Never accept a caller-supplied build, audit or clock.
export function verifyAdmission(proof,commit){
 assert.match(proof,/^\/private\/tmp\/r489-1017-check-[A-Za-z0-9]{6}$/)
 const dir=fs.lstatSync(proof)
 assert.ok(dir.isDirectory()&&dir.uid===process.getuid()&&!(dir.mode&0o077))
 const path=join(proof,'proof.json'),stat=fs.lstatSync(path)
 assert.ok(stat.isFile()&&stat.uid===process.getuid()&&!(stat.mode&0o077)&&stat.nlink===1)
 const plan=JSON.parse(fs.readFileSync(path))
 const current=build()
 validatePlan(plan,current,Date.now())
 assert.equal(commit,current.commit)
 assert.deepEqual(plan.report,audit(proof))
 eligible(plan.report)
 assert.equal(fs.lstatSync(marker,{throwIfNoEntry:false}),undefined,'already consumed')
 return {current,plan}
}
// Identity and the exclusive write belong only to the release path.
export function consume(){
 assert.equal(process.argv.length,5)
 const [,,action,proof,commit]=process.argv
 assert.equal(fs.realpathSync(process.argv[1]),new URL('./r48-release.mjs',import.meta.url).pathname)
 assert.equal(action,approvedAction)
 const {current,plan}=verifyAdmission(proof,commit)
 const root=fs.mkdtempSync('/private/tmp/r489-1017-run-')
 const record=JSON.stringify({root,current,issued:Date.now(),proof,digest:hash(plan)})
 fs.writeFileSync(marker,record,{flag:'wx',mode:0o600})
 fs.writeFileSync(join(root,'plan.json'),record,{flag:'wx',mode:0o600})
 console.log(root)
 authorizedRoot=root
 return root
}

// A proof or a previous run directory alone cannot start a paid gateway.
// Only this process can claim the fresh root, once, after exclusive creation.
let authorizedRoot
export function claimRun(root){
 assert.ok(authorizedRoot&&root===authorizedRoot,'no unused R48.9 admission')
 authorizedRoot=undefined
}
