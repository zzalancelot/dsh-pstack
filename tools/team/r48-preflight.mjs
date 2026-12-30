import {preflight,audit,verifyAdmission} from './r48-admission.mjs'
if(process.argv.length===2)await preflight()
else if(process.argv.length===4&&process.argv[2]==='--audit')console.log(audit(process.argv[3]))
else if(process.argv.length===5&&process.argv[2]==='--verify'){
 const {plan}=verifyAdmission(process.argv[3],process.argv[4])
 console.log({verified:true,commit:plan.version.commit,digest:plan.report.digest})
}else throw Error('offline preflight, read-only verification or audit only')
