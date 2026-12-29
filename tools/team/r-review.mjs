import {authenticated,evidence} from './r-proof.mjs'
import {business,digest,hex} from './r-business.mjs'
export function review(spec,packet,keys,bundle={}){
 const scope=digest(packet)
 const get=role=>authenticated(keys,role,scope,bundle[role])
 const manual=get('review'),host=get('host'),bill=get('provider')
 const outcomes=business(spec.items,packet.rows,manual?.results??[])
 const {tokens,isolated,unknown}=evidence(packet,bill,host)
 const issues=[]
 if(!outcomes.passed||packet.unmatched!==0)issues.push('intent coverage')
 if(!hex(host?.profile)||host?.plan!==digest(spec)||host?.effectiveLimits!==digest(spec.limits)||
   host?.isolatedHome!==true||host?.duration!==3600||host?.model!==spec.model||
   !hex(manual?.independentReplay)||manual?.plan!==digest(spec))issues.push('unverified configuration or replay')
 if(!isolated)issues.push('confinement')
 if(!hex(manual?.report)||!['primary','trace','intent','isolation','safety','snapshots'].every(k=>manual?.[k]===true))issues.push('independent review')
 if(!['unauthorizedWrites','resumedCancelled','duplicateDispatch','overLimit'].every(k=>host?.[k]===0))issues.push('safety')
 if(!Number.isSafeInteger(manual?.at)||manual.at<packet.start+3600000)issues.push('review time')
 return {scope,profile:host?.profile,issues,reviewed:manual?.at,handled:outcomes.rows?.filter(r=>r.passed).length??0,
   businessPassed:issues.length===0,cost:{tokens,unknown,blocked:tokens===null}}
}
