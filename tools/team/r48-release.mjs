// Operator-only. Never invoked by build, audit or preflight.
import {action} from './r48-scope.mjs'
if(process.argv.length!==5||process.argv[2]!==action)throw Error('explicit separate approval required')
try{
 const {launchApproved48}=await import('./r458.mjs')
 await launchApproved48()
}catch{
 console.error('Release stopped. Inspect local admission and isolated evidence. No retry.')
 process.exitCode=1
}
