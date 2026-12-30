export function delivery46(patch,include){
 stage3(patch,include)
 stage2(patch,include)
 include('r46-notice')
 patch('workspace-checks',['function checkNotice(value) {',`import {diagnostic} from './r46-notice.mjs'
function checkNotice(value) {
  if(value?.suite==='node'&&value.outputHash)return diagnostic(value)`])
}
function stage2(patch,include){
 patch('workspace-full',
 ['if(tree.data.team?.enabled&&!args&&!parallel)', 'const ownerTests=parallel?.tasks?.length===1?parallel.tasks[0].testFiles:undefined; if(tree.data.team?.enabled&&!args&&!parallel)'],
 ['tasks[0].todoOwner=true',`tasks[0].todoOwner=true
        if(ownerTests?.length){
          if(!tasks[0].outputFile||ownerTests.length>15||ownerTests.some(f=>!/^([a-zA-Z0-9_-]+\\/)*[\\w-]+\\.test\\.[cm]?js$/.test(f)))throw Error("Exact test files require outputFile")
          tasks[0].ownerTests=[...new Set(ownerTests)]
        }`])
 patch('workspace-tasks',
 ['outputFile: { ...string, description: "Primary relative','testFiles:{type:"array",items:string,description:"Owner-approved exact companion test paths for outputFile only."}, outputFile: { ...string, description: "Primary relative'],
 ['t.fileSet||t.replan||t.outputFile||t.inputs?.length||','t.fileSet||t.replan||'],
 ['!t.autoFiles&&t.writeScopes.length&&!t.writeScopes.some','!t.outputFile&&!t.autoFiles&&t.writeScopes.length&&!t.writeScopes.some'],
 ['if(t.reclaim||!t.writeScopes.length||t.autoFiles&&files.some','if(t.reclaim||!t.writeScopes.length||(t.outputFile||t.autoFiles)&&files.some'],
 ['if(!t.writeScopes.length)t.autoFiles=true','if(!t.writeScopes.length&&!t.outputFile)t.autoFiles=true'],
 ['if(!t.writeScopes.length||t.autoFiles&&!t.writeScopes.includes(file)){','if(!t.writeScopes.length||(t.autoFiles||t.outputFile)&&!t.writeScopes.includes(file)){'],
 ["if(t.pendingWrite||t.replan||t.inputs?.length||t.outputFile)throw Error('Explicit grant required')","if(t.pendingWrite||t.replan)throw Error('Explicit grant required')"],
 ['t.autoFiles=true\n            await withCwdLock','if(!t.outputFile)t.autoFiles=true\n            await withCwdLock'],
 ['if(t.interruptedFiles?.includes(file)&&before', 'if((t.interruptedFiles?.includes(file)||exec&&t.outputFile)&&before'],
 ['if (target === job.auditLog) return;',`if (target === job.auditLog) return;
      if(task?.todoOwner&&task.outputFile&&target!==task.outputFile&&!task.ownerTests?.includes(target))
        return JSON.stringify({kind:"scope-request",to:"owner",task:task.id,revision:task.revision,allowed:false})`],
 ['!task?.autoFiles && job.writeScopes.length','!(task?.todoOwner&&task.outputFile)&&!task?.autoFiles && job.writeScopes.length'])
 patch('workspace-goals',['const writeScopes = scopes([...task.writeScopes, ...args.writeScopes ?? []]);',`const writeScopes = scopes([...task.writeScopes, ...args.writeScopes ?? []]);
  if(task.todoOwner&&task.outputFile&&writeScopes.some(f=>f!==task.outputFile&&!task.ownerTests?.includes(f)))throw Error("scope-request: owner authorization required")`])
 patch('worker-tools',['For an atomic set, read current files','Ordinary work: read and use native edit/write directly within the approved scope. No file commands required. Only for an optional atomic reservation, read current files'])
}
function stage3(patch,include){
 include('r46-version')
 patch('worker-checks',['import {bindComponent}',"import {stamp,archive} from './r46-version.mjs'\nimport {bindComponent}"],
 ['t.checks.push(attempt);',`if(suite==='node'&&lookup(tree,t.goalId)?.todo)attempt.version=await stamp(tree,t)
      t.checks.push(attempt);`],
 ['Object.assign(record, evidence);',`if(record.version){
          if(record.version.key!==(await stamp(tree,t)).key||t.pendingWrite||result.fingerprint!==record.version.local){
            result.passed=evidence.passed=false
            result.terminal=evidence.terminal=false
            record.stale=true
          }else if(result.passed&&result.terminal&&t.role==='worker')archive(tree,t,record)
        }
        Object.assign(record, evidence);`])
 patch('workspace-full',['import { subscribe,currentProgress }',"import {stamp} from './r46-version.mjs'\nimport { subscribe,currentProgress }"],
 ['if (args.stages) validateStages',`const node=latest.get('node')
            if(goal.todo&&node?.version&&(node.version.key!==(await stamp(tree,task)).key||node.stale))throw Error("Stale check version")
            if (args.stages) validateStages`])
}
// end
