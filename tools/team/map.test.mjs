import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git,gitProvider} from '../../lib/team-workspace.mjs'
import {pinMap,mapped} from '../../lib/verification-map.mjs'
import {declareBusiness} from '../../lib/team-business.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {selectRules} from '../../lib/verification-map.mjs'
test('map pins clean tracked rules and refuses candidate or command changes',t=>{
 const root=mkdtempSync(join(tmpdir(),'map-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 git(root,'init','-q')
 const file='x.test.mjs',rule={id:'x',criterion:'x',file,depends:[],paths:['x']}
 const save=()=>writeFileSync(join(root,'pstack.verify.json'),JSON.stringify({version:1,rules:[rule]}))
 save();writeFileSync(join(root,file),'test')
 git(root,'add','.');git(root,'commit','-qm','test')
 const map=pinMap(root),space=gitProvider.create(root)
 const goal={id:'g',teamId:'t',isolated:true,revision:1,verification:map,deliveryPolicy:{mode:'owner',version:2}}
 const jobs=[{parallelId:'A',goalId:'g',revision:1,id:'a'}]
 const result=declareBusiness(root,goal,jobs,['x','y'].map(id=>({id,owner:'A',criterion:id})),true)
 assert.deepEqual(result.items.map(c=>c.state),['ready','draft'])
 assert.equal(result.items[0].file,file)
 writeFileSync(join(space.cwd,file),'changed')
 assert.throws(()=>mapped(root,{space},map),/changed/)
 rule.command='bad';save()
 assert.throws(()=>pinMap(root),/Untrusted/)
 git(root,'commit','-qam','bad')
 assert.throws(()=>pinMap(root),/Unsafe/)
})
test('pilot expands transitive dependencies and unknown changes',()=>{
 const map=JSON.parse(readFileSync('pstack.verify.json'))
 assert.deepEqual(selectRules(map,['src/host/team-workspace.mts']).map(r=>r.id),['scheduler','permissions','workspace'])
 assert.equal(selectRules(map,['unknown']).length,5)
 assert.equal(selectRules(map,['src/client/x']).length,1)
})
