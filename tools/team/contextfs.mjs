// Optional Linux experiment. Never route a shared DSH daemon by session label alone.
import {spawn,execFileSync} from 'node:child_process'
import {accessSync,constants,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,rmdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const run=(file,...args)=>execFileSync(file,args,{encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']}).trim()
const parent=resolve(process.env.TEAM_CGROUP??'/sys/fs/cgroup')
export function probe(){
  const missing=[]
  if(process.platform!=='linux')missing.push('Linux')
  for(const path of ['/dev/fuse',parent+'/cgroup.controllers'])if(!existsSync(path))missing.push(path)
  try{accessSync(parent,constants.W_OK)}catch{missing.push('writable delegated cgroup v2 parent')}
  for(const bin of ['agentvfs','agentvfs-ctl','fusermount3','mountpoint','bash']){
    try{run('which',bin)}catch{missing.push(bin)}
  }
  return {platform:process.platform,missing,ready:!missing.length}
}
export class ContextFS {
  constructor(base,group){
    this.group=group
    this.mount=join(base,'mount')
    this.sock=join(base,'control.sock')
  }
  ctl(...args){return run('agentvfs-ctl','--sock',this.sock,...args)}
  create(branch,id){
    const path=join(this.group,branch)
    mkdirSync(path)
    this.ctl('branch','create',branch)
    this.ctl('session','register','--cgroup',path,'--id',String(id),'--branch',branch)
  }
  session(branch,...command){
    if(!/^worker[12]$/.test(branch))throw Error('Unknown session')
    return run('bash','-ec','echo "$BASHPID" > "$1/cgroup.procs"; cd "$2"; shift 2; exec "$@"',
      'session',join(this.group,branch),this.mount,...command)
  }
  checkpoint(branch,name){this.ctl('checkpoint',name,'--branch',branch)}
  restore(branch,name){this.ctl('rollback',name,'--branch',branch)}
  merge(branch){this.ctl('branch','merge',branch,'--into','main')}
  discard(branch){
    const group=join(this.group,branch)
    this.ctl('session','unregister','--cgroup',group)
    this.ctl('branch','delete',branch)
    rmdirSync(group)
  }
}
const mounted=p=>{try{run('mountpoint','-q',p);return true}catch{return false}}
export async function experiment(){
  if(!probe().ready)throw Error('ContextFS prerequisites missing')
  const root=mkdtempSync(join(tmpdir(),'pstack-cfs-')),group=join(parent,'pstack-'+process.pid)
  const fs=new ContextFS(root,group),src=join(root,'source')
  mkdirSync(src);mkdirSync(fs.mount);mkdirSync(group)
  writeFileSync(join(src,'marker'),'base')
  const daemon=spawn('agentvfs',['--source',src,'--mountpoint',fs.mount,'--store',join(root,'store'),'--control-sock',fs.sock,'-f','-s'],{stdio:'inherit'})
  const branches=['worker1','worker2']
  const failures=[]
  try{
    for(let i=0;i<100&&!mounted(fs.mount)&&daemon.exitCode===null;i++)await wait(100)
    assert.ok(mounted(fs.mount)&&existsSync(fs.sock),'mount and control socket required')
    fs.ctl('checkpoint','seed')
    for(const [i,b] of branches.entries()){
      fs.create(b,i+1)
      fs.checkpoint(b,b+'-clean')
      fs.session(b,'node','-e',"require('node:fs').writeFileSync('marker',process.argv[1])",b)
    }
    for(const b of branches)assert.equal(fs.session(b,'cat','marker'),b)
    assert.equal(readFileSync(join(fs.mount,'marker'),'utf8'),'base')
    for(const b of branches){
      fs.restore(b,b+'-clean')
      assert.equal(fs.session(b,'cat','marker'),'base')
      fs.session(b,'touch',b)
      fs.checkpoint(b,b+'-output')
    }
    for(const [i,b] of branches.entries()){
      fs.session(b,'test','!', '-e',branches[1-i])
      fs.merge(b)
      assert.ok(existsSync(join(fs.mount,b)))
    }
    assert.equal(readFileSync(join(src,'marker'),'utf8'),'base')
  }finally{
    for(const b of branches)if(existsSync(join(group,b)))try{fs.discard(b)}catch{failures.push(b)}
    if(mounted(fs.mount))try{run('fusermount3','-u',fs.mount)}catch{failures.push('unmount')}
    if(daemon.exitCode===null)daemon.kill()
    for(let i=0;i<30&&daemon.exitCode===null&&!daemon.signalCode;i++)await wait(100)
    if(!mounted(fs.mount)&&(daemon.exitCode!==null||daemon.signalCode))rmSync(root,{recursive:true,force:true})
    else failures.push('inspect '+root)
    try{rmdirSync(group)}catch{failures.push('inspect '+group)}
    if(failures.length)throw Error('Incomplete cleanup '+failures.join(', '))
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const status=probe()
  console.log(JSON.stringify(status))
  if(!status.ready)process.exitCode=77
  else if(process.argv[2]==='--run'){await experiment();console.log('Linux branch and cleanup checks passed')}
}
