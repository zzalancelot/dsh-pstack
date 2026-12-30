import {provedUnsent} from './r458-connect.mjs'
import assert from 'node:assert/strict'
export const model='deeptime/deepseek-v4.1-flash-1017'
const pos=n=>Number.isSafeInteger(n)&&n>0
export function tariff(q,now=Date.now()){
 for(const k of ['input','output','context','completion','armTokens','totalTokens','armMoney','totalMoney','expires'])assert.ok(pos(q[k]),k)
 assert.ok(q.expires>now&&q.model===model&&/^[A-Z]{3}$/.test(q.currency)&&q.completion<q.context)
}
// Integer microcurrency per million tokens. Reserve a full provider context
// including server-side formatting. Never credit an ambiguous request.
export function wallet(q){
 tariff(q)
 const cost=(i,o)=>Number((BigInt(i)*BigInt(q.input)+BigInt(o)*BigInt(q.output)+999999n)/1000000n)
 const total={tokens:0,money:0}
 return {total,arm(){
   const arm={tokens:0,money:0},calls=[]
   function reserve(){
     tariff(q)
     const tokens=q.context+q.completion,money=cost(q.context,q.completion)
     for(const [account,t,m] of [[arm,q.armTokens,q.armMoney],[total,q.totalTokens,q.totalMoney]]){
       assert.ok(pos(tokens)&&account.tokens+tokens<=t,'token cap')
       assert.ok(pos(money)&&account.money+money<=m,'money cap')
     }
     for(const account of [arm,total]){account.tokens+=tokens;account.money+=money}
     const entry={tokens,money,status:'reserved'}
     calls.push(entry)
     const settle=usage=>{
       const {prompt_tokens:i,completion_tokens:o,total_tokens:n}=usage??{}
       assert.ok(entry.status==='reserved'&&pos(i)&&Number.isSafeInteger(o)&&o>=0&&i<=q.context&&o<=q.completion&&i+o===n,'usage missing or inconsistent')
       const paid=cost(i,o)
       for(const account of [arm,total]){account.tokens-=tokens-n;account.money-=money-paid}
       Object.assign(entry,{status:'settled',i,o,paid})
     }
     settle.unsent=error=>{
       assert.ok(entry.status==='reserved'&&provedUnsent(error))
       for(const account of [arm,total]){account.tokens-=tokens;account.money-=money}
       entry.status='unsent'
     }
     return settle
   }
   return {arm,calls,reserve}
 }}
}
export function completion(body){
 const lines=body.trim().split(/\r?\n/).filter(line=>line.trim()&&!line.startsWith(':'))
 const stream=lines[0]?.startsWith('data:')
 const chunks=stream?lines.map(line=>{
   assert.ok(line.startsWith('data:'))
   const value=line.slice(5).trim()
   return value==='[DONE]'?null:JSON.parse(value)
 }):[JSON.parse(body)]
 if(stream)assert.equal(chunks.pop(),null)
 const meters=chunks.filter(c=>c.usage)
 assert.equal(meters.length,1,'missing/duplicate usage')
 return meters[0].usage
}
