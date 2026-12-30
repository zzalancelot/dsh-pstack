import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,appendFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {edition} from './r-edition.mjs'

// Use the pinned host's real coordinator fixture without changing its sources.
export function hostCases(stage,count,source,flags=[]){
 for(const elastic of [false,true])test(stage+' exported host elastic='+elastic,t=>{
   const dir=mkdtempSync(join(tmpdir(),stage+'-'))
   t.after(()=>rmSync(dir,{recursive:true,force:true}))
   const cwd=join(dir,'runtime')
   const selected=process.env.TEAM_R_STAGE
   const target=Number(selected?.slice(1))>=Number(stage.slice(1))?selected:stage
   edition('.',cwd,[target,...flags,...elastic?['elastic']:[]])
   const file=join(cwd,'scripts/workspace-tasks.test.mjs')
   appendFileSync(file,'\nconst savedR=async f=>JSON.parse(await readFile(join(f.cwd,".pstack/workspace-tasks/root.json")))\n'+source)
   try{
     const log=execFileSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern=^'+stage+' ',file],
       {cwd,encoding:'utf8',env:{...process.env,NODE_TEST_CONTEXT:undefined}})
     assert.equal(Number(log.match(/# pass (\d+)/)?.[1]),count)
   }catch(e){throw Error(e.stdout||e.message)}
 })
}
