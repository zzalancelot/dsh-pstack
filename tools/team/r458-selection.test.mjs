import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {boundary} from './r458-boundary.mjs'
import {run} from './r458.mjs'
import {preflightDigest,selection} from './r458-grant.mjs'
test('only synthetic content, with local paths stripped across roles and tool schemas',()=>{
 const project='/private/tmp/r458-abcdef/todo/project'
 const s={identity:[null,null,null,null,[project]]}
 const messages=['system','assistant','user','tool'].map(role=>({role,content:project+'/sample.js'}))
 const body=boundary({messages,tools:[{description:project+' details'}]},s)
 assert.ok(!JSON.stringify(body).includes(project))
 for(const secret of ['/Users/example/personal','Bearer fixture','host.log',"file://' + process.env.PROJ + '/module.mjs",'file:///Users/private','DEEPSEEK_API_KEY','127.0.0.1:8000','/custom/secret','%2FUsers%2Fexample','/private/tmp/artifacts/v5/runs/old']){
   assert.throws(()=>boundary({messages,tools:[{description:secret}]},s),/blocked/)
   assert.throws(()=>boundary({messages:[{role:'tool',content:secret}]},s),/blocked/)
 }
 assert.equal(s.boundary.length,1)
 assert.throws(()=>boundary({messages,metadata:{}},s))
 assert.throws(()=>selection('todo'))
 assert.deepEqual(Object.keys(selection(true)),['todo'])
})
const skip=process.env.R458_LOCAL!=='1'
test('only todo has a directory, receipts and ledger; no comparison claim',{skip},async()=>{
 const rows=await run({todo:true,scale:6})
 assert.equal(rows.length,1)
 assert.equal(rows[0].identity[2],'todo')
 assert.equal(rows[0].inputs.length,11)
 assert.equal(rows[0].quality.passed,8)
 assert.ok(preflightDigest(rows.root,true))
 assert.throws(()=>preflightDigest(rows.root))
 for(const name of ['old','single'])assert.equal(fs.existsSync(rows.root+'/'+name),false)
 const summary=JSON.parse(fs.readFileSync(rows.root+'/summary.json'))
 assert.equal(summary.comparisonComplete,false)
 assert.deepEqual(summary.completeArms,['todo'])
 const ledger=rows.root+'/todo/evidence/ledger'
 fs.appendFileSync(ledger,'{}\n')
 assert.throws(()=>preflightDigest(rows.root,true))
})
test('confirmed unsent isolated fault permits clean remaining arms but invalidates comparison',{skip},async()=>{
 const rows=await run({fault:'local',scale:6})
 assert.equal(rows.length,3)
 assert.equal(rows[0].stopScope,'arm')
 assert.equal(rows[0].meter.calls.at(-1).status,'unsent')
 assert.ok(rows.slice(1).every(r=>!r.aborted&&r.inputs.length===11))
 assert.equal(JSON.parse(fs.readFileSync(rows.root+'/summary.json')).comparisonComplete,false)
})
