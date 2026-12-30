import {standIn} from './r47-standin.mjs'
// Loopback only. Resolve real read tool output after every stale rejection.
export function responder(){
 const states={}
 return async(body,signal,p,n)=>{
   signal.throwIfAborted()
   const [file,line]=[
     ['shared.txt','ALPHA: Welcome to the library.'],
     ['shared.txt','BETA: Ask about borrowing.'],
     ['notice.txt','NOTICE: Read quietly here.'],
     ['urgent.txt','URGENT: We close early today.']
   ][parseInt(p)-1]
   const previous=states[p]
   const last=JSON.stringify(body.messages.at(-1))
   let reply
   if(file==='shared.txt'&&(!previous||last.includes('regenerate'))){
     reply={tool:'read',args:{path:file,file_path:file}}
   }else if(!previous||previous==='read'){
     const prior=file==='shared.txt'?['Library',...['ALPHA: Welcome to the library.','BETA: Ask about borrowing.'].filter(s=>last.includes(s))]:[]
     reply={tool:'write',args:{path:file,file_path:file,content:[...prior,line].join('\n')+'\n'}}
   }else if(previous==='write'){
     reply={tool:'pstack_delivery',args:{status:'submit',reason:'Inspect file'}}
   }else reply={text:'Done.'}
   states[p]=reply.tool
   const i=100+parseInt(p)*17+n,o=4+n
   return standIn(body,reply).replace('"prompt_tokens":7,"completion_tokens":2,"total_tokens":9',
     '"prompt_tokens":'+i+',"completion_tokens":'+o+',"total_tokens":'+(i+o))
 }
}
