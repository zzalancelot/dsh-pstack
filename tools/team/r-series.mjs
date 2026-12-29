import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {existsSync,openSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
const [root,prefix,mode]=process.argv.slice(2)
if(!root||!/^\w[\w-]*$/.test(prefix??'')||!['check','live'].includes(mode))throw Error('V5_COPY PREFIX check|live')
const names=[1,2,3].map(i=>prefix+'-'+i)
const dirs=names.map(n=>join(resolve(root),'runs',n))
if(dirs.some(existsSync))throw Error('Fresh series required')
process.umask(0o077)
const run=(file,args,options={})=>execFileSync(process.execPath,['tools/team/'+file+'.mjs',...args],{stdio:'inherit',...options})
const verify=names=>run('r-baseline',[root,join(mkdtempSync(join(tmpdir(),'r-check-')),'runtime'),...names])
verify([])
if(mode==='live'){
 if(!process.env.TEAM_PROFILE||process.env.TEAM_LIVE!=='1017')throw Error('Require authorized live profile')
 for(const [i,name] of names.entries()){
   console.log(name,new Date().toISOString())
   const fd=openSync(join(root,'runs',name+'.log'),'wx')
   try{run('run',[root,'S',name],{stdio:['ignore',fd,fd],env:{...process.env,TEAM_VARIANT:'R',TEAM_TRIAL:'S',TEAM_ORDER:String(i+1)}})}
   catch(error){if(!existsSync(join(dirs[i],'finished')))throw error}
   verify([name])
 }
 run('m11-audit',dirs)
}
