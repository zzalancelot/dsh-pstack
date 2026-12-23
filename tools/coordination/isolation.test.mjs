import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,symlinkSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {prepareWorkspace,inspectWorkspace,integrateWorkspace} from '../../lib/workspace-isolation.mjs'
import {boardHistory} from '../../shared/board-graph.mjs'

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'isolation-test-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const git = (...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',
    '-c','user.name=Test','-c','user.email=test@example.org',...args],{cwd:root,encoding:'utf8'})
  git('init','-q')
  writeFileSync(join(root,'file'),'base')
  git('add','file')
  git('commit','-qm','base')
  const request = {authorized:true,purpose:'candidate'}
  function prepare() {
    const {path} = prepareWorkspace(root,request)
    assert.notEqual(path,root)
    t.after(()=>rmSync(dirname(path),{recursive:true,force:true}))
    return path
  }
  return {root,git,request,prepare}
}
const verify = [process.execPath,'-e',"if(require('node:fs').readFileSync('file','utf8')!=='next')process.exit(1)"]
test('Isolation is explicit, restricted to independent work and rejects dirty roots',t=>{
  const {root,request,prepare}=fixture(t)
  for (const flags of [{authorized:false},{sharedRuntime:true},{handoff:true},{sharedFiles:true},{purpose:'shared'}])
    assert.equal(prepareWorkspace(root,{...request,...flags}).mode,'shared')
  writeFileSync(join(root,'file'),'edited')
  assert.throws(prepare,/undelivered/)
})
test('Worktree integration binds reviewed bytes, includes new files and verifies in the main directory',t=>{
  const {root,git,prepare}=fixture(t)
  const path=prepare()
  writeFileSync(join(path,'file'),'next')
  const old=inspectWorkspace(root,path)
  writeFileSync(join(path,'new file'),Buffer.from([0,1,255]))
  const {digest,names}=inspectWorkspace(root,path)
  assert.deepEqual(names,['file','new file'])
  assert.throws(()=>integrateWorkspace(root,path,old.digest,verify),/unreviewed/)
  assert.equal(readFileSync(join(root,'file'),'utf8'),'base')
  assert.equal(integrateWorkspace(root,path,digest,verify).verified,true)
  assert.deepEqual(readFileSync(join(root,'new file')),Buffer.from([0,1,255]))
  assert.equal(git('diff','--cached','--name-only'),'')
  assert.equal(readFileSync(join(path,'file'),'utf8'),'next')
})
test('Conflict and failed verification retain independent edits',t=>{
  const {root,prepare}=fixture(t)
  const path=prepare()
  writeFileSync(join(path,'file'),'next')
  const {digest}=inspectWorkspace(root,path)
  writeFileSync(join(root,'file'),'mine')
  assert.throws(()=>integrateWorkspace(root,path,digest,verify),/undelivered/)
  assert.equal(readFileSync(join(root,'file'),'utf8'),'mine')
  writeFileSync(join(root,'file'),'base')
  assert.throws(()=>integrateWorkspace(root,path,digest,[process.execPath,'-e','process.exit(1)']))
  for (const dir of [root,path]) assert.equal(readFileSync(join(dir,'file'),'utf8'),'next')
})
test('Isolation refuses new symlinks',t=>{
  const {root,prepare}=fixture(t)
  const path=prepare()
  symlinkSync(join(root,'file'),join(path,'link'))
  assert.throws(()=>inspectWorkspace(root,path),/link/)
})
test('Replay snapshots depend only on past edges, merge overlapping activity and omit paused wait',()=>{
  const first={at:10,status:'parked',blockers:['b'],dependencies:['b'],held:[],seq:1}
  const second={...first,at:20,paused:true,seq:2}
  const third={...first,at:30,status:'running',blockers:[],held:['file'],seq:3}
  const members=[{job:'A',id:'a',timeline:[first,second,third],activity:[{start:21,end:29},{start:22,end:27}]}]
  const before=structuredClone(members)
  const history=boardHistory(members,[{seq:1,at:19,from:'b',to:['a']}])
  assert.equal(history.frame(0).messages.length,0)
  assert.deepEqual(history.frame(0).nodes[0].dependencies,['b'])
  assert.equal(history.frame(1).nodes[0].waitMs,9)
  const end=history.frame(3)
  assert.equal(end.messages.length,1)
  assert.deepEqual(end.nodes[0].held,['file'])
  assert.equal(end.nodes[0].waitMs,10)
  assert.equal(end.nodes[0].toolMs,8)
  assert.deepEqual(members,before)
  assert.equal(boardHistory([{job:'old',timeline:[third]}]).incomplete,true)
})

test('New commits invalidate a clean baseline before applying anything',t=>{
  const {root,prepare,git}=fixture(t)
  const path=prepare()
  writeFileSync(join(path,'file'),'next')
  const {digest}=inspectWorkspace(root,path)
  git('commit','--allow-empty','-qm','advance')
  assert.throws(()=>integrateWorkspace(root,path,digest,verify),/baseline changed/)
  assert.equal(readFileSync(join(root,'file'),'utf8'),'base')
})
test('Passing command cannot certify a changed tree',t=>{
  const {root,prepare}=fixture(t)
  const path=prepare()
  writeFileSync(join(path,'file'),'next')
  const {digest}=inspectWorkspace(root,path)
  assert.throws(()=>integrateWorkspace(root,path,digest,[process.execPath,'-e',
    "require('node:fs').writeFileSync('file','other')"]),/invalidated/)
  assert.equal(readFileSync(join(root,'file'),'utf8'),'other')
  assert.equal(readFileSync(join(path,'file'),'utf8'),'next')
})
