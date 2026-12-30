import {readFileSync} from 'node:fs'
import {join} from 'node:path'
export function isolateChecks(dest,patch){
 const code=readFileSync(join(dest,'lib/worker-tools.mjs'),'utf8')
 const schema=code.slice(code.indexOf('    "pstack_check",\n'),code.indexOf('\n  );',code.indexOf('    "pstack_check",\n')))
 if(!schema.includes('suiteNames')||!schema.includes('worker({ action: "check"'))throw Error('Unexpected worker schema')
 patch('worker-tools',[schema,`    "pstack_check",
    "Only isolated node --test in the assigned project. Read-only. No command or script. Inspect missing coverage and report gaps.",
    {suite:{type:"string",enum:["node"]}},["suite"],
    (args,exec)=>worker({action:"check",suite:args.suite,unsupported:Object.keys(args).some(k=>k!=="suite")},exec)`],
 ['For loopback websites use test and pstack_check runtime with curl.','No network probes.'])
 patch('workspace-full',['if (args.action === "check") {',`if (args.action === "check") {
      if(args.unsupported||args.suite!=="node"||args.script!==undefined)return locked(id,async()=>{
        const tree=await open(id),t=active(tree)
        const faults=t.protocolFaults??=[]
        if(faults.length<2)faults.push({at:Date.now(),kind:"unavailable"})
        if(faults.length>=2)t.stopReason="Unsupported check limit"
        await save(tree)
        return {accepted:false,passed:false,kind:"unavailable",reason:"Only pstack_check with suite=node is available. Do not retry unsupported tools."}
      })`])
 patch('workspace-brief',['function workerProtocol(task, policy, history) {',`function workerProtocol(task, policy, history) {
  if(!task.routing&&!task.clarifying&&(task.role==="acceptance"||task.todoOwner||task.todoChild)){
    const role=task.role==="acceptance"?"Independent read-only acceptance. Verify every condition against current files and actual behavior. No edits or delegation.":policy.readOnly?"Read only.":"Own scoped delivery and repair. Read latest files, use native write/edit within permission. Respect holds, grants, helper integration and explicit approval."
    return role+" Host restrictions apply. Only isolated pstack_check with suite=node. No commands or file URLs. Inspect coverage. Report uncovered requirements or blocked proof. Use pstack_work report with verdict, evidence and coverage per criterion. Verify when required. "+(task.mode==="lite"?"Lite: no delegation.":"Complete all tools before pstack_closeout as the last tool.")
  }`])
 if(code.includes('enum: ["ready","blocked"')) patch('workspace-brief',['return role+" Host restrictions apply.',`if(task.todoOwner||task.todoChild)return role+" Use native edits, no manual locks, internal todo or closeout. Use pstack_work ready with revision and evidence only when you judge your work ready for independent review. Runtime runs isolated pstack_check suite=node. Use blocked with evidence for unresolved conditions. No shell or file URLs."
    return role+" Host restrictions apply.`])
}
