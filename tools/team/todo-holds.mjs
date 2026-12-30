import {observe} from './r-ledger.mjs'
export function requestText(event){
 const parts=event?.data?.content
 if(parts?.every(x=>x.type==='text'))return parts.map(x=>x.text).join('\n').trim()
}
// Explicit future work only. Existing active task controls remain versioned host actions.
export function holdAction(data,input,text){
 if(!data.team?.enabled||!input||!text)return
 const holds=data.todoHolds??[]
 const prior=holds.find(h=>h.inputs.includes(input)||h.resumeInput===input)
 if(prior)return {type:'current',id:prior.id}
 if(/^(?:report|show|summarize)\b.*\b(?:progress|status)\b.*\bonly\b/i.test(text)||/^(?:只|仅)(?:查询|汇报|查看)进度/.test(text))return {type:'query'}
 const start=text.match(/^(?:hold|defer|pause)\s+(.+?)\s+until\s+(?:I\s+)?(?:explicitly\s+)?resume\b/i)
 const command=text.match(/^(resume|withdraw|cancel)\s+(.+)/i)
 if(!start&&!command)return
 const body=start?.[1]??command[2]
 const token=body.match(/\b[A-Za-z_$][\w$]*\s*\([^)]*\)/)?.[0]??body.match(/^[\w.-]+/)?.[0]
 if(!token)return
 const subject=token.replace(/\s+/g,'')
 const matches=holds.filter(h=>h.subject===subject)
 const active=matches.filter(h=>h.status==='paused')
 if(start){
   const duplicate=active.find(h=>h.text===text)
   return {type:'hold',id:duplicate?.id,subject,text,input}
 }
 if(!matches.length)return
 if(active.length!==1||matches.length!==1)return {type:'clarify'}
 const h=active[0]
 if(command[1].toLowerCase()!=='resume')return {type:'cancel',id:h.id,input}
 return {type:'resume',id:h.id,prompt:'Previously held requirement (context): '+h.text+'\nExplicit current authorization: '+text}
}
export async function handleHold(tree,action,save){
 const data=tree.data
 if(action.type==='query')return {readOnly:true,notice:'Use the latest progress snapshot only.'}
 if(action.type==='clarify')return {blocked:true,reason:'No unique active deferred requirement. Do not dispatch.'}
 const list=data.todoHolds??=[]
 let h=list.find(x=>x.id===action.id)
 if(!h){
   h={id:'hold-'+(list.length+1),subject:action.subject,text:action.text,status:'paused',revision:1,inputs:[]}
   list.push(h)
 }
 if(action.type==='cancel'){h.status='cancelled';h.revision++}
 if(action.input&&!h.inputs.includes(action.input)){
   h.inputs.push(action.input)
   observe(data,action.input)
   data.delivery.inputs.find(x=>x.id===action.input).deferred=h.id
   await save(tree)
 }
 return {deferred:h.id,status:h.status,revision:h.revision,goalId:h.goal,tasks:[]}
}
