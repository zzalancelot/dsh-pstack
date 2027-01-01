import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import type {Task, Goal} from './workspace-domain.mjs'
import {safePath} from './workspace-scopes.mjs'
import {projectFingerprint,type ProjectView} from './project-checks.mjs'

function independent(t:Task,g?:Goal){
  return (t.parallelId || g?.taskOnly || t.scopedEvidence) && t.role==='worker' && !t.space && !t.memberId && !t.contractTask && !t.businessReview
}
export function requiresProject(t:Task,g:Goal){
  return t.nodeScope==='project'||t.outputBefore===null&&t.carried?.some(c=>c.projectNode)||t.mandatorySuites?.includes('node')||
    [g.original,...g.constraints??[],...g.changes??[],...(g.taskOnly?[]:[t.prompt,...t.criteria??[]])].some(s=>
      /(?:全量|全部|所有|完整|整个工程|整个项目|全项目|全工程|全套|整体|项目级|工程级).{0,12}(?:测试|回归|用例|检查)|\b(?:all|full|entire)\s+(?:(?:project|node|unit|test)\s+)*(?:tests?|suite|regression)|\bnode\s+--test(?![\w-]|[ \t]+(?:\.?\/?[\w.-]+\/)*[\w.-]+\.[cm]?js\b)/im.test(s??''))
}

export function missingNodeEvidence(t:Task,g:Goal){
  if(!independent(t,g))return false
  const node=t.checks?.findLast(c=>c.suite==='node')
  if(requiresProject(t,g))return !node||!!node.testFiles
  return !!t.nodeScope&&!node
}

// Project discovery is never narrowed for acceptance, explicit requirements,
// or a previous project attempt. Paths come from the live grant, not shell input.
export function selectNodeTests(cwd:string,t:Task,g:Goal,scope?:string){
  const targets=t.recheckFiles??t.writeScopes
  if(!independent(t,g)||requiresProject(t,g)||(!g.taskOnly&&scope==='project'))return
  if(!t.granted||!targets.length){
    if(g.taskOnly)throw Error('Declare owned tests or use suite=custom for isolated assertions.')
    return
  }
  const paths=[...new Set([...targets,...t.readFiles??[]])]
  const tests=paths.filter(p=>/\.(?:test|spec)\.[cm]?js$/.test(p))
  if(!tests.length){
    if(g.taskOnly)throw Error('No declared task tests. Register matching tests or use suite=custom for isolated assertions.')
    return
  }
  for(const file of tests){
    const base=file.replace(/\.(test|spec)\.[cm]?js$/,'')
    if(!targets.some(p=>p===file||p.replace(/\.[cm]?js$/,'')===base)||
       !/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][\w.-]*$/.test(file)||
       !safePath(cwd,file)||!lstatSync(join(cwd,file),{throwIfNoEntry:false})?.isFile())
      throw Error('Cannot attribute a safe local test. Declare the matching implementation and test or use isolated custom assertions.')
  }
  return tests.sort()
}

export async function verificationFingerprint(cwd:string,t:Task,view?:ProjectView){
  if(!independent(t)||!t.writeScopes.length&&!t.recheckFiles)return projectFingerprint(cwd,t.auditLog,t.writeScopes,undefined,view)
  if(t.nodeScope==='project'||t.outputBefore===null&&t.carried?.some(c=>c.projectNode))return projectFingerprint(cwd,t.auditLog,undefined,undefined,view)
  const paths=[...new Set([...t.writeScopes,...t.recheckFiles??[],...t.readFiles??[],...t.inputs?.map(i=>i.file)??[],
    'package.json','package-lock.json','pstack.checks.json'])].sort()
  const files:[string,string][]=[]
  const hash=await projectFingerprint(cwd,t.auditLog,paths,files)
  for(const file of paths){
    if(!safePath(cwd,file))throw Error('Unsafe verification input')
    if(lstatSync(join(cwd,file),{throwIfNoEntry:false})?.isFile()&&!files.some(([p])=>p===file))
      throw Error('Verification input missing from project fingerprint')
  }
  return hash
}
