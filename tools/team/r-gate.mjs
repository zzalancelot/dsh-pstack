import {contract,protocol,hex,unique,digest} from './r-business.mjs'
import {plan} from './r-pairs.mjs'
export const limits={workers:4,models:4,writers:3,checks:2}
export function proposal(prefix,commit,builds,environment,items){
 return {protocol,commit,environment,items,seconds:3600,model:'deeptime/deepseek-v4.1-flash-1017',limits,
  steps:plan(prefix,'r21').map(s=>({...s,build:builds[s.arm]}))}
}
// No historical sample participates in readiness. A separate external controller
// must enforce and attest the hard cap before any request is allowed.
export function admission(spec,proof={},now=Date.now()){
 const blockers=[]
 if(spec.protocol!==protocol||!contract(spec.items)||!hex(spec.environment)||
   !/^[a-f0-9]{40}$/.test(spec.commit)||!spec.steps.every(s=>hex(s.build))||
   !unique(spec.steps.map(s=>s.name))||spec.steps[0].build===spec.steps[1].build||
   digest(spec)!==digest(proposal(spec.steps[0].name.slice(0,-2),spec.commit,
     {S:spec.steps[0].build,E:spec.steps[1].build},spec.environment,spec.items)))blockers.push('plan')
 if(now+3600000>proof.until||proof.plan!==digest(spec)||!Number.isSafeInteger(proof.until)||proof.until<=now||
   !Number.isSafeInteger(proof.from)||proof.from>now)blockers.push('authorization')
 for(const k of ['notification','consent','meter','files','descendants','manual','probeA','probeB','safetyStop'])
   if(!hex(proof[k]))blockers.push(k)
 if(!Number.isSafeInteger(proof.totalTokens)||proof.totalTokens<=0||!hex(proof.hardLimiter))blockers.push('cost cap')
 return {ready:!blockers.length,blockers}
}
