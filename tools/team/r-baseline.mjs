import {createHash} from 'node:crypto'
import {readFileSync,readdirSync,lstatSync,readlinkSync} from 'node:fs'
import {join,resolve,basename} from 'node:path'
import {execFileSync} from 'node:child_process'
import {exportBuild} from './versions.mjs'
import assert from 'node:assert/strict'
process.umask(0o077)
const [base,destination,...names]=process.argv.slice(2)
if(!base||!destination)throw Error('Use V5_COPY fresh-directory [finished-run ...]')
const read=p=>readFileSync(p,'utf8')
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
const run=name=>join(base,'runs',name)
const original=run('M11-R')
const v=JSON.parse(read(join(original,'version.json')))
assert.equal(v.build.commit,'81259efd5dd77d9f82b2809bed09a6c2d2253078')
assert.equal(v.build.sha256,'49c2fd8afa332660881601d2d92d2213c7cbe235c979a8448946461a3f845ff7')
assert.equal(v.node,process.version)
assert.equal(hash(process.env.DSH_CLI||'/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'),v.cli)
for(const [path,digest] of Object.entries(v.evaluator))assert.equal(hash(join(base,path)),digest)
for(const [path,digest] of Object.entries(v.source))if(path.startsWith('tools/'))assert.equal(hash(path),digest,path)
assert.deepEqual(exportBuild('.', 'R',resolve(destination)),v.build)
function files(root){
 return readdirSync(root,{recursive:true}).sort().flatMap(p=>{
   const path=join(root,p),stat=lstatSync(path)
   return stat.isDirectory()?[]:[[p,stat.mode&0o111,stat.isSymbolicLink()?readlinkSync(path):hash(path)]]
 })
}
const expected=files(destination)
const profile=process.env.TEAM_PROFILE
for(const dir of [original,...names.map(run)]){
 const meta=JSON.parse(read(join(dir,'version.json')))
 for(const k of ['variant','build','arm','budget','trial','business','owner','workspace','elastic','model','cli','mode','automatic','evaluator','node'])assert.deepEqual(meta[k],v[k],k)
 assert.ok(JSON.stringify(files(join(dir,'runtime')))===JSON.stringify(expected),'Runtime mismatch')
 const cfg=join(dir,'private/profiles',basename(profile||'codex-pstack-a'))
 const yaml=read(join(cfg,'cordis.patch.yml'))
 for(const line of ['defaultTaskMode: full','persistentTeam: standard','teamElastic: false','teamGovernance: true','teamMaxWorkers: 4','teamModels: 4','teamWriters: 3','teamChecks: 2'])assert.ok(yaml.includes(line))
 if(profile){
   assert.equal(hash(join(profile,'cordis.yml')),hash(join(cfg,'cordis.yml')))
   const source=read(join(profile,'cordis.patch.yml')).replace(/name: ['"][^'"]*\/(?:join-work|coord-observer)\.mjs['"]/,()=>"name: '"+resolve('tools/team/observer.mjs')+"'")
   assert.ok(source.replace('defaultTaskMode: full','defaultTaskMode: full\n    persistentTeam: standard\n    teamElastic: false\n    teamGovernance: true\n    teamMaxWorkers: 4\n    teamModels: 4\n    teamWriters: 3\n    teamChecks: 2')===yaml,'Profile mismatch')
 }
 console.log(basename(dir),expected.length,'runtime files verified')
}
execFileSync(process.execPath,['--check',resolve(destination,'lib/bootstrap.mjs')])
