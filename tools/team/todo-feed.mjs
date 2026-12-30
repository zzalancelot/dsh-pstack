const listeners=new WeakMap()
export function currentProgress(board){
 const rows=[],todos=board?.todos??[]
 const order=new Map(board?.events.map(e=>[e.id,e.seq]))
 for(const g of [...todos].sort((a,b)=>(order.get(b.id)??0)-(order.get(a.id)??0))){
   const row={goal:g.id,revision:g.revision,status:g.status,conclusion:g.delivery?.conclusion,
     held:g.heldSubject?.slice(0,64),owner:g.owner,tasks:g.tasks.slice(-8).map(t=>({
       facts:g.delivery?.evidence.find(e=>e.task===t.id),phase:t.phase,progress:t.progress,wait:t.wait,
       granted:t.files?.grant.length,queued:t.files?.waiting.length,unconfirmed:t.pending
     })),omitted:Math.max(0,g.tasks.length-8)}
   if(JSON.stringify([...rows,row]).length>6000)break
   rows.push(row)
 }
 return 'PSTACK_FACTS '+JSON.stringify({sequence:board?.sequence??0,rows,omitted:todos.length-rows.length})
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
