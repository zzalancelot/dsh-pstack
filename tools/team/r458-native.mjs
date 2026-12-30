import {conditions,source} from './r467-cases.mjs'
import {scenarioTurn,claimsFor,obligations} from './r46-scenario.mjs'
export const profile={
 base:'[]',
 package:{name:'dsh-profile-short',private:true,dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-headless','ds-harness-pstack']}}},
 patch:`- id: sandbox
  config:
    runnerCommand: ['@NODE@','@RUNNER@','@BROKER@']
    runnerFailureSignatures: ['R458_POLICY_DENIED']
- id: session-title-llm
  disabled: true
- id: agent-default-model
  config:
    provider: deeptime
    model: deepseek-v4.1-flash-1017
- id: llm-pi-ai
  config:
    providers:
      deeptime:
        apiKeyEnv: LOCAL_ONLY_KEY
        api: openai-completions
        baseURL: '@BROKER@'
        compat:
          maxTokensField: max_tokens
          supportsUsageInStreaming: true
        models:
          - id: deepseek-v4.1-flash-1017
            contextWindow: 128000
            maxTokens: 4096
- id: llm-retry
  disabled: true
- id: tool-registry-ptc
  disabled: true
- id: tool-registry-native
  disabled: false
- id: skill-pstack
  inject: [skills]
  config:
    @SETTINGS@
- insert:
    - id: r458-observer
      name: '@OBSERVER@'
`}
export function stream(body,state){
 const model=body.model
 const tools=body.tools?.map(t=>t.function.name)??[]
 state.frames??=[]
 const context=JSON.stringify(body.messages)
 const facts=context.includes('PSTACK_FACTS ')&&context.includes('conclusion')&&context.includes('execution')&&context.includes('recovery')
 state.frames.push({model,tools,stream:body.stream,usage:body.stream_options,facts})
 const last=body.messages.at(-1)
 let receipt
 if(last?.role==='tool'){
   try{receipt=JSON.parse(typeof last.content==='string'?last.content:last.content[0].text)}catch{}
 }
 const msg={role:'assistant',content:'Local test only.'}
 const issue=(name,args)=>{msg.tool_calls=[{id:'call_'+state.frames.length,type:'function',index:0,function:{name,arguments:JSON.stringify(args)}}]}
 if(state.scenario)scenarioTurn(state,tools,issue,receipt,msg)
 else if(state.acceptReport&&!state.acceptClose&&receipt?.accepted===true&&receipt.verdict==='PASS'&&tools.includes('pstack_closeout')){
   state.acceptClose=true
   issue('pstack_closeout',{kind:'read-only'})
 }else if(tools.includes('pstack_task_parallel')&&!state.sentTask){
   state.sentTask=true
   issue('pstack_task_parallel',{tasks:[{id:'local',prompt:'Implement library in counter.mjs and index.mjs, preserve version. Run verification.'}]})
 }else if(state.identity[2]==='single'||tools.includes('pstack_work')){
   const paths=['counter.mjs','index.mjs']
   const strict=state.identity[2]==='todo',items=obligations(3)
   const content=['export const count=x=>x.length,sum=x=>x.reduce((a,b)=>a+b,0)','export const version=1,label=x=>x.trim().toUpperCase(),slug=x=>x.trim().toLowerCase().replace(/\\s+/g,"-");export * from "./counter.mjs"']
   if(strict){
     const c=conditions(items)[0]
     paths.push(c.test);content.push(source(c))
   }
   if(state.closed&&tools.includes('read')&&tools.includes('pstack_check')){
     if(!state.acceptCheck){
       state.acceptCheck=true
       issue('pstack_check',{suite:'node'})
     }else if(receipt?.passed===true&&receipt.terminal===true&&!state.acceptReport){
       state.acceptReport=true
       const evidence='Isolated node --test passed version.test.mjs for index.mjs.'
       issue('pstack_work',{action:'report',verdict:'PASS',evidence,coverage:[evidence],...strict?{claims:claimsFor(items,receipt.id)}:{}})
     }
   }else if(state.identity[2]==='old'&&!state.plan){
     state.plan=true
     issue('pstack_work',{action:'register',plan:'edit',writeScopes:paths})
   }else if(!state.read&&tools.includes('read')){
     state.read=true
     issue('read',{file_path:'index.mjs',path:'index.mjs'})
   }else if(tools.includes('write')&&(state.put??0)<paths.length){
     const i=state.put??0
     state.put=i+1
     issue('write',{file_path:paths[i],path:paths[i],content:content[i]})
   }else if(tools.includes('pstack_check')&&!state.checked){
     state.checked=true
     issue('pstack_check',{suite:'node'})
   }else if(tools.includes('pstack_work')&&state.checked&&!state.reported&&receipt?.passed===true&&receipt.terminal===true){
     state.reported=true
     if(state.identity[2]==='todo'){
       state.closed=true
       issue('pstack_work',{action:'ready',conditions:items,revision:1,evidence:'node suite preserved version'})
     }else issue('pstack_work',{action:'report',verdict:'PASS',evidence:'node suite preserved version'})
   }else if(state.reported&&!state.closed&&receipt?.accepted===true&&receipt.verdict==='PASS'&&tools.includes('pstack_closeout')){
     state.closed=true
     issue('pstack_closeout',{kind:'code'})
   }else if(state.closed&&['VERIFIED','VERIFIED_WITH_DEGRADATION'].includes(receipt?.verdict)){
     msg.content='PASS\nLocal node suite completed.'
   }
 }
 const chunks=[{delta:msg,finish_reason:null},{delta:{},finish_reason:msg.tool_calls?'tool_calls':'stop'}]
 return [...chunks.map(c=>({choices:[{index:0,...c}]})),{choices:[],usage:{prompt_tokens:7,completion_tokens:2,total_tokens:9}}].map(c=>'data: '+JSON.stringify({id:'local-'+state.frames.length,model,object:'chat.completion.chunk',created:1,...c})+'\n\n').join('')+'data: [DONE]\n\n'
}
