import {builds,exportBuild} from './versions.mjs'
import {mkdtempSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
test('export pinned implementations without checking out branches',t=>{
 const base=mkdtempSync(join(tmpdir(),'pstack-build-'))
 t.after(()=>rmSync(base,{recursive:true,force:true}))
 for(const [arm,hash] of Object.entries(builds)){
   const path=join(base,arm),build=exportBuild('.',arm,path)
   assert.ok(build.commit.startsWith(hash))
   assert.equal(Object.keys(build.overlay).length,arm==='R'?2:0)
   assert.equal(existsSync(join(path,'.git')),false)
   assert.equal(existsSync(join(path,'lib/verification-map.mjs')),arm==='B3')
 }
})
