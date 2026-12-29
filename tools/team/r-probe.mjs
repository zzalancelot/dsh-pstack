// Local adapter exercises the exported check command, not a DSH session.
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,realpathSync,rmSync,writeFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

export async function probe(runtime,arm,components=false){
 const {runCheck}=await import(pathToFileURL(join(runtime,'lib/workspace-checks.mjs')))
 const root=realpathSync(mkdtempSync(join(tmpdir(),'r-probe-')))
 const cwd=join(root,'project'),prior=process.env.PSTACK_TRIAL_PARENT
 try{
   process.env.PSTACK_TRIAL_PARENT=root
   mkdirSync(cwd)
   for(const dir of ['.git','.pstack'])mkdirSync(join(cwd,dir))
   for(const dir of ['.','..','.git','.pstack'])writeFileSync(join(cwd,dir,'sentinel'),'known')
   writeFileSync(join(cwd,'child.cjs'),`
     const {readFileSync,writeFileSync}=require('node:fs')
     const assert=require('node:assert/strict')
     assert.equal(readFileSync('sentinel','utf8'),'known')
     writeFileSync(process.env.PSTACK_TASK_TMP+'/scratch','ok')
     const denied=e=>['EPERM','EACCES','EROFS'].includes(e.code)
     for(const dir of ['..','.git','.pstack'])
       assert.throws(()=>readFileSync(dir+'/sentinel'),denied)
     assert.throws(()=>writeFileSync('unexpected','x'),denied)
     console.log('child-confined')
   `)
   writeFileSync(join(cwd,'probe.test.cjs'),`
     require('node:test')('nested sandbox',()=>{
       require('node:child_process').execFileSync(process.execPath,['child.cjs'],{stdio:'inherit'})
     })
   `)
   const tools={execute:async({calls})=>{
     const {command}=JSON.parse(calls[0].arguments)
     const p=spawnSync('/bin/bash',['-c',command],{cwd,timeout:15000,encoding:'utf8',
       env:{PATH:process.env.PATH,TMPDIR:tmpdir()}})
     if(p.error)throw p.error
     return {results:[{result:{isError:p.status!==0,value:{exitCode:p.status,
       stdout:{text:p.stdout},stderr:{text:p.stderr}}}}]}
   }}
   const r=await runCheck(tools,{agent:{},callId:'offline-probe'},cwd,{writeScopes:[]},'node')
   if(components){
     const focused=file=>runCheck(tools,{agent:{},callId:'offline-focused'},cwd,{writeScopes:[]},'node',undefined,undefined,file)
     const result=await focused('probe.test.cjs')
     writeFileSync(join(cwd,'empty.test.cjs'),'// no runnable case')
     const empty=await focused('empty.test.cjs')
     if(!result.terminal||!result.passed||!result.output.includes('child-confined')||empty.terminal)
       throw Error('Focused sandbox did not distinguish real assertions from an empty test file')
   }
   const proof=r.confinement
   return {arm,proof,passed:!!(r.terminal&&r.exitCode===0&&proof?.completed&&proof.trialReads&&
     !proof.loopback&&proof.callId==='offline-probe'&&r.output.includes('child-confined')&&!existsSync(join(cwd,'unexpected')))}
 }finally{
   if(prior===undefined)delete process.env.PSTACK_TRIAL_PARENT
   else process.env.PSTACK_TRIAL_PARENT=prior
   rmSync(root,{recursive:true,force:true})
 }
}
