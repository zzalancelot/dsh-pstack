import {inspect} from './r-journal.mjs'
import {conditions,source} from './r467-cases.mjs'
import {stamp} from './r46-version.mjs'
export function declare(tree,g,t,items){
 if(!t.todoOwner||t.role!=='worker'||g.revision!==t.revision||!t.sessionId)throw Error('owner-only')
 const existing=g.criteriaProof
 const rows=conditions(items??(existing?.revision===g.revision?existing.items:undefined))
 if(existing?.revision===g.revision&&JSON.stringify(rows)!==JSON.stringify(existing.items))throw Error('locked-conditions')
 return {goal:g.id,revision:g.revision,owner:t.id,session:t.sessionId,items:rows}
}
export async function correlate(tree,g,t,claims){
 const plan=g.criteriaProof,c=t.checks?.at(-1)
 if(t.role!=='acceptance'||!plan||plan.goal!==g.id||plan.revision!==g.revision||t.revision!==g.revision||
    !t.sessionId||plan.session===t.sessionId||t.id===plan.owner||!tree.data.tasks.some(a=>a.todoOwner&&a.id===plan.owner&&a.sessionId===plan.session&&a.revision===g.revision&&a.goalId===g.id&&a.status==='completed'&&!a.retriedBy))throw Error('independent-review-required')
 if(!c?.terminal||!c.passed||c.stale||c.componentFile||c.suite!=='node'||!c.outputHash||!c.version||
    c.version.task!==t.id||c.version.goal!==g.id||c.version.revision!==g.revision||c.version.key!==(await stamp(tree,t)).key||
    t.pendingWrite||g.withdrawal)throw Error('stale-or-missing-check')
 if(!Array.isArray(claims)||claims.length!==plan.items.length)throw Error('incomplete-coverage')
 const manifest=new Map(c.version.manifest)
 const links=[]
 for(const item of plan.items){
   const proof=claims.find(a=>a.id===item.id)
   if(!proof||proof.checkId!==c.id||proof.verdict!=='PASS')throw Error('unbound-check')
   const file=inspect(tree.cwd,item.file)
   if(!file.digest||file.digest!==manifest.get(item.file))throw Error('missing-source')
   const link={id:item.id,goal:g.id,revision:g.revision,reviewer:t.id,check:c.id,version:c.version.key,output:c.outputHash,file:item.file,digest:file.digest}
   if(item.review){
     const lines=file.bytes.toString().split('\n')
     if(!Number.isSafeInteger(proof.line)||proof.line<1||typeof proof.quote!=='string'||proof.quote.trim().length<8||proof.quote.length>300||
        lines[proof.line-1]?.trim()!==proof.quote||typeof proof.reason!=='string'||proof.reason.trim().length<16)throw Error('review-basis-required')
     Object.assign(link,{line:proof.line,reason:proof.reason})
   }else{
     const test=inspect(tree.cwd,item.test)
     if(!test.digest||test.digest!==manifest.get(item.test)||test.bytes.toString()!==source(item)||proof.assertion!==item.name||
        c.assertions?.filter(x=>x===item.name).length!==1)throw Error('missing-assertion')
     Object.assign(link,{test:item.test,testDigest:test.digest,assertion:item.name})
   }
   links.push(link)
 }
 return links
}
