import {digest} from './r-business.mjs'
import {userInfo,hostname} from 'node:os'
import {dirname} from 'node:path'
const personal=[userInfo().username,hostname(),process.cwd()].filter(x=>x.length>=3)
const reject=reason=>{throw Error('blocked payload: '+reason)}
const fields=['model','messages','stream','stream_options','store','max_tokens','tools']
export function boundary(body,state){
 try{return inspect(body,state)}catch(e){
   const reason=/^blocked payload: ([a-z ]+)$/.exec(e.message)?.[1]??'invalid'
   state.denial={source:'broker',field:'payload',reason}
   throw e
 }
}
function inspect(body,state){
 if(Object.keys(body).some(k=>!fields.includes(k))||body.store===true)reject('metadata')
 const project=state.identity[4][0],root=dirname(project)
 let substitutions=0
 function scrub(s){
   if(typeof s!=='string')return s
   if(/\/Users\/|\/home\/[^/\s]+\/\.(?:ssh|aws|dsh)|\.credentials\.yaml|host\.log|\.jsonl\.zstd|artifacts\/v5\/runs|\.pstack\/(?:logs|sessions)/i.test(s))reject('private source')
   const clean=s.replaceAll(project+'/','./').replaceAll(project,'.').replaceAll(root+'/runtime','<plugin>').replaceAll(root+'/home','<isolated-home>')
     .replace(/(?:file:\/\/)?\/(?:private|Applications|usr|System|Library|opt|tmp|var|bin|etc|dev|home|Users|Volumes|sbin)\/[^\s"'<>\\)]+/g,'<local-path>')
   if(/(?:^|[\s"'=(])\/[a-z0-9_.-]+\/[a-z0-9_.-]+/i.test(clean))reject('absolute path')
   if(clean!==s)substitutions++
   return clean
 }
 const wire=JSON.stringify(body,(k,v)=>scrub(v))
 const flat=wire.normalize('NFKC').replace(/\\u([\da-f]{4})/gi,(_,x)=>String.fromCharCode(parseInt(x,16))).replace(/\\+\//g,'/').replace(/%2f/ig,'/')
 if(personal.some(x=>flat.toLowerCase().includes(x.toLowerCase())))reject('host identity')
 if(/(?:\bBearer\s+\S+|sk-[A-Za-z0-9_-]{16,}|-----BEGIN.*PRIVATE KEY|\.credentials\.yaml|LOCAL_ONLY_KEY|isolated-placeholder|DEEPSEEK_API_KEY|PSTACK_R458_TOKEN|(?:api[_-]?key|access[_-]?token|password)["'\\\s]*[:=]["'\\\s]*[a-z0-9_-]{8,}|127\.0\.0\.1:\d+|localhost:\d+)/i.test(flat))reject('credential or broker')
 if(/(?:\/(?:Users|private|home|tmp|var|Applications|Volumes|opt|usr|etc|dev|bin|Library|System)\/|[A-Za-z]:\\\\|file:\/\/|\.dsh\/|\.pstack\/(?:logs|sessions)|host\.log|\.jsonl\.zstd|artifacts\/v5\/runs)/i.test(flat))reject('private path')
 const roles=[...new Set(body.messages.map(x=>x.role))]
 if(roles.some(r=>!['system','developer','user','assistant','tool'].includes(r)))reject('role')
 ;(state.boundary??=[]).push({clean:true,digest:digest(wire),bytes:Buffer.byteLength(wire),roles,tools:body.tools?.length??0,substitutions})
 return JSON.parse(wire)
}
