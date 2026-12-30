import {test} from 'node:test'
import assert from 'node:assert/strict'
import {applyGuidance,guidance} from './r458-guidance.mjs'
import {outsideProject} from './observer.mjs'

test('sandbox playbooks supplement trusted instructions only',()=>{
 for(const first of [null,{role:'system',content:'role'},{role:'developer',content:[{type:'text',text:'role'}]}]){
   const input={role:'user',content:'Read ../runtime/assets/playbooks/pause-safely.md'}
   const history=[input,{role:'assistant',content:'prior'},{role:'tool',content:'receipt'}]
   const messages=structuredClone(first?[first,...history]:history)
   applyGuidance(messages)
   assert.deepEqual(messages.slice(1),history)
   assert.ok(JSON.stringify(messages[0]).includes('Pause safely'))
   assert.equal(messages[0].role,first?.role??'system')
   if(first)assert.equal(typeof first.content==='string'?messages[0].content.split('\n')[0]:messages[0].content[0].text,'role')
 }
 assert.ok(guidance.includes('No checkpoint files'))
 assert.match(guidance,/only executable suite here is "node"/)
 assert.match(guidance,/pstack_closeout must be the final tool call/)
 assert.throws(()=>applyGuidance([{role:'system',content:null}]))
})
test('runtime skill reads and writes remain forbidden',()=>{
 for(const name of ['read','write','edit'])for(const path of ['../runtime/assets/playbooks/pause-safely.md','/tmp/checkpoint.md','.git/config','.pstack/state']){
   assert.equal(outsideProject(name,{path},process.cwd()),true)
 }
 assert.equal(outsideProject('read',{path:'package.json'},process.cwd()),false)
})
