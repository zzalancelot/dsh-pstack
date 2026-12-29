import {createHash} from 'node:crypto'
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const protocol='pstack-business/1'
export const hex=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s)
export const unique=items=>items.every(x=>typeof x==='string'&&x.trim())&&new Set(items).size===items.length
export function contract(items){
 return Array.isArray(items)&&items.length===28&&unique(items.map(x=>x.id))&&
 items.every(x=>hex(x.input)&&hex(x.requirement)&&['business','control','query'].includes(x.kind))
}
// Intent is fixed before execution. Neither the reply nor its tool choice defines it.
export function business(items,observations,results){
 if(!contract(items)||observations.length!==28||results.length!==28||
    !unique(results.map(x=>x.id))||!unique(results.map(x=>x.call))||
    !unique(observations.map(x=>x.id)))return {protocol,passed:false,reason:'coverage'}
 const rows=items.map(({id,kind,input,requirement},i)=>{
   const o=observations[i],r=results.find(x=>x.id===id)
   const action=o.actions?.find(a=>a.call===r?.call&&a.kind===kind)
   const matched=o.id===id&&o.input===input&&o.observed===1&&!o.truncated&&
     o.duplicates===0&&r?.requirement===requirement&&r.kind===kind&&r.matches===true&&
     hex(r.effect)&&action?.success===true&&r.receipt===action.receipt&&hex(r.receipt)&&
     (kind==='business'?o.dispatch===action.call&&o.decision&&action.goal===r.goal&&!!r.goal&&action.tasks?.length>0:
       (kind==='control'||!o.dispatch)&&o.visible&&hex(o.reply)&&r.reply===o.reply&&
       (kind==='control'?r.target===action.target&&!!r.target&&r.changed===true:r.answered===true))
   return {id,kind,passed:matched===true}
 })
 return {protocol,rows,passed:rows.every(r=>r.passed)}
}
