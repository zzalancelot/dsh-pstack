const listeners=new WeakMap()
export function currentProgress(board){
 return JSON.stringify(board?.todos.map(g=>[g.id,g.revision,g.status,g.heldSubject,g.resumedGoal,g.tasks.map(t=>[t.id,t.status,t.phase,t.wait,t.report])])??[])
}
export function subscribe(tree,listener,cursor){
 const set=listeners.get(tree)??new Set()
 listeners.set(tree,set)
 const scope=tree.session.id
 let stream=tree.data.todoBoard?.stream
 let seq=stream&&cursor?.stream===stream&&cursor.session===scope?cursor.seq:undefined
 if(seq>(tree.data.todoBoard?.sequence??0))seq=undefined
 const push=b=>{
   const end=b?.sequence??0
   if(b?.stream&&stream&&stream!==b.stream)return
   stream??=b?.stream
   if(seq>=end)return
   const delta=Number.isSafeInteger(seq)&&seq>=0&&seq<end&&seq>=(b?.events[0]?.seq??1)-1
   const packet={session:scope,stream,seq:end,kind:delta?'delta':'snapshot',
     rows:delta?b.events.filter(e=>e.seq>seq):b?.todos??[]}
   seq=end
   try{Promise.resolve(listener(structuredClone(packet))).catch(()=>set.delete(push))}catch{set.delete(push)}
 }
 set.add(push)
 push(tree.data.todoBoard)
 return ()=>set.delete(push)
}
export function publish(tree,board){
 if(!board)return
 for(const push of listeners.get(tree)??[])push(board)
}
