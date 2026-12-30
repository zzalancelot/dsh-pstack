import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
export function upgrade(dest,patch,stage){
 const include=name=>{
   copyFileSync(new URL(name+'.mjs',import.meta.url),join(dest,'lib',name+'.mjs'))
   patch(name)
 }
 patch('r-contract',
   ["import {spawnSync}", "import {createHash} from 'node:crypto'\nimport {spawnSync}"],
   ['let bytes=0','let bytes=0,hash'],
   ["const mod=new vm.SourceTextModule(fs.readFileSync(f,'utf8'),",`const body=fs.readFileSync(f)
   if(!cache.size)hash=require('node:crypto').createHash('sha256').update(body).digest('hex')
   const mod=new vm.SourceTextModule(body.toString(),`],
   ['process.exitCode=3','process.exitCode=3;else process.stdout.write(JSON.stringify([file,name,hash]))'],
   ['const p=spawnSync',`const target=join(cwd,file)
 const proof=()=>{
   const st=lstatSync(target)
   if(!st.isFile()||st.nlink!==1||st.size>8388608||realpathSync(target)!==target||file.split('/').some(x=>!x||x.startsWith('.')))throw Error('Unsafe contract path')
   return JSON.stringify([file,name,createHash('sha256').update(readFileSync(target)).digest('hex')])
 }
 let expected
 try{expected=proof()}catch{return 'Cannot verify '+file}
 const p=spawnSync`],
   ["env:{LANG:'C'}","env:{LANG:'C',ELECTRON_RUN_AS_NODE:'1'}"],
   ['if(p.status!==0)return',`if(p.status===0){
   try{if(!p.error&&!p.signal&&p.stdout?.toString()===expected&&proof()===expected)return}catch{}
   return 'Missing or stale export receipt for '+file
 }
 return`])
 if(stage<32)return
 include('r-lineage')
 patch('workspace-goals',
 ['async function changedInput(tree, task, beforeStart = false) {',`import {ordered,regressions} from './r-lineage.mjs'
async function changedInput(tree, task, beforeStart = false) {`],
 ['const versions = (task.plannedDependencies ?? []).flatMap((id) => dependency(tree, id).outputVersion ?? []).filter',`const selected=ordered(tree.data,task,(task.plannedDependencies??[]).map(id=>dependency(tree,id)))
  if(!selected)return "Changed prerequisite output: unproven succession"
  const versions=selected.filter`],
 ['acceptance.criteria.push(...routing(goal,deliverables));',`const prior=regressions(tree.data,goal,deliverables)
    if(prior.length){
      acceptance.regressions=prior
      acceptance.criteria.push("Recheck previous behavior through the current entry; retain withdrawals. "+JSON.stringify(prior))
      acceptance.mandatorySuites=["node"]
    }
    acceptance.criteria.push(...routing(goal,deliverables));`])
 if(stage<33)return
 include('r-dispatch')
 patch('session-runtime',
   ['import {argumentIssue,dispatchIssue}',"import {inspectTool} from './r-dispatch.mjs'\nimport {argumentIssue,dispatchIssue}"],
   ['const reason=dispatchIssue(tools,exec)',`const reason=dispatchIssue(tools,exec)
        if(reason)await service.noteUnavailable(owner,inspectTool(tools,exec))`],
   ['service.withWriteLease(owner, cwdOf(exec.agent), exec.arguments, next)', 'service.withWriteLease(owner, cwdOf(exec.agent), exec.arguments, next,()=>inspectTool(tools,exec))'])
 patch('workspace-tasks',
   ['async withWriteLease(session, cwd, args, execute) {',`async noteUnavailable(session,info){
      const job=assignment(session)
      if(!job?.goalId)return
      await locked(job.coordinatorSessionId,async()=>{
        const tree=await load(job.coordinatorSessionId)
        const t=tree&&find(tree,job.taskId)
        if(t?.sessionId!==session.id)return
        t.lastTool={...info,phase:"unavailable",invoked:false}
        await save(tree)
      })
    },
    async withWriteLease(session, cwd, args, execute, probe) {`],
   ['journal=await begin(tree,task,target,save,binding)',`if(probe){
                const info=probe()
                task.lastTool={...info,phase:"registered",invoked:false}
                if(!info.visible){await save(tree);throw Error("Unavailable before journal")}
              }
              journal=await begin(tree,task,target,save,binding)`],
   ['const result=await execute();',`const atDispatch=journal&&probe?.()
        if(atDispatch&&!atDispatch.visible){
          journal.notInvoked(atDispatch)
          throw Error("Tool disappeared before invocation. Report BLOCKED")
        }
        journal?.dispatch(atDispatch)
        let result
        try{result=await execute()}catch(error){journal?.uncertain("exception");throw error}
        if(journal&&(result?.isError||atDispatch&&result?.isError!==false)){
          journal.uncertain(/unknown tool/i.test(result?.error?.message??result?.content?.[0]?.text??"")?"unknown-tool":"no-success")
          if(!result?.isError)throw Error("Unconfirmed native write")
        }`],
   ['release?.();\n      }\n    },\n    writeDenial',`release?.();
        if(journal?.unknown)await locked(id,async()=>save(trees.get(id)))
      }
    },
    writeDenial`])
 patch('r-journal',['ready(){try{guard?.ready()',`notInvoked(info){task.lastTool={...info,phase:"lost-visibility",invoked:false};rejected(entry)},
   dispatch(info){if(info)entry.dispatch=task.lastTool={...info,phase:"dispatch",invoked:true}},
   uncertain(reason){this.unknown=true;entry.failure=reason;task.lastTool={...task.lastTool,phase:"unknown",reason}},
   ready(){try{guard?.ready()`],
   ['entry.after=after','if(entry.dispatch)entry.receipt=task.lastTool={...entry.dispatch,phase:"returned",at:Date.now()};entry.after=after'])
 patch('r-close',['waiting:t.resumeTicket',`tool:t.lastTool,unconfirmed:!!t.pendingWrite,waiting:t.resumeTicket`])
 if(stage<34)return
 include('r-scope')
 patch('worker-checks',
 ['import {safePath as safeComponent}',"import {bindComponent} from './r-scope.mjs'\nimport {safePath as safeComponent}"],
 ['attempt.componentFile=file',`attempt.componentFile=file
        attempt.binding=bindComponent(tree.cwd,t,file)`],
 ['Object.assign(record, evidence);',`if(file&&record.binding!==bindComponent(tree.cwd,t,file))throw Error("Component inputs changed")
        Object.assign(record, evidence);`])
 patch('workspace-full',
 ['import {arm,ready,closeout}',"import {componentIssue} from './r-scope.mjs'\nimport {arm,ready,closeout}"],
 ['const stale = await changedInput(tree, task);\n        if (stale) return { accepted: false, reason: stale };',`const stale = await changedInput(tree, task)??componentIssue(tree.cwd,task)
        if (stale) return { accepted: false, reason: stale };`])
 patch('workspace-brief',['pointing to a focused .test.mjs.', 'using the assigned test itself or a .test.mjs directly importing your output. Retry the same failing component.'])
}