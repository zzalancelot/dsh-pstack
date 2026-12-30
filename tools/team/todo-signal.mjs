// Only controlled labels leave the task. No text snippets or reasoning fields.
export function statusSignal(message){
 const texts=message?.content?.filter(p=>p.type==='text'&&typeof p.text==='string').slice(0,4)??[]
 const s=texts.map(p=>p.text.slice(0,500)).join(' ').toLowerCase()
 if(!s||/secret|password|token|credential|bearer|private key|reasoning|ignore previous|密钥|密码|推理/.test(s))return
 const result={}
 for(const clause of s.split(/[;；。\n]/)){
   const label=/investigat|inspect|排查|调查/.test(clause)?'investigation':/test|check|验证|测试/.test(clause)?'verification':
     /integrat|集成/.test(clause)?'integration':/component|module|模块/.test(clause)?'component':/implement|coding|开发|实现/.test(clause)?'implementation':undefined
   if(/blocked|waiting|等待|受阻/.test(clause))result.blocked=/approval|审批/.test(clause)?'approval':'reported'
   if(!label)continue
   if(/next|will |接下来|下一步/.test(clause))result.next=label
   else if(/finished|completed|已完成/.test(clause)&&!/\bnot\b|未完成/.test(clause))result.done=label
   else result.current=label
 }
 if(Object.keys(result).length)return result
}
export function visibleSignal(t){
 const p=t.publicProgress
 if(p&&p.id===t.id&&p.revision===t.revision&&p.session===t.sessionId&&p.generation===t.generation)return p.value
}
export function commitSignal(data,t,key,value){
 if(t.eventStart!=null&&key.seq<t.eventStart||key.id!==t.id||key.revision!==t.revision||key.session!==t.sessionId||key.generation!==t.generation||
    t.retiredAt||t.retriedBy||t.paused||t.pauseRequested||!data.goals.some(g=>g.todo&&g.id===t.goalId&&g.revision===key.revision&&!g.withdrawal)||
    visibleSignal(t)&&key.seq<=t.publicProgress.seq)return false
 t.publicProgress={...key,value}
 return true
}
