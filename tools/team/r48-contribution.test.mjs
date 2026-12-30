import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {runtime} from './r48-runtime.mjs'
import {full} from './r48-full.mjs'
import {version} from './r48-files.mjs'

const base='Library\n',b=base+'BETA: First contribution.\n',a=b+'ALPHA: A second entry.\n'
async function setup(t){
 const root=fs.mkdtempSync('/private/tmp/recheck-'),file='shared.txt',path=join(root,file)
 fs.writeFileSync(path,base)
 const api=full(join(root,'db'),root),rt=runtime(root,api)
 t.after(()=>{api.close();fs.rmSync(root,{recursive:true})})
 const [beta,alpha]=['BETA','ALPHA'].map((label,i)=>{
   const h=api.bind((i+1)+'P',{kind:'input',primary:true,session:label},root)
   const task=api.control({op:label,action:'create',text:label})
   return rt.open(h,api.claim(h,task.id,1,label),[file],label)
 })
 async function write(j,value,hold=false){
   const op=j.t.session
   rt.io.observe(j.t,op,file,version(root,file))
   await rt.io.begin(j.t,op,op,[file],[file],j.check,j.signal)
   fs.writeFileSync(path,value)
   if(!hold)rt.io.finish(op,true)
 }
 return {api,rt,beta,alpha,write,path,state:()=>api.snapshot().todos[0]}
}
for(const order of ['reported','submitted','accepted'])test('contribution '+order,async t=>{
 const {api,rt,beta,alpha,write,state}=await setup(t)
 await write(beta,b)
 api.record('report',{task:1,status:'submit'})
 const check=v=>v['shared.txt'].includes('BETA: First contribution.')
 if(order!=='reported')await beta.deliver(check)
 if(order==='accepted')api.control({op:'confirm',id:1,revision:1,action:'confirm'})
 const old=state().submission
 await write(alpha,a)
 if(!old)await beta.deliver(check)
 await alpha.deliver(v=>v['shared.txt']===a)
 await rt.drainReviews()
 assert.equal(state().state,'submitted')
 assert.notEqual(state().submission,old)
 assert.deepEqual(state().evidence.contribution.ops,['BETA','ALPHA'])
 assert.equal(api.read().events.filter(e=>e.type==='revalidated').length,old?1:0)
 assert.equal(api.read().events.filter(e=>e.type==='dispatch').length,2)
 assert.equal(rt.stats().used,0)
})
for(const kind of ['missing','replacement','delete','duplicate','unknown','drift','revision','failed'])test('no revival '+kind,async t=>{
 const {api,rt,beta,alpha,write,path,state}=await setup(t)
 if(kind==='missing'){
   fs.writeFileSync(path,b)
   await assert.rejects(beta.deliver(()=>true))
   return
 }
 await write(beta,b)
 let count=0
 await beta.deliver(()=>{
   if(count++){
     if(kind==='drift')fs.appendFileSync(path,'external')
     if(kind==='revision')api.control({action:'revise',text:'changed',op:'change',id:1,revision:1})
     if(kind==='failed')return false
   }
   return true
 })
 await write(alpha,({replacement:a.replace('First','Other'),delete:base,duplicate:a+'BETA: An imposter.\n'})[kind]??a,true)
 assert.equal(state().state,'stale')
 rt.io.finish('ALPHA',kind!=='unknown')
 await rt.drainReviews()
 assert.ok(['stale','open'].includes(state().state))
 assert.equal(api.read().events.filter(e=>e.type==='revalidated').length,0)
})
