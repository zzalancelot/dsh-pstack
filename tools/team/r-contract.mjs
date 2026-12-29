import {spawnSync} from 'node:child_process'
import {lstatSync,readFileSync,realpathSync} from 'node:fs'
import {join} from 'node:path'

// Recognize explicit named ES module declarations, never copy arbitrary README text into instructions.
export function contract(cwd){
 const path=join(cwd,'README.md'),stat=lstatSync(path,{throwIfNoEntry:false})
 if(!stat?.isFile()||stat.nlink!==1||stat.size>262144)return
 const text=readFileSync(path,'utf8').replace(/`/g,'')
 const files={},modules=new Set()
 let businessOnly=true
 const declarations=/(每个(?:业务)?模块|(?:every|each)\s+(?:business\s+)?module|(?<![\w.\/-])(?:[\w.-]+\/)*[\w.-]+\.mjs)\s*(?:必须|must\s+)?(?:导出|exports?\s+)\s*(?:同步\s*|sync\s+)?(?:纯函数\s*|函数\s*|pure\s+function\s+|function\s+)?([a-zA-Z_$][\w$]*)\s*\(/gi
 for(const [,subject,name] of text.matchAll(declarations)){
   if(!subject.toLowerCase().endsWith('.mjs')){
     modules.add(name)
     if(!/业务|business/i.test(subject))businessOnly=false
   }
   else if(!subject.split('/').some(p=>p.startsWith('.'))){
     if(files[subject]&&files[subject]!==name)throw Error('Resolve conflicting export requirements for '+subject)
     files[subject]=name
   }
 }
 if(modules.size>1)throw Error('Resolve conflicting module export requirements')
 if(modules.size||Object.keys(files).length)return {module:[...modules][0],files,businessOnly}
}

export function required(spec,file){
 if(!spec||!file?.endsWith('.mjs')||/\.(test|spec|case)\.mjs$/.test(file))return
 if(Object.hasOwn(spec.files,file))return spec.files[file]
 // A dotted variant can be a compatibility layer or adapter. Require an explicit
 // declaration for these when only business modules were specified.
 if(spec.businessOnly&&file.split('/').pop().slice(0,-4).includes('.'))return
 return spec.module
}

// Parse and link in a short-lived read-only process. No evaluate(), project loaders or project scripts.
function linkOnly(){
 const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path')
 const [file,name]=JSON.parse(fs.readFileSync(0,'utf8')),root=process.cwd(),cache=new Map()
 let bytes=0
 function load(f){
   if(cache.has(f))return cache.get(f)
   const rel=path.relative(root,f)
   if(!rel.endsWith('.mjs')||rel.split(path.sep).some(x=>x.startsWith('.'))||fs.realpathSync(f)!==f)throw Error()
   const st=fs.lstatSync(f)
   if(cache.size>=128||!st.isFile()||st.nlink!==1||(bytes+=st.size)>8388608)throw Error()
   const mod=new vm.SourceTextModule(fs.readFileSync(f,'utf8'),{identifier:f})
   cache.set(f,mod)
   return mod
 }
 const mod=load(path.resolve(file))
 mod.link((id,parent)=>{
   if(!/^\.{1,2}\//.test(id)||/[\\?#%]/.test(id))throw Error()
   return load(path.resolve(path.dirname(parent.identifier),id))
 }).then(()=>{if(!Reflect.ownKeys(mod.namespace).includes(name))process.exitCode=3})
}
export function checkContract(cwd,goal,file){
 const name=required(goal.contract,file)
 if(!name)return
 cwd=realpathSync(cwd)
 const p=spawnSync(process.execPath,['--permission','--allow-fs-read='+cwd,'--experimental-vm-modules','--input-type=commonjs','-e','('+linkOnly.toString()+')()'],
   {cwd,input:JSON.stringify([file,name]),env:{LANG:'C'},timeout:2500,maxBuffer:16384})
 if(p.status!==0)return (p.status===3?'Missing named export ':'Cannot verify local ESM graph for ')+name+' in '+file+'. Check the project contract and imports.'
}
