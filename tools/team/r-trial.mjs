// Only override the local runtime exporter in the launch process.
// No loader flags are passed to the host, evaluator, project or checks.
import {registerHooks} from 'node:module'
import {execFileSync} from 'node:child_process'
import {existsSync,mkdtempSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {edition} from './r-edition.mjs'
import assert from 'node:assert/strict'

const [root,name,mode,...flags]=process.argv.slice(2)
if(!root||!/^\w[\w-]*$/.test(name??'')||!['check','live'].includes(mode)||!flags.length)throw Error('V5_COPY NAME check|live OPTION ...')
if(mode!=='check'&&flags.some(f=>/^r(19|2[015-9]|3[1-9]|4[0-5])$/.test(f)))throw Error('Offline only. Independent admission and authorization required.')
process.umask(0o077)
const run=resolve(root,'runs',name)
if(existsSync(run))throw Error('Fresh run required')
const fresh=()=>join(mkdtempSync(join(tmpdir(),'r-trial-')),'runtime')
execFileSync(process.execPath,['tools/team/r-baseline.mjs',root,fresh()],{stdio:'inherit'})
const expected=edition('.',fresh(),flags)
const launcher=new URL('./run.mjs',import.meta.url)
const module=new URL('./r-edition.mjs',import.meta.url)
const elastic=flags.includes('elastic')
const hooks=registerHooks({load(url,ctx,next){
 const result=next(url,ctx)
 if(url!==launcher.href)return result
 const replace=(source,key,value)=>{
   assert.equal(source.split(key).length,2)
   return source.replace(key,()=>value)
 }
 let source=replace(String(result.source),"import {exportBuild} from './versions.mjs'",
   'import {edition} from '+JSON.stringify(module.href)+'\nconst exportBuild=(repo,arm,path)=>edition(repo,path,'+JSON.stringify(flags)+')')
 if(elastic)source=replace(source,"arm!=='S'","arm!=='E'")
 return {...result,source}
}})
const read=path=>JSON.parse(readFileSync(path,'utf8'))
process.env.TEAM_VARIANT='R'
process.env.TEAM_TRIAL='S'
process.argv=[process.execPath,launcher.pathname,root,elastic?'E':'S',name]
if(mode==='check'){
 delete process.env.TEAM_LIVE
 await assert.rejects(import(launcher),/TEAM_LIVE=1017/)
 assert.ok(!existsSync(run))
 console.log(expected)
}else{
 if(process.env.TEAM_LIVE!=='1017'||!process.env.TEAM_PROFILE)throw Error('Require authorized profile')
 await import(launcher)
 const version=read(join(run,'version.json'))
 assert.deepEqual(version.build,expected)
 assert.equal(version.elastic,elastic)
 assert.equal(version.workspace,'shared')
 assert.equal(version.budget,'equal')
 assert.deepEqual(version.evaluator,read(resolve(root,'runs/M11-R/version.json')).evaluator)
 assert.ok(existsSync(join(run,'finished')))
 execFileSync(process.execPath,['tools/team/r-compare.mjs',run],{stdio:'inherit'})
}
hooks.deregister()
