import {preflight,audit} from './r48-admission.mjs'
if(process.argv.length===2)await preflight()
else if(process.argv.length===4&&process.argv[2]==='--audit')console.log(audit(process.argv[3]))
else throw Error('offline preflight or read-only audit only')
