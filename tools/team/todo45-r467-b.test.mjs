import {hostCases} from './r-host-tests.mjs'
hostCases('r45',7,`
const broker467='${new URL('./r458.mjs',import.meta.url).href}'
const {isolatedCheck:local467}=await import(broker467)
const run467=async(cwd,signal,ms)=>{
 if(!process.versions.electron)return local467(cwd,signal,ms)
 const {execFileSync}=await import('node:child_process')
 return JSON.parse(execFileSync('node',['--input-type=module','-e',
   'const {isolatedCheck}=await import(process.argv[1]);console.log(JSON.stringify(await isolatedCheck(process.argv[2],new AbortController().signal,6000)))',
   broker467,cwd],{timeout:10000,env:{PATH:process.env.PATH}}))
}
const {conditions:normalize467,source:body467}=await import('../lib/r467-cases.mjs')
const sample467=[
 ['count','x=>0','x=>x.length',[[1,2,3]],3],
 ['sum','x=>1','x=>x.reduce((s,n)=>s+n,0)',[[4,-1]],3],
 ['label','s=>s.trim()','s=>s.trim().toUpperCase()',[' a '],'A'],
 ['slug','s=>s.trim()','s=>s.trim().replace(/ +/g,"-")',['a    b'],'a-b'],
 ['entry',null,'x=>x.length',[[2,4]],2]
]
for(const [id,bad,good,args,expected] of sample467)test('r45 condition '+id+' rejects unrelated checks then verifies new evidence',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const input={id,file:'index.mjs',symbol:id,args:JSON.stringify(args),expected:JSON.stringify(expected)}
 const second={id:'second',file:'index.mjs',symbol:'ok',args:'[]',expected:'true'}
 const items=normalize467([input,second])
 const a=await f.started((await teamBatch(f,id,[{id:'a',prompt:'verify '+id}])).tasks[0])
 const agent=f.agents.get(a.sessionId)
 const put=(path,text)=>f.tasks.withWriteLease(agent.session,f.cwd,{path},async()=>{await writeFile(join(f.cwd,path),text);return {isError:false}})
 const src=value=>'export const version=1,ok=()=>true'+(value?', '+id+'='+value:'')
 const codes=[]
 f.services.tools.execute=async()=>{
   const r=await run467(await (await import("node:fs/promises")).realpath(f.cwd),new AbortController().signal,6000)
   codes.push(r.code)
   return {results:[{result:{isError:r.code!==0,value:{exitCode:r.code,stdout:{text:r.stdout},stderr:{text:r.stderr}}}}]}
 }
 await put('index.mjs',src(bad))
 await put('version.test.mjs',"import assert from 'node:assert/strict';import {version} from './index.mjs';assert.equal(version,1)")
 const version=await f.check(a)
 assert.equal(version.passed,true)
 const own=await f.work(a,{action:'report',verdict:'PASS',evidence:'version passed',coverage:[version.id]})
 assert.equal(own.accepted,false)
 for(const row of items)await put(row.test,body467(row))
 const negative=await f.check(a)
 assert.equal(negative.passed,false)
 assert.notEqual((await savedR(f)).goals[0].status,'verified')
 await put('index.mjs',src(good))
 const ready=await f.work(a,{action:'ready',revision:1,evidence:'new implementation',conditions:[input,second]})
 assert.equal(ready.accepted,true,JSON.stringify(ready))
 f.stop(a);await f.sync()
 const r=(await savedR(f)).tasks.at(-1),v=await f.started(f.tasks.get(f.root,r.id))
 const c=await f.check(v)
 const claims=items.map(item=>({id:item.id,assertion:item.name,checkId:c.id,verdict:'PASS'}))
 const pass=claims=>f.work(v,{action:'report',verdict:'PASS',evidence:'checked',coverage:{C1:[c.id]},claims})
 for(const fake of [undefined,claims.slice(1),claims.map(x=>({...x,checkId:version.id})),claims.map(x=>({...x,checkId:'forged'})),claims.map(x=>({...x,assertion:items[0].name}))]){
   assert.equal((await pass(fake)).accepted,false)
   assert.notEqual((await savedR(f)).goals[0].status,'verified')
 }
 const valid=await pass(claims)
 assert.notEqual(valid.accepted,false,JSON.stringify(valid))
 finishChild(f,v);f.stop(v);await f.sync()
 const data=await savedR(f)
 assert.equal(data.goals[0].status,'verified')
 assert.deepEqual(codes,[0,1,0,0])
 const log=process.env.R467_TRACE
 if(log)await writeFile(log+'-'+id+'-'+process.pid+'.json',JSON.stringify({id,codes,links:data.tasks.at(-1).evidenceLinks,status:data.goals[0].status}),{flag:'wx'})
})
test('r45 real version-only green cannot back an independent assertion',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await f.started((await teamBatch(f,'public',[{id:'a',prompt:'public'}])).tasks[0])
 const agent=f.agents.get(a.sessionId)
 const put=(path,text)=>f.tasks.withWriteLease(agent.session,f.cwd,{path},async()=>{await writeFile(join(f.cwd,path),text);return {isError:false}})
 await put('index.mjs','export const version=1,count=x=>0')
 await put('version.test.mjs',"import assert from 'node:assert/strict';import {version} from './index.mjs';assert.equal(version,1)")
 const input={id:'length',file:'index.mjs',symbol:'count',args:'[[1,2]]',expected:'2'}
 f.services.tools.execute=async()=>{
   const r=await run467(await (await import("node:fs/promises")).realpath(f.cwd),new AbortController().signal,6000)
   assert.equal(r.code,0)
   return {results:[{result:{isError:false,value:{exitCode:r.code,stdout:{text:r.stdout}}}}]}
 }
 await f.work(a,{action:'ready',revision:1,evidence:'version only',conditions:[input]})
 f.stop(a);await f.sync()
 const r=(await savedR(f)).tasks.at(-1),v=await f.started(f.tasks.get(f.root,r.id))
 const c=await f.check(v)
 assert.ok(c.passed)
 const claim={id:input.id,checkId:c.id,verdict:'PASS',assertion:normalize467([input])[0].name}
 const response=await f.work(v,{action:'report',verdict:'PASS',evidence:'green',coverage:{C1:[c.id]},claims:[claim]})
 assert.equal(response.reason,'missing-assertion')
 const db=await savedR(f)
 assert.notEqual(db.goals[0].status,'verified')
 assert.match(f.tasks.full.notice(f.root,[]),/missing-assertion/)
})
test('r45 review requires exact lines and independent current role',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await f.started((await teamBatch(f,'audit',[{id:'a',prompt:'audit'}])).tasks[0])
 const quote='export const mode="local"'
 await f.tasks.withWriteLease(f.agents.get(a.sessionId).session,f.cwd,{path:'mode.mjs'},()=>writeFile(join(f.cwd,'mode.mjs'),quote))
 await f.work(a,{action:'ready',revision:1,evidence:'review',conditions:[{id:'policy',file:'mode.mjs',review:'Inspect the local configuration'}]})
 f.stop(a);await f.sync()
 const r=(await savedR(f)).tasks.at(-1),v=await f.started(f.tasks.get(f.root,r.id))
 const c=await f.check(v)
 const claim={id:'policy',checkId:c.id,verdict:'PASS',quote,line:1,reason:'The local setting is explicit in source'}
 const {correlate}=await import('../lib/r467-proof.mjs')
 const data=await savedR(f),g=data.goals[0],t1=data.tasks.at(-1)
 for(const x of [{sessionId:a.sessionId},{revision:0},{role:'worker'},{checks:[{...t1.checks[0],version:{...t1.checks[0].version,goal:'another'}}]}])
   await assert.rejects(correlate({cwd:f.cwd,data},g,{...t1,...x},[claim]))
 const pass=x=>f.work(v,{action:'report',verdict:'PASS',evidence:'inspection',coverage:{C1:[c.id]},claims:[x]})
 assert.equal((await pass({...claim,line:2})).accepted,false)
 assert.notEqual((await pass(claim)).accepted,false)
 finishChild(f,v);f.stop(v);await f.sync()
 assert.equal((await savedR(f)).goals[0].status,'verified')
})
`,['isolated-node','evidence'])
