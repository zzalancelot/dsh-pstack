import test from 'node:test'
import assert from 'node:assert/strict'
import {summary,classify} from './gardener.mjs'
test('preserve unknown and separate dependent failures',()=>{
 const rows=['unknown','Missing prerequisite checkpoint: task-1'].map(error=>classify({error,status:'failed',phase:'start'}))
 assert.equal(summary(rows).downstream,1)
 assert.deepEqual(summary(rows).ranking,[['unknown/start',1]])
})
