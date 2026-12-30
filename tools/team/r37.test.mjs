import test from 'node:test'
import assert from 'node:assert/strict'
import {gate,stops,finalWrites} from './r37.mjs'
import {digest} from './r-business.mjs'
test('R37 zero live runs, rejects stale evidence, second arm and absent cap',()=>{
 const s={dispatch:{callId:'x',visible:true,invoked:true},receipt:{callId:'x',phase:'returned'}}
 assert.deepEqual(finalWrites([{snapshots:[s]}]),{pending:0,incomplete:0})
 assert.deepEqual(finalWrites([{pendingWrite:{},snapshots:[{...s,receipt:{}}]}]),{pending:1,incomplete:1})
 const spec={items:Array.from({length:28},(_,i)=>({kind:'query',input:digest(i),id:String(i),requirement:digest([i])})),
   steps:[{arm:'S',order:1,build:digest(1)}],seconds:3600,model:'deeptime/deepseek-v4.1-flash-1017',
   runtime:'4b6c144ab7b3beb829a1f7f6a643fb6fd0407464a71e3d749e06757b038c7ff0',environment:digest(2),stops}
 const proof={plan:digest(spec),runs:1,from:10,until:3600100,totalTokens:1000,
   ...Object.fromEntries('notification consent meter files descendants manual safetyStop hardLimiter independentReplay standardOnly'.split(' ').map(k=>[k,digest(k)]))}
 assert.deepEqual(gate(spec,proof,50),[])
 for(const change of [{runs:2},{from:90},{totalTokens:0},{meter:null},{until:10},{safetyStop:null},{plan:digest('old')}]){
   assert.ok(gate(spec,{...proof,...change},50).length)
 }
 assert.ok(gate({...spec,steps:[...spec.steps,...spec.steps]},proof,50).includes('plan'))
})