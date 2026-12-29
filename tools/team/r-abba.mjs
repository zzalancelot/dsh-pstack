import {digest,unique} from './r-business.mjs'
import {admission} from './r-gate.mjs'

export function sequence(spec,authorization,rows,now=Date.now()){
 const pairs=[],issues=[]
 let spent=0
 const stop=reason=>({status:'stop',reason,pairs,issues,next:null,spent:null})
 if(rows.length>4||!unique(rows.map(r=>r.scope)))return stop('duplicate')
 for(const [i,row] of rows.entries()){
   const step=spec.steps[i]
   if(!row.eligible||row.issues.length||row.handled!==28||row.confirmed<12||
      row.original.valid!==true||row.original.blockers.length)return stop('invalid')
   if(!admission(spec,authorization,row.start).ready||row.start+3600000>authorization.until||
     !Number.isSafeInteger(row.reviewed)||row.reviewed<row.start+3600000||row.reviewed>now||
     (i&&rows[i-1].reviewed>=row.start))return stop('authorization or review order')
   if(row.profile!==rows[0].profile||row.name!==step.name||row.build!==step.build||row.environment!==spec.environment||
      row.commit!==spec.commit||row.arm!==step.arm||row.order!==String(step.order))return stop('protocol')
   if(!Number.isSafeInteger(row.cost.tokens)||row.cost.tokens<=0)return stop('cost')
   spent+=row.cost.tokens
   if(spent>authorization.totalTokens)return stop('budget')
   if(row.marks.length!==8||row.marks[7].at!==3600||Object.keys(row.marks[7].checks).length!==16||
     Object.values(row.marks[7].checks).filter(Boolean).length!==row.confirmed||
     row.marks.some(m=>Object.values(m.checks).some(x=>typeof x!=='boolean')))return stop('marks')
   const schema=r=>digest(r.marks.map(m=>[m.id,m.due,Object.keys(m.checks).sort()]))
   if(schema(row)!==schema(rows[0]))return stop('schema')
   if(i===1||i===3){
     const [a,b]=i===1?[rows[0],row]:[row,rows[2]]
     const losses=a.marks.flatMap((m,k)=>Object.keys(m.checks).filter(key=>m.checks[key]&&!b.marks[k].checks[key]).map(key=>digest([m.id,key])))
     const pair={a:a.name,b:b.name,losses,delta:b.confirmed-a.confirmed,
       unitTokens:[a.cost.tokens/a.confirmed,b.cost.tokens/b.confirmed]}
     pairs.push(pair)
     if(losses.length||pair.delta<0)return stop('regression')
   }
 }
 if(rows.length===4)return {status:'complete',pairs,spent,next:null}
 if(!admission(spec,authorization,now).ready||authorization.until<now+3600000||spent>=authorization.totalTokens)return stop('not admitted')
 return {status:'pending',pairs,spent,next:spec.steps[rows.length].name}
}

export function decision(series){
 const base={merge:false,official:false}
 if(series.status!=='complete'||series.pairs.length!==2)return {...base,
   recommendation:series.reason&&series.reason!=='not admitted'?'hold':'await-evidence'}
 const gains=series.pairs.every(p=>p.losses.length===0&&p.delta>0)
 const efficient=series.pairs.every(p=>p.unitTokens.every(n=>Number.isFinite(n)&&n>0)&&p.unitTokens[1]<=p.unitTokens[0])
 return {...base,recommendation:gains&&efficient?'human-integration-review':'keep-experimental'}
}
