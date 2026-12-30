import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
export function upgrade(dest,patch,stage){
 const include=name=>{
   copyFileSync(new URL(name+'.mjs',import.meta.url),join(dest,'lib',name+'.mjs'))
   patch(name)
 }
 patch('r-contract',
   ["import {spawnSync}", "import {createHash} from 'node:crypto'\nimport {spawnSync}"],
   ['let bytes=0','let bytes=0,hash'],
   ["const mod=new vm.SourceTextModule(fs.readFileSync(f,'utf8'),",`const body=fs.readFileSync(f)
   if(!cache.size)hash=require('node:crypto').createHash('sha256').update(body).digest('hex')
   const mod=new vm.SourceTextModule(body.toString(),`],
   ['process.exitCode=3','process.exitCode=3;else process.stdout.write(JSON.stringify([file,name,hash]))'],
   ['const p=spawnSync',`const target=join(cwd,file)
 const proof=()=>{
   const st=lstatSync(target)
   if(!st.isFile()||st.nlink!==1||st.size>8388608||realpathSync(target)!==target||file.split('/').some(x=>!x||x.startsWith('.')))throw Error('Unsafe contract path')
   return JSON.stringify([file,name,createHash('sha256').update(readFileSync(target)).digest('hex')])
 }
 let expected
 try{expected=proof()}catch{return 'Cannot verify '+file}
 const p=spawnSync`],
   ["env:{LANG:'C'}","env:{LANG:'C',ELECTRON_RUN_AS_NODE:'1'}"],
   ['if(p.status!==0)return',`if(p.status===0){
   try{if(!p.error&&!p.signal&&p.stdout?.toString()===expected&&proof()===expected)return}catch{}
   return 'Missing or stale export receipt for '+file
 }
 return`])
}