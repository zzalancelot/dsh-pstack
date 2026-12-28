import test from 'node:test'
import assert from 'node:assert/strict'
import {compare,summary,classify} from './gardener.mjs'
test('review only repeated module evidence, expire and correlate repairs by run',()=>{
 const a={id:'t',module:'api',run:0,goal:'g',revision:1,kind:'protocol',tool:'write'}
 const b={...a,id:'b'},fix={...a,kind:null,id:'fix',repair:'t',repaired:true}
 const result=compare([], [a,b,fix,{...fix,run:1}], 'api')
 assert.equal(result.length,1)
 assert.equal(result[0].recovered,1)
 assert.equal(result[0].status,'review-required')
 assert.equal(compare([a,b],[fix])[0].status,'retired')
 assert.deepEqual(compare([], [a,b], 'other'),[])
})
test('preserve unknown and separate dependent failures',()=>{
 const rows=['unknown','Missing prerequisite checkpoint: task-1'].map(error=>classify({error,status:'failed',phase:'start'}))
 assert.equal(summary(rows).downstream,1)
 assert.deepEqual(summary(rows).ranking,[['unknown/start',1]])
})
