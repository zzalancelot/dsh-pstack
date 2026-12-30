import {request} from 'node:https'
import {setTimeout as wait} from 'node:timers/promises'

const transient=new Set(['EAI_AGAIN','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','ETIMEDOUT','ECONNRESET'])
const unsent=new WeakSet()
export const provedUnsent=e=>unsent.has(e)

// No pool, no redirect, no early HTTP data. Only release the POST on authenticated TLS.
export function transport(endpoint,key,open=request){
 return (body,signal)=>new Promise((resolve,reject)=>{
   const data=JSON.stringify(body)
   let sent=false,closed=false
   const req=open(endpoint,{method:'POST',agent:false,signal,rejectUnauthorized:true,
     headers:{authorization:'Bearer '+key,'content-type':'application/json',connection:'close'}},res=>{
     const status=res.statusCode,ok=status>=200&&status<300
     res.on('error',()=>{})
     if(!ok)res.destroy()
     resolve({status,ok,async text(){
       let size=0
       const chunks=[]
       for await(const part of res){
         size+=part.length
         if(size>16000000)throw Error('response limit')
         chunks.push(part)
       }
       if(!res.complete)throw Error('incomplete response')
       return Buffer.concat(chunks).toString('utf8')
     }})
   })
   req.once('error',e=>{
     closed=true
     if(!sent&&!req.headersSent&&!signal.aborted&&transient.has(e.code))unsent.add(e)
     reject(e)
   })
   req.once('socket',socket=>socket.once('secureConnect',()=>{
     if(closed||signal.aborted||!socket.authorized||req.destroyed)return req.destroy(Error('closed'))
     sent=true
     req.end(data)
   }))
 })
}

// Only the transport can prove non-delivery. One reservation and deadline per logical call.
export async function recover(send,signal,remaining,record){
 for(let i=0;;i++){
   signal.throwIfAborted()
   if(remaining()<=0)throw Error('deadline')
   try{return await send()}catch(e){
     if(!provedUnsent(e))throw e
     const delay=250*2**i
     const retry=i<2&&!signal.aborted&&remaining()>delay+100
     record({attempt:i+1,code:e.code,delay:retry?delay:0})
     if(!retry)throw e
     await wait(delay,null,{signal})
   }
 }
}
