export function outcome(tasks,parent,wait){
 if(!/^(all|any)-(completed|settled)$/.test(wait.condition))throw Error('Invalid condition')
 const children=wait.from.map(id=>tasks.find(t=>t.id===id&&t.todoChild===parent.id&&t.revision===wait.revision&&!t.retriedBy))
 if(!children.length||children.some(x=>!x))return 'impossible'
 const settled=t=>['completed','cancelled','failed'].includes(t.status)
 const ok=t=>wait.condition.endsWith('settled')?settled(t):t.status==='completed'&&t.report?.verdict==='PASS'
 const all=wait.condition.startsWith('all')
 if(all?children.every(ok):children.some(ok))return 'ready'
 return (all?children.some(t=>settled(t)&&!ok(t)):children.every(settled))?'impossible':'waiting'
}
