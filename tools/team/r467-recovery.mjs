import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync,readFileSync,renameSync,unlinkSync,mkdtempSync,realpathSync,readdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {isolatedCheck} from './r458.mjs'
const [build,out,mode]=process.argv.slice(2)
const versions=await import(pathToFileURL(resolve(build,'lib/r46-version.mjs')))
const {stamp,archive,recoverCopy}=versions
const root=realpathSync(mkdtempSync(join(out,'case-'))),cwd=join(root,'project')
mkdirSync(cwd);mkdirSync(join(cwd,'lib'))
const sources={
 'package.json':'{"type":"module"}',
 'lib/math.mjs':'export const size=a=>a.length,total=a=>a.reduce((s,n)=>s+n,0)',
 'counter.mjs':"export {size as count,total as sum} from './lib/math.mjs'",
 'index.mjs':"export * from './counter.mjs'",
 'combined.test.mjs':`import assert from 'node:assert/strict'
import * as api from './index.mjs'
import * as direct from './counter.mjs'
for(const mod of [api,direct]){
 assert.equal(mod.count([3,5]),2)
 assert.equal(mod.sum([-6,2]),-4)
 assert.equal(mod.sum([]),0)
}`}
for(const [f,s] of Object.entries(sources))writeFileSync(join(cwd,f),s)
const tree={cwd,data:{tasks:[]}},task={id:'unit',goalId:'integration',revision:1,writeScopes:['index.mjs','combined.test.mjs']}
const run=path=>isolatedCheck(path,new AbortController().signal,8000)
const original=await run(cwd)
assert.equal(original.code,0)
const check={id:'through-entry',version:await stamp(tree,task)}
archive(tree,task,check)
writeFileSync(join(root,'task.json'),JSON.stringify(task))
unlinkSync(join(cwd,'counter.mjs'))
renameSync(join(cwd,'.pstack'),join(root,'.pstack'))
renameSync(cwd,join(root,'retired'))
const saved=JSON.parse(readFileSync(join(root,'task.json')))
if(mode!=='legacy'){
 const {replay}=await import('./r467-verify.mjs')
 const report=await replay(versions,root,saved,check.id)
 assert.equal(report.kind,'replayed')
 assert.equal(report.currentAcceptance,false)
 writeFileSync(join(root,'replay.json'),JSON.stringify(report))
}
const copy=realpathSync(recoverCopy(root,saved,check.id))
const result=await run(copy)
const missing=/ERR_MODULE_NOT_FOUND/.test(result.stdout+result.stderr)
console.log(JSON.stringify({root,command:'node --test',before:original.code,after:result.code,missing,files:readdirSync(copy,{recursive:true}),snapshot:check.snapshot,version:check.version},null,2))
if(mode==='legacy')assert.ok(result.code!==0&&missing)
else assert.equal(result.code,0)
