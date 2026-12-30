export function harden(patch,include){
 include('todo45-handoff')
 patch('session-runtime',['if (!exec.agent || !(fileWriter(exec.name)',`if(exec.agent&&['read','read_file'].includes(exec.name)&&workspaceTasks?.observeRead)
        return workspaceTasks.observeRead(ownerOf(exec.agent.session),cwdOf(exec.agent),exec,next)
      if (!exec.agent || !(fileWriter(exec.name)`])
 patch('workspace-tasks',
 ['import { locks as fileLocks',`import { remember, witnessed, head } from './todo45-handoff.mjs'
import { locks as fileLocks`],
 ['async withWriteLease(session,cwd,args,execute,probe,exec){',`async observeRead(session,cwd,exec,next){
      const job=session&&assignment(session),tree=trees.get(job?.coordinatorSessionId)
      const task=tree?.data.tasks.find(t=>t.id===job.taskId&&t.sessionId===session.id)
      const path=exec.arguments?.file_path??exec.arguments?.path
      if(!(task?.todoOwner||task?.todoChild)||cwd!==job.cwd||typeof path!=='string')return next()
      const file=relative(cwd,resolve(cwd,path)).normalize('NFC')
      let version
      try{version=inspect(cwd,file).digest}catch{return next()}
      const seq=head(tree.data,file)?.seq
      const result=await next()
      if(result?.isError===false&&version&&version===inspect(cwd,file).digest&&head(tree.data,file)?.seq===seq)
        remember(task,exec.agent.session.id,file,version,seq)
      return result
    },
    async withWriteLease(session,cwd,args,execute,probe,exec){`],
 ['if(inspect(cwd,file).digest!==before)return',`const prior=head(tree.data,file)
        if(inspect(cwd,file).digest!==before||exec&&before&&prior&&prior.agent!==owner.agent&&!witnessed(t,owner.agent,file,before,prior.seq))return`],
 ['const result=await service.nativeWrite(session,cwd,args,execute,probe)',`const result=await service.nativeWrite(session,cwd,args,execute,probe,{lease,file,owner,before,seq:prior?.seq})`],
 ['async nativeWrite(session, cwd, args, execute, probe)', 'async nativeWrite(session, cwd, args, execute, probe, handoff)'],
 ['journal=await begin(tree,task,target,save,binding)',`if(handoff){
                if(handoff.file!==target||handoff.before!==inspect(cwd,target).digest||handoff.seq!==head(tree.data,target)?.seq)throw Error('Stale handoff')
                task.fileLease={file:target,agent:handoff.owner.agent,token:handoff.lease.token,lease:handoff.lease.lease}
                binding.binding.agent=handoff.owner.agent
              }
              journal=await begin(tree,task,target,save,binding,handoff)`],
 ['}finally{lease.finish(t.pendingWrite?\'unknown\':ok?\'confirmed\':\'released\')}',`}finally{
        lease.finish(t.pendingWrite?'unknown':ok?'confirmed':'released')
        if(t.fileLease?.token===lease.token){
          if(!ok||t.pendingWrite)delete t.fileLease
          else t.fileLease.expires=Date.now()+fileLocks.idle
          await locked(owner.coordinator,()=>save(tree))
        }
      }`])
 patch('r-journal',['function check(tree,task,file){',`import { contiguous } from './todo45-handoff.mjs'
function check(tree,task,file,handoff){`],
 ['if(expected!==current.digest)throw',`if(expected!==current.digest&&!contiguous(tree.data,task,file,last,expected,current.digest,handoff))throw`],
 ['begin(tree,task,file,save,guard){','begin(tree,task,file,save,guard,handoff){'],
 ['mode,key}=check(tree,task,file)','mode,key}=check(tree,task,file,handoff)'])
 patch('todo-board',['// Durable',`import { locks } from './todo-locks.mjs'
// Durable`],['grant:t.granted?t.writeScopes:[]',`scope:t.writeScopes,history:t.snapshots?.map(s=>s.seq),grant:t.autoFiles?(t.granted&&[...locks.active.values()].some(l=>l.token===t.fileLease?.token&&l.token)?[t.fileLease.file]:[]):t.granted?t.writeScopes:[],lease:t.fileLease?.lease,expires:t.fileLease?.expires`])
}
