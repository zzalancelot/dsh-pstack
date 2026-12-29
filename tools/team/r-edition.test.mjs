import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,readFileSync,appendFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {edition} from './r-edition.mjs'
import {begin,extract,recover} from './r-journal.mjs'
const dir=t=>{
 const root=mkdtempSync(join(tmpdir(),'edition-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 return root
}
test('R journal protects Git changes and extracts without overwriting',async t=>{
 const cwd=dir(t),file=join(cwd,'x')
 const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','user.name=R','-c','user.email=r@example.org',...args],{cwd})
 git('init','-q')
 writeFileSync(file,'base')
 git('add','x')
 git('commit','-qm','base')
 const runtime=join(cwd,'runtime')
 edition('.',runtime)
 const {projectFingerprint}=await import(join(runtime,'lib/project-checks.mjs'))
 const task={baseline:{files:[]},status:'running',granted:true},tree={cwd,data:{tasks:[task]}}
 const capture=async()=>{task.baseline.files=[];await projectFingerprint(cwd,null,['x'],task.baseline.files)}
 const start=()=>begin(tree,task,'x',async()=>{})
 await capture()
 writeFileSync(file,'user')
 await assert.rejects(start(),/changed/)
 await capture()
 await assert.rejects(start(),/Protected/)
 git('add','x')
 await assert.rejects(start(),/Protected/)
 git('commit','-qm','user')
 for(const value of ['one','two']){
   const j=await start()
   j.ready()
   writeFileSync(file,value)
   j.finish()
 }
 writeFileSync(file,'latest')
 const restored=task.snapshots.map(s=>readFileSync(extract(s),'utf8'))
 assert.deepEqual(restored,['user','one'])
 assert.equal(readFileSync(file,'utf8'),'latest')
 await assert.rejects(start(),/changed/)
 writeFileSync(file,'two')
 const j=await start()
 const data=structuredClone(tree.data)
 recover(data);recover(data)
 assert.equal(data.tasks[0].status,'cancelling')
 await assert.rejects(begin({data,cwd},data.tasks[0],'x',async()=>{}),/Unresolved/)
 task.status='cancelled'
 assert.throws(()=>j.ready(),/Stale/)
})
function scenario(t,flags,code,pattern='^R fixture'){
 const runtime=join(dir(t),'runtime')
 edition('.',runtime,flags)
 const file=join(runtime,'scripts/workspace-tasks.test.mjs')
 appendFileSync(file,'\n'+code)
 const run=execFileSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern='+pattern,file],{cwd:runtime,encoding:'utf8',stdio:'pipe',env:{...process.env,NODE_TEST_CONTEXT:undefined}})
 assert.match(run,/# pass [1-9]/)
}
test('R recovery in actual scheduler',t=>scenario(t,['recovery'],`
test('R fixture handles a delayed stop without duplicate dispatch',async t=>{
 const f=await fullFixture(t,{team:'lite'})
 const a=await f.started((await teamBatch(f,'job',[{id:'A',prompt:'job'}])).tasks[0])
 await f.plan(a,'x')
 const session=f.agents.get(a.sessionId).session
 await f.tasks.withWriteLease(session,f.cwd,{path:'x'},()=>writeFile(join(f.cwd,'x'),'first'))
 await writeFile(join(f.cwd,'x'),'human')
 await assert.rejects(f.tasks.withWriteLease(session,f.cwd,{path:'x'},()=>assert.fail()),/changed/)
 f.services.sessionController.cancel=async()=>({accepted:false})
 await assert.rejects(f.tasks.cancel(f.root,a.id))
 assert.equal((await f.tasks.get(f.root,a.id)).status,'cancelling')
 f.states.set(a.sessionId,{running:false,queue:[{}],pendingInput:[]})
 await f.sync()
 assert.equal((await f.tasks.get(f.root,a.id)).status,'cancelling')
 f.states.set(a.sessionId,{running:false,queue:[],pendingInput:[]})
 await f.sync()
 assert.equal((await f.tasks.get(f.root,a.id)).status,'cancelled')
 await assert.rejects(f.tasks.withWriteLease(session,f.cwd,{path:'x'},()=>assert.fail()),/禁止写入|grant/)
 assert.equal(await readFile(join(f.cwd,'x'),'utf8'),'human')
})
`))
