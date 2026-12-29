import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync,symlinkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {contract,required,checkContract} from './r-contract.mjs'
import {ready} from './r-close.mjs'

test('R29 alternate English contracts, variants, unsafe links and conflicting declarations',t=>{
 const cwd=mkdtempSync(join(tmpdir(),'r29-contract-'))
 t.after(()=>rmSync(cwd,{recursive:true,force:true}))
 const put=(f,text)=>writeFileSync(join(cwd,f),text)
 put('README.md','Each business module must export aValue(x). router.v2.mjs exports function select(x).')
 const spec=contract(cwd)
 assert.equal(required(spec,'area.mjs'),'aValue')
 assert.equal(required(spec,'area.adapter.mjs'),undefined)
 assert.equal(required(spec,'router.v2.mjs'),'select')
 assert.equal(required(spec,'area.test.mjs'),undefined)
 put('area.mjs','export const aValue = x=>x')
 symlinkSync('area.mjs',join(cwd,'link.mjs'))
 assert.match(checkContract(cwd,{contract:spec},'link.mjs'),/Cannot verify/)
 put('README.md','Every module exports first(x). Each module exports second(x).')
 assert.throws(()=>contract(cwd),/conflicting/)
})
test('R29 changed dependency, revision, pending writes or approval freeze automatic resume',()=>{
 const g={id:'g',teamId:'t',parallel:true,revision:1,contract:{files:{'entry.mjs':'route'}}}
 const t={id:'x',goalId:'g',revision:1,status:'parked',role:'worker',outputFile:'entry.mjs',paused:true,
   resumeTicket:{id:'x',revision:1,file:'entry.mjs',deps:['y']},plannedDependencies:['y']}
 const p={id:'y',goalId:'g',revision:1,status:'completed',report:{verdict:'PASS'}}
 assert.ok(ready(g,t,[p]))
 for(const change of [{status:'cancelled'},{pendingWrite:{}},{retriedBy:'z'},{revision:2}])
   assert.ok(!ready(g,t,[{...p,...change}]))
 for(const change of [{plannedDependencies:['z']},{approvalId:'a'},{sessionId:'s'},{pendingWrite:{}}])
   assert.ok(!ready(g,{...t,...change},[p]))
 assert.ok(!ready({...g,withdrawal:{}},t,[p]))
})
