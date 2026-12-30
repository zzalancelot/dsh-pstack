import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {isolatedCheck} from './r458.mjs'
import {validate} from './r458-runner.mjs'

test('arbitrary shell, altered sandbox and alternate mounts never reach the supervisor',()=>{
 const project='/private/tmp/fixture/project'
 const args=['--ro-bind','/','/','--dev','/dev','--unshare-pid','--proc','/proc','--die-with-parent','--','bash','-c']
 for(const cmd of ['node --test','pstack-check-123456 && node --test','pstack-check-123456; bash','true'])
   assert.throws(()=>validate(project,[...args,cmd]))
 assert.throws(()=>validate(project,[...args.slice(0,9),'--bind','/','/',...args.slice(9),'pstack-check-123456 node --test']))
})

test('real sibling runner denies project changes, control reads, network and records failures',
 {skip:process.platform!=='darwin'||process.env.R458_LOCAL!=='1'},async t=>{
 const root=fs.mkdtempSync('/private/tmp/guard458-'),cwd=join(root,'project')
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 fs.mkdirSync(cwd)
 for(const sub of ['.git','.pstack']){
   fs.mkdirSync(join(cwd,sub))
   fs.writeFileSync(join(cwd,sub,'sentinel'),'protected')
 }
 fs.writeFileSync(join(cwd,'index.mjs'),'original')
 fs.writeFileSync(join(root,'sentinel'),'private')
 const file=join(cwd,'guard.test.mjs')
 const run=(ms=5000)=>isolatedCheck(cwd,new AbortController().signal,ms)
 fs.writeFileSync(file,`import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {connect} from 'node:net'
import {once} from 'node:events'
const denied=e=>['EACCES','EPERM'].includes(e.code)
assert.equal(readFileSync('index.mjs','utf8'),'original')
for(const path of ['.git/sentinel','.pstack/sentinel','../sentinel'])assert.throws(()=>readFileSync(path),denied,path)
for(const path of ['index.mjs','new.txt','../sentinel'])assert.throws(()=>writeFileSync(path,'changed'),denied)
const [err]=await once(connect(9,'127.0.0.1'),'error')
assert.equal(err.code,'EPERM')`)
 const ok=await run()
 assert.equal(ok.code,0,ok.stderr+ok.stdout)
 assert.match(ok.stdout,/guard.test.mjs/)
 fs.writeFileSync(file,'throw Error("real test failure")')
 assert.notEqual((await run()).code,0)
 fs.writeFileSync(file,'setInterval(()=>{},1000)')
 await assert.rejects(run(300))
 assert.equal(fs.readFileSync(join(cwd,'index.mjs'),'utf8'),'original')
})
