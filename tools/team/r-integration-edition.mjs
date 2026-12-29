import {copyFileSync} from 'node:fs'
import {join} from 'node:path'

export function installIntegration(dest,patch){
  copyFileSync(new URL('r-integration.mjs',import.meta.url),join(dest,'lib/r-integration.mjs'))
  patch('r-integration')
  patch('parallel-work',
    ['const { reassignable, upstream,','const { integration, reassignable, upstream,'],
    ['if (reassignable !== void 0','if(integration!==undefined && typeof integration!=="boolean")throw Error("Invalid integration option"); if (reassignable !== void 0'])
  patch('workspace-tasks',
    ['outputFile: { ...string, description: "Primary relative file',`integration:{type:"boolean",description:"Final integration job. Declare outputFile and earlier local dependencies. Shared outputs are composed in order."},
          outputFile: { ...string, description: "Primary relative file`])
  patch('workspace-full',
    ['import {revoke,settle,fence}',"import {queueIntegration,replaceMissing,migration} from './r-integration.mjs'\nimport {revoke,settle,fence}"],
    ['const selected = new Set(args.taskIds ?? []);',`const integrationMove=migration(goal,current(tree,goal),key=>dependency(tree,key).id)
        const selected = new Set(args.taskIds ?? []);`],
    ['if ((!direct || fresh) && t.outputFile)', 'if ((!direct || fresh || integrationMove.members.has(t.id)) && t.outputFile)'],
    ['record(goal, "revision", changes);',`if(integrationMove.queues.length)goal.integrations=integrationMove.queues
        record(goal, "revision", changes);`],
    ['明确交付文件填 outputFile。','明确交付文件填 outputFile。多路合并必须派最终集成任务，填 integration=true 和 dependencies，验证所有分项经过同一入口。共享文件自动按派单顺序接续。'],
    ['goal.notifyParent = true;\n      if (purgeRequested(request))','if(parallel)queueIntegration(goal,tasks,parallel.tasks); goal.notifyParent = true;\n      if (purgeRequested(request))'],
    ['fence(tree.data)\n    await withCwdLock',`fence(tree.data)
    for(const goal of tree.data.goals)if(goal.integrations){
      await replaceMissing(tree,goal,current(tree,goal),stateOf,t=>{
        const available=capabilities(tree.cwd,tools(),{session:tree.session})
        const plan=capabilityPlan(goal,t,t.role)
        if(plan.requiredCapabilities?.some(k=>!available[k]))return
        const next=newTask(tree.data,goal,{title:t.title,prompt:t.prompt,criteria:t.criteria,taskType:t.taskType},t.role,available,plan)
        enroll(tree.data,next,t.memberId)
        if(t.requiredMode==="standard")requireStandard(goal,next)
        record(goal,"integration-retry",{from:t.id,to:next.id})
        return next
      })
    }
    await withCwdLock`])
  patch('workspace-goals',
    ['// Generated from src/host by npm run build.',"import {combined,intermediate} from './r-integration.mjs'"],
    ['(t) => t.outputVersion && disk.get', '(t) => !intermediate(goal,t) && t.outputVersion && disk.get'],
    ['const last = group.at(-1);\n    if (!last) continue;',`const last = group.at(-1);
    if (!last) continue;
    const integration=combined(goal,group)
    if(integration.length){
      const files=[]
      await projectFingerprint(tree.cwd,undefined,integration.map(i=>i.file),files)
      const actual=new Map(files)
      const missing=integration.find(i=>i.missing||actual.get(i.file)!==i.steps.at(-1).digest)
      if(missing){
        if(goal.status!=="failed")record(goal,"integration-incomplete",missing.file)
        delete goal.productVerdict
        stage(goal,"failed")
        continue
      }
    }`],
    ['acceptance.priorRounds = group.filter',`for(const item of integration)for(const step of item.steps)
      acceptance.criteria.push("Verify "+step.job+" through the final "+item.file+" alongside all other declared operations")
    acceptance.priorRounds = group.filter`],
    ['currentAssignments: deliverables.map',`...(integration.length?{integration,verify:"Exercise all declared operations together through the final entry. Recheck the final composed output, never rely on intermediate passes."}:{}),
        currentAssignments: deliverables.map`])
}
