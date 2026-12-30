import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {isolation} from './r45-audit.mjs'
export function sourceId(){
 const h=createHash('sha256')
 for(const name of ['r45','r45-controller','r45-drive','r45-audit','r45-safety','r458','r458-boundary','r458-connect','r458-guidance','r458-meter','r458-observer','r458-double','r458-runner','r458-writes','r458-native','r46-scenario','r467-cases','r458-grant','r458-watch','observer','r-proof','r-business']){
   const bytes=readFileSync(new URL(name+'.mjs',import.meta.url))
   h.update(name+' '+bytes.length+'\n').update(bytes)
 }
 return h.digest('hex')
}
const positive=n=>Number.isSafeInteger(n)&&n>0
const covered=(cap,quote)=>positive(cap)&&positive(quote?.input)&&positive(quote?.output)&&
 positive(quote?.maxCharge)&&/^[A-Z]{3}$/.test(quote.currency??'')&&
 BigInt(cap)*BigInt(Math.max(quote.input,quote.output))<=BigInt(quote.maxCharge)*1000000n
// All prices are integer micro-units of one currency per million tokens.
// Structural checks only. Only the separately authorized supervisor may launch.
export function readiness(rows,pins,config={},now=Date.now()){
 const {consent,quote,totalTokens,perArm,controls}=config
 const blocks=[]
 const id=sourceId()
 if(!Array.isArray(rows)||rows.length!==3||!isolation(rows))blocks.push('isolation')
 if(!Array.isArray(rows)||Object.keys(pins).some((arm,i)=>rows[i]?.arm!==arm||
     rows[i].fingerprint!==pins[arm]||rows[i].series!==id))blocks.push('build')
 if(!positive(perArm)||!positive(totalTokens)||perArm*3>totalTokens)blocks.push('budget')
 if(!covered(totalTokens,quote)||!Number.isFinite(quote?.expires)||quote.expires<=now)blocks.push('quote')
 if(!consent?.confirmed||consent.confirmed!==true||consent.series!==id||consent.model!=='deeptime/deepseek-v4.1-flash-1017'||
    consent.totalTokens!==totalTokens||consent.perArm!==perArm||consent.seconds!==600||consent.oneEach!==true||
    consent.maxCharge!==quote?.maxCharge||consent.currency!==quote?.currency||
    !Number.isFinite(consent.expires)||consent.expires<=now||consent.cards!=='isolated-task-upgrade-only')blocks.push('authorization')
 for(const k of ['independentAudit','outboundMeter','hardStop','taskApproval','isolationVerified'])if(controls?.[k]!==true)blocks.push(k)
 return {blocks,launch:false,mode:'offline-only'}
}
export function validateUpgrade(card,id,revision,used){
 if(!card?.id||card.status!=='pending'||card.kind!=='upgrade'||card.revision!==revision||
    card.taskIds?.length!==1||card.taskIds[0]!==id||used.has(card.id))throw Error('Not a fresh task-specific upgrade')
 used.add(card.id)
}
export async function guardedSend(fn,ms){
 if(!Number.isFinite(ms)||ms<=0)throw Error('Deadline')
 const abort=new AbortController()
 let timer
 try{
   return await Promise.race([new Promise((_,reject)=>{
     timer=setTimeout(()=>{abort.abort();reject(Error('Deadline'))},ms)
   }),Promise.resolve().then(()=>fn(abort.signal))])
 }finally{clearTimeout(timer)}
}
