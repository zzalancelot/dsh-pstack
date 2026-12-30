export function inspectTool(registry,exec){
 const state={name:exec.name,callId:exec.callId,at:Date.now(),visible:false,registered:null}
 try{if(typeof registry?.get==='function')state.registered=!!registry.get(exec.name)}catch{}
 try{state.visible=!!registry?.get?.(exec.name,exec.agent)}catch{}
 if(state.visible)state.registered=true
 return state
}