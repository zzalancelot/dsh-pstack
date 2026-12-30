// Host-side turn bridge. A primary response can request operations only for
// the version in its prompt. Identity, operation and submission IDs stay bound.
import {randomUUID} from 'node:crypto'
export function bridge(pool,capacity){
 return async function dispatch(agent,todo,instruction,actions,operation=randomUUID()){
   const {id,revision,current}=todo
   const text=JSON.stringify({id,revision,instruction})
   const output=await capacity.turn(agent.handle,async()=>{
     const prior=pool.turn(agent.handle,operation,todo,instruction)
     if(prior!==undefined)return prior
     const value=await agent.turn(text,actions)
     return pool.turn(agent.handle,operation,todo,instruction,value)
   })
   const response=JSON.parse(output.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g,''))
   if(instruction?.allowed&&!instruction.allowed.includes(response.action))throw Error('unexpected decision')
   const send=(action,extra={},suffix=action)=>pool.run(agent.handle,{action,id,revision,
     operation:operation+'-'+suffix,...extra})
   switch(response.action){
     case 'offer':
       if(!Array.isArray(response.items)||!response.items.length||response.items.length>16)throw Error('items')
       return send('batch',{items:response.items})
     case 'claim':case 'wait':return send(response.action)
     case 'ready':
       send('verify')
       return send('submit')
     case 'accept':case 'return':
       return send(response.action,{submissionId:current,reason:response.reason})
     default:throw Error('unsupported primary response')
   }
 }
}
