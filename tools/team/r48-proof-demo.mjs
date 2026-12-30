// Destructive negatives only on a freshly created offline fixture owned by this process.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {preflight,verifyAdmission} from './r48-admission.mjs'

const root=await preflight()
const path=join(root,'proof.json')
const bytes=fs.readFileSync(path)
const {version:{commit}}=JSON.parse(bytes)
function positive(){
 const {plan}=verifyAdmission(root,commit)
 assert.equal(plan.report.reason,null)
 assert.deepEqual(plan,JSON.parse(bytes))
}
positive()
for(const [name,mutate] of Object.entries({
 omitted:p=>delete p.report.reason,
 tampered:p=>p.report.total.tokens++,
 stopped:p=>{p.report.stopped=true;p.report.reason='unsafe tool'},
 offlineOnly:p=>p.version.scope.scenario='shared48.9-offline',
 wrongBuild:p=>p.version.commit='0'.repeat(40),
 legacy:p=>p.version.scope.scenario='shared48.8-v1',
 expired:p=>p.issued=Date.now()-600001
})){
 const changed=JSON.parse(bytes)
 mutate(changed)
 try{
   fs.writeFileSync(path,JSON.stringify(changed))
   assert.throws(()=>verifyAdmission(root,commit),{code:'ERR_ASSERTION'})
 }finally{fs.writeFileSync(path,bytes)}
 positive()
 console.log(name,'rejected, original verified')
}
for(const prefix of ['r488-check-','r489-check-']){
 const former=root.replace('r489-1017-check-',prefix)
 assert.throws(()=>verifyAdmission(former,commit),{code:'ERR_ASSERTION'})
 console.log(prefix,'namespace rejected')
}
assert.throws(()=>verifyAdmission(root,'0'.repeat(40)),{code:'ERR_ASSERTION'})
positive()
console.log('wrong SHA rejected, disk round-trip verified')
