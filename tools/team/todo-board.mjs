// Durable projection in the same atomic commit as the scheduler.
export function projectTodos(data){
 const goals=data.goals?.filter(g=>g.todo)
 if(!goals?.length)return
 const b=data.todoBoard??={version:1,sequence:0,events:[],todos:[],workers:[],resources:[]}
 if(b.version!==1)throw Error('Unsupported Todo board')
 const prior=new Map(b.todos.map(t=>[t.id,t]))
 b.workers=[];b.resources=[]
 b.todos=goals.map(g=>{
   const rows=data.tasks.filter(t=>t.goalId===g.id&&t.revision===g.revision&&!t.retriedBy)
   const todo={id:g.id,revision:g.revision,status:g.status,withdrawn:!!g.withdrawal,owner:rows.find(t=>t.todoOwner)?.id,
     tasks:rows.map(t=>({id:t.id,member:t.memberId,generation:t.generation,parent:t.todoChild,priority:t.priority??0,status:t.status,
       paused:!!(t.paused||t.pauseRequested),wait:t.approvalId?'human':t.boardWait?.condition??t.waitCause??t.park,
       pending:!!t.pendingWrite,seq:t.snapshots?.at(-1)?.seq,verdict:t.verdict}))}
   for(const t of rows){
     if(t.memberId)b.workers.push({task:t.id,member:t.memberId,generation:t.generation,status:t.status})
     if(t.resourceLease||t.pendingWrite||t.granted)b.resources.push({task:t.id,pools:t.resourceLease?.resources?.map(p=>p.name),grant:t.granted?t.writeScopes:[],unconfirmed:t.pendingWrite?.file})
   }
   if(JSON.stringify(prior.get(g.id))!==JSON.stringify(todo))
     b.events.push({seq:++b.sequence,at:Date.now(),...todo})
   return todo
 })
 b.events=b.events.slice(-2048)
 return b
}
export function boardView(data){
 const b=data.todoBoard
 if(b)return structuredClone({...b,events:b.events.slice(-10)})
}
