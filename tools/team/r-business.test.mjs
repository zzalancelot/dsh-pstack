import test from 'node:test'
import assert from 'node:assert/strict'
import {business,digest,protocol} from './r-business.mjs'
export function fixture(){
 const items=Array.from({length:28},(_,i)=>({id:'h'+i,kind:['business','query','control'][i%3],input:digest(i),requirement:digest([i])}))
 const results=items.map(({id,kind,requirement})=>({id,kind,requirement,call:'s#'+id,receipt:digest(id),matches:true,effect:digest([id]),goal:id,reply:digest(id),answered:true,target:id,changed:true}))
 const obs=items.map((x,i)=>({...x,observed:1,duplicates:0,dispatch:x.kind==='business'?results[i].call:null,
   decision:true,visible:true,reply:results[i].reply,actions:[{...results[i],success:true,tasks:['task'] }]}))
 return {items,obs,results}
}
test('versioned coverage needs intent, unique ordered receipts, visible answer and effect',()=>{
 const {items,obs,results}=fixture()
 const run=()=>business(items,obs,results)
 assert.ok(run().passed)
 for(const [obj,key,v] of [[obs[0],'dispatch',null],[obs[1],'reply',digest('ok')],[results[2],'target','other'],
 [results[2],'changed',false],[results[1],'matches',false],[obs[1],'observed',2],[results[1],'call',results[0].call],
 [obs[0],'truncated',true],[results[1],'kind','business'],[obs[0].actions[0],'success',false]]){
   const old=obj[key];obj[key]=v;assert.equal(run().passed,false,key);obj[key]=old
 }
 obs.pop();assert.equal(run().passed,false)
})
