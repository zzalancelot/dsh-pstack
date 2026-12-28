import {execFileSync} from 'node:child_process'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
export const builds={R:'81259ef',B:'8504c12',B2:'ebcdb9b',B3:'ea4f8d8'}
export function exportBuild(repo,arm,path){
  if(!Object.hasOwn(builds,arm))throw Error('Unknown revision')
  const git=(...args)=>execFileSync('git',args,{cwd:repo,maxBuffer:128*1024*1024})
  const commit=git('rev-parse',builds[arm]+'^{commit}').toString().trim()
  mkdirSync(path,{mode:0o700})
  const archive=git('archive',commit)
  execFileSync('tar',['-xf','-','-C',path],{input:archive})
  const overlay={}
  if(arm==='R')for(const file of ['lib/check-seatbelt.mjs','lib/workspace-checks.mjs']){
    const bytes=git('show','8504c12:'+file)
    writeFileSync(join(path,file),bytes)
    overlay[file]=createHash('sha256').update(bytes).digest('hex')
  }
  for(const file of ['lib/check-seatbelt.mjs','lib/workspace-checks.mjs'])
    if(!readFileSync(join(path,file),'utf8').includes('trialReads'))throw Error('Missing trial guard')
  return {commit,overlay,sha256:createHash('sha256').update(archive).digest('hex')}
}
