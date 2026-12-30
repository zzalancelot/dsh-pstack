import {createHash} from 'node:crypto'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const identifier=s=>typeof s==='string'&&/^[a-z][a-z0-9_-]{0,47}$/i.test(s)
export function conditions(items){
 if(!Array.isArray(items)||!items.length||items.length>32||JSON.stringify(items).length>12000)throw Error('conditions-required')
 const ids=new Set(),tests=new Set()
 return items.map(({id,file,symbol,args,expected,review})=>{
   if(!identifier(id)||ids.has(id)||typeof file!=='string'||!/^([\w-]+\/)*[\w-]+\.[cm]?js$/.test(file))throw Error('invalid-condition')
   ids.add(id)
   if(review){
     if(typeof review!=='string'||review.trim().length<10||symbol||args||expected)throw Error('invalid-review')
     return {id,file,review}
   }
   if(!identifier(symbol)||typeof args!=='string'||typeof expected!=='string'||!Array.isArray(JSON.parse(args)))throw Error('invalid-assertion')
   const probe={file,symbol,args:JSON.stringify(JSON.parse(args)),expected:JSON.stringify(JSON.parse(expected))}
   const key=hash(probe)
   if(tests.has(key))throw Error('duplicate-assertion')
   tests.add(key)
   return {id,...probe,name:'contract-'+id+'-'+key.slice(0,16),test:'contract-'+id+'.test.mjs'}
 })
}
export function source(c){
 return "import {test} from 'node:test'\nimport assert from 'node:assert/strict'\nimport * as subject from './"+c.file+"'\ntest('"+c.name+"',()=>assert.deepStrictEqual(subject["+JSON.stringify(c.symbol)+"](...JSON.parse("+JSON.stringify(c.args)+")),JSON.parse("+JSON.stringify(c.expected)+")))\n"
}
