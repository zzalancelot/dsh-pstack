import {readFileSync,lstatSync,realpathSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {createHash} from 'node:crypto'
export function bindComponent(cwd,t,file){
 const root=realpathSync(cwd)
 function load(name){
   const path=resolve(root,name)
   if(!path.startsWith(root+'/')||realpathSync(path)!==path)throw Error('Unsafe component path')
   const st=lstatSync(path)
   if(!st.isFile()||st.nlink!==1||st.size>8388608)throw Error('Unsafe component file')
   return readFileSync(path)
 }
 const test=load(file),out=load(t.outputFile)
 const direct=[...test.toString().matchAll(/^\s*import\s+(?:[^'";\n]+\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/gm)]
 if(file!==t.outputFile&&(/\.test\.[cm]?js$/.test(t.outputFile)||
   !direct.some(m=>resolve(root,dirname(file),m[1])===resolve(root,t.outputFile))))throw Error('Unrelated component; use the assigned test or full node')
 const key=[t.goalId,t.revision,t.id,t.criteria,t.prompt,t.outputFile,file,out.length,test.length]
 return createHash('sha256').update(JSON.stringify(key)).update(out).update(test).digest('hex')
}
export function componentIssue(cwd,t){
 const latest=new Map()
 for(const c of t.checks??[])if(c.componentFile)latest.set(c.componentFile,c)
 for(const [file,c] of latest){
   try{if(c.terminal&&c.passed&&c.binding===bindComponent(cwd,t,file))continue}catch{}
   return 'Missing current passing component evidence: '+file
 }
}