import { prepareWorkspace, inspectWorkspace, integrateWorkspace } from '../../lib/workspace-isolation.mjs'

const cwd = process.cwd()
const [action,copy,digest,...args] = process.argv.slice(2)
if (action === 'prepare' && ['build','candidate'].includes(copy) && digest === '--independent' && !args.length) {
  console.log(JSON.stringify(prepareWorkspace(cwd,{purpose:copy,authorized:true})))
} else if (action === 'inspect' && copy && !digest) {
  const {patch,...detail} = inspectWorkspace(cwd,copy)
  process.stdout.write(patch)
  console.log(JSON.stringify(detail))
} else if (action === 'integrate' && copy && digest && args[0] === '--' && args[1]) {
  console.log(JSON.stringify(integrateWorkspace(cwd,copy,digest,args.slice(1))))
} else {
  throw new Error('Expected prepare (build|candidate) --independent, inspect PATH, or integrate PATH DIGEST -- CHECK [ARGS...]')
}
