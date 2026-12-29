// Installed only in an experimental R export. The coordinator lock serializes
// revocation with lease admission. A dispatched write may still settle later.
import {execFileSync} from 'node:child_process'
import {chmodSync,lstatSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {randomUUID} from 'node:crypto'
import * as journal from './r-journal.mjs'

const terminal=t=>['cancelled','completed','failed'].includes(t.status)
const key=file=>file.normalize('NFC').toLowerCase()
const same=(a,b)=>key(a)===key(b)
const link=(goal,task)=>JSON.stringify([goal.teamId,goal.id,task.revision,task.id])
const stamp=path=>{
  const s=lstatSync(path,{bigint:true,throwIfNoEntry:false})
  return s?[s.dev,s.ino,s.ctimeNs,s.mtimeNs].join('/'):null
}

// Compare the exact index entry, including mode, hidden and unmerged states.
// Never stage, reset or check out a file. Reject nested repositories.
function index(root,file,initial=false){
  let dir=root
  for(const part of file.split('/').slice(0,-1)){
    dir=join(dir,part)
    if(lstatSync(join(dir,'.git'),{throwIfNoEntry:false}))throw Error('nested-index')
  }
  const dot=lstatSync(join(root,'.git'),{throwIfNoEntry:false})
  if(!dot){
    for(let parent=dirname(root);;parent=dirname(parent)){
      if(lstatSync(join(parent,'.git'),{throwIfNoEntry:false}))throw Error('parent-index')
      if(parent===dirname(parent))break
    }
    return 'plain'
  }
  if(!dot.isDirectory()&&!dot.isFile())throw Error('unsafe-index')
  const git=(...args)=>execFileSync('git',['--literal-pathspecs','-c','core.fsmonitor=false',...args],{
    cwd:root,timeout:3000,encoding:'utf8',stdio:'pipe',
    env:{PATH:process.env.PATH,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_OPTIONAL_LOCKS:'0'}})
  const entry=git('ls-files','-v','--stage','-z','--',file)
  if(entry && (!/^H 100(644|755) [0-9a-f]+ 0\t/.test(entry)||entry.split('\0').length!==2))throw Error('unsafe-index')
  if(git('diff','--cached','--no-ext-diff','--name-only','-z','--',file))throw Error('staged')
  if(initial && entry && git('diff','--no-ext-diff','--name-only','-z','--',file))throw Error('dirty')
  return 'git:'+entry
}

export function authorize(tree,task,file,peers=[]){
  const goal=tree.data.goals?.find(g=>g.id===task.goalId)
  if(goal?.teamId&&(goal.withdrawal||goal.status==='cancelled'||goal.revision!==task.revision||goal.teamId!==tree.data.team?.id))
    throw Error('Stale requirement')
  for(const other of [tree,...peers]){
    for(const g of other.data.goals??[]){
      const w=g.withdrawal
      if(w && [...w.removed,...w.reserved].some(p=>same(p,file)))throw Error('Withdrawn output')
    }
    if(other.data.tasks.some(t=>t.pendingWrite&&same(t.pendingWrite.file,file)))throw Error('Unconfirmed write')
  }
  if(!goal?.teamId)return
  // Restoration closes this chain. A later independent grant starts from
  // the restored baseline, never the withdrawn after-image.
  const restored=new Set(tree.data.goals.filter(g=>g.withdrawal?.restored.includes(file)).map(g=>g.id))
  const prior=tree.data.tasks.filter(t=>!restored.has(t.goalId)).flatMap(t=>t.snapshots??[])
    .filter(s=>s.file===file).sort((a,b)=>b.seq-a.seq)[0]
  const git=index(tree.cwd,file,!prior)
  if(prior && (prior.index!==git||prior.stamp!==stamp(join(tree.cwd,file))))throw Error('Changed since journal')
  const binding={owner:link(goal,task),index:git}
  return {
    binding,
    ready(){
      if(goal.withdrawal||link(goal,task)!==binding.owner||index(tree.cwd,file)!==git)throw Error('Stale dispatch')
    },
    seal(entry){
      entry.stamp=stamp(join(tree.cwd,file))
      if(!entry.stamp||entry.index!==index(tree.cwd,file))throw Error('Index changed during write')
    }
  }
}
// On restart an intent persisted before stopTasks must fence every old instance.
export function fence(data){
  for(const g of data.goals??[]){
    if(!g.withdrawal)continue
    g.status='cancelled'
    delete g.productVerdict
    for(const t of data.tasks)if(t.goalId===g.id){
      if(!terminal(t))t.status=!t.sessionId&&!t.pendingWrite&&['parked','queued'].includes(t.status)?'cancelled':'cancelling'
      delete t.pauseRequested
      delete t.outputVersion
      delete t.verdict
      delete t.report
      delete t.reportError
      delete t.pendingReport
      if(terminal(t)){
        t.status='cancelled'
        delete t.granted
      }
    }
  }
}

export async function revoke(tree,goal,args,save,stopTasks){
  if(!goal.teamId||goal.teamId!==tree.data.team?.id||args.goalId!==goal.id||
     args.revision!==goal.revision||args.taskId!==undefined||args.taskIds!==undefined)
    throw Error('Exact team goalId and revision required')
  if(goal.withdrawal){
    if(goal.withdrawal.goalId!==goal.id||goal.withdrawal.teamId!==goal.teamId||
       goal.withdrawal.revision!==goal.revision||goal.withdrawal.requestId!==goal.requestId)
      throw Error('Stale withdrawal')
    return
  }
  if(!goal.journaled)throw Error('Untracked legacy requirement. Manual review required')
  const tasks=tree.data.tasks.filter(t=>t.goalId===goal.id)
  const active=tasks.filter(t=>!terminal(t))
  for(const task of active)task.withdrawing=true
  const reserved=new Set(tasks.flatMap(t=>[...t.snapshots??[],...t.pendingWrite?[t.pendingWrite]:[]].map(s=>s.file)))
  goal.withdrawal={teamId:goal.teamId,goalId:goal.id,revision:goal.revision,requestId:goal.requestId,
    state:'pending',removed:[],restored:[],reserved:[...reserved],unresolved:['stopping']}
  for(const a of goal.approvals)if(a.status==='pending')a.status='cancelled'
  goal.status='cancelled'
  delete goal.productVerdict
  // Keep the original queued/parked states until stopTasks classifies them.
  await save(tree)
  try{await stopTasks(tree,active)}
  catch(error){
    // A rejected cancel stays fenced. Storage errors must propagate.
    if(!active.some(t=>t.status==='cancelling'&&t.error))throw error
  }
  fence(tree.data)
  await save(tree)
}

function undo(tree,goal,tasks,peers,file){
  const path=join(tree.cwd,file)
  const chain=tasks.flatMap(t=>(t.snapshots??[]).filter(s=>s.file===file).map(s=>({s,t})))
    .sort((a,b)=>a.s.seq-b.s.seq)
  const first=chain[0]?.s,last=chain.at(-1)?.s
  if(!first||!last?.after||!last.stamp)throw Error('unconfirmed')
  for(const [i,{s,t}] of chain.entries()){
    const previous=chain[i-1]?.s
    if(!Number.isSafeInteger(s.seq)||s.owner!==link(goal,t)||s.index!==first.index||
       previous&&(previous.seq>=s.seq||previous.after!==s.before))throw Error('ownership')
  }
  for(const t of [...tree.data.tasks,...peers]){
    if(t.pendingWrite&&same(file,t.pendingWrite.file))throw Error('pending-write')
    if(tasks.includes(t))continue
    if(t.snapshots?.some(s=>same(s.file,file))||t.outputVersion&&same(t.outputVersion.file,file)||
        !terminal(t)&&[...t.writeScopes??[],...t.readFiles??[],t.outputFile].some(p=>p&&
          (same(p,file)||key(file).startsWith(key(p)+'/'))))throw Error('shared')
  }
  const verify=()=>{
    if(journal.inspect(tree.cwd,file).digest!==last.after||stamp(path)!==last.stamp)throw Error('external-change')
    if(index(tree.cwd,file)!==last.index)throw Error('index-change')
  }
  verify()
  if(first.before===null){
    unlinkSync(path)
    return 'removed'
  }
  if(!first.backup||!first.mode||(first.mode&0o7000))throw Error('backup')
  const bytes=readFileSync(join(first.backup,'before'))
  const tmp=file+'.restore-'+randomUUID()
  const dest=join(tree.cwd,tmp)
  writeFileSync(dest,bytes,{flag:'wx',mode:0o600})
  try{
    chmodSync(dest,first.mode&0o777)
    if(journal.inspect(tree.cwd,tmp).digest!==first.before)throw Error('backup')
    verify()
    renameSync(dest,path)
  }finally{
    if(lstatSync(dest,{throwIfNoEntry:false}))unlinkSync(dest)
  }
  return 'restored'
}

export async function settle(tree,goal,peers,stateOf,busy){
  const w=goal.withdrawal
  if(!w||w.state==='withdrawn')return
  const group=tree.data.tasks.filter(t=>t.goalId===goal.id)
  const pending=reason=>{w.unresolved=[reason]}
  if(!goal.journaled||!group.length||goal.teamId!==w.teamId||goal.requestId!==w.requestId||w.teamId!==tree.data.team?.id||w.goalId!==goal.id||w.revision!==goal.revision)return pending('identity')
  if(group.some(t=>!terminal(t)||busy(t)))return pending('stopping')
  if(group.some(t=>t.pendingWrite))return pending('pending-write')
  if(group.some(t=>t.snapshots?.some(s=>![...w.reserved,...w.removed,...w.restored].includes(s.file))))return pending('untracked-write')
  for(const id of new Set(group.map(t=>t.sessionId).filter(Boolean))){
    const state=await stateOf(id).catch(()=>null)
    if(state?.running!==false||state.queue?.length||state.pendingInput?.length)return pending('unconfirmed-stop')
  }
  if(group.some(t=>busy(t)||t.pendingWrite||!terminal(t)))return pending('stopping')
  w.unresolved=[]
  for(const file of [...w.reserved]){
    try{
      const action=undo(tree,goal,group,peers,file)
      w[action].push(file)
      w.reserved=w.reserved.filter(p=>p!==file)
    }catch(error){
      const reason=/^[a-z-]+$/.test(error.message)?error.message:'unsafe'
      w.unresolved.push({file,reason})
    }
  }
  if(!w.unresolved.length)w.state='withdrawn'
}
