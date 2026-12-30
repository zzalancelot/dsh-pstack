import {randomUUID} from 'node:crypto'
export function actions(t,{allowed,file,task},inject=false){
 const answer=(action,extra={})=>({text:JSON.stringify({action,...extra})})
 if(allowed.includes('offer'))return [answer('offer',{items:t.id===1?['Welcome','Safety','Exit safely']:['Unplug']})]
 if(allowed.includes('accept'))return [task.checks.every(c=>c.ok)?answer('accept',{reason:'literal verified'}):answer('return',{reason:'include Exit safely'})]
 const content=[file==='exit.txt'&&(!inject||t.state==='changes_requested')?'Exit safely':task.required[0],...task.parts].join('\n')
 return [...t.state==='changes_requested'?[{tool:'read',args:{file_path:file,path:file}}]:[],
   {tool:'write',args:{file_path:file,path:file,content}},answer('ready')]
}
export function standIn(body,action){
 const msg={role:'assistant',content:action.text??''}
 if(action.tool)msg.tool_calls=[{id:randomUUID(),type:'function',index:0,function:{name:action.tool,arguments:JSON.stringify(action.args)}}]
 const chunks=[{choices:[{index:0,delta:msg,finish_reason:null}]},{choices:[{index:0,delta:{},finish_reason:action.tool?'tool_calls':'stop'}]},{choices:[],usage:{prompt_tokens:7,completion_tokens:2,total_tokens:9}}]
 return chunks.map(c=>'data: '+JSON.stringify({id:randomUUID(),model:body.model,object:'chat.completion.chunk',created:1,...c})+'\n\n').join('')+'data: [DONE]\n\n'
}
