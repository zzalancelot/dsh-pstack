import {edition} from './r-edition.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import cp from 'node:child_process'
import {syncBuiltinESMExports} from 'node:module'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('R31 explicit export receipt electron='+!!process.versions.electron,async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'proof-')),runtime=join(cwd,'runtime')
 t.after(()=>rmSync(cwd,{recursive:true,force:true}))
 edition('.',runtime,[process.env.TEAM_R_STAGE?.startsWith('r3')?process.env.TEAM_R_STAGE:'r31'])
 const {checkContract}=await import(join(runtime,'lib/r-contract.mjs'))
 const file='sample.mjs',write=s=>writeFileSync(join(cwd,file),s)
 const run=()=>checkContract(cwd,{contract:{module:'quote',files:{}}},file)
 write('export const other=1')
 assert.match(run(),/Missing named export/)
 write('throw Error();export const quote=2')
 assert.equal(run(),undefined)
 const spawn=cp.spawnSync
 t.after(()=>{cp.spawnSync=spawn;syncBuiltinESMExports()})
 for(const change of [()=>'',s=>s+'x',s=>s.replace('quote','wrong'),s=>s.replace(file,'other'),s=>{write('export const quote=3');return s}]){
   cp.spawnSync=(cmd,args,opts)=>{
     assert.equal(opts.env.ELECTRON_RUN_AS_NODE,'1')
     const r=spawn(cmd,args,opts)
     return {...r,stdout:change(r.stdout.toString())}
   }
   syncBuiltinESMExports()
   assert.match(run(),/receipt/)
 }
})