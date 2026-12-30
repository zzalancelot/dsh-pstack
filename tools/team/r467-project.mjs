import {posix} from 'node:path'
import {isBuiltin} from 'node:module'
import {inspect} from './r-journal.mjs'
import {createHash} from 'node:crypto'
export const command='node --test'
export const hash=text=>createHash('sha256').update(text).digest('hex')
const unsafe=/secret|credentials?|password|\.env\b|\.pem\b|auth[-_.]?token|private[-_.]?key|\.log\b/i
const sensitive=/-----BEGIN [^\n]*PRIVATE KEY|\bBearer\s+\S+|sk-[\w-]{16,}|(?:token|api[_-]?key|password|secret)["'\s]*[:=]\s*["'][^"']+|LOCAL_ONLY_KEY|\/Users\/|\/private\/|\.dsh\//i
export function allowed(file){
 return /^(?:[\w-]+\/)*[\w.-]+\.(?:[cm]?js|json)$/.test(file)&&!/(^|\/)(?:\.|node_modules\/|cache\/|logs?\/|coverage\/|artifacts\/|dist\/|build\/)/i.test(file)&&!unsafe.test(file)
}
export function project(root,manifest){
 const files=new Map(manifest),graph=new Map(),config=[]
 let total=0
 if(files.size>100)throw Error('file-limit')
 for(const [file,digest] of files){
   if(!allowed(file))throw Error('unsupported-or-private')
   const v=inspect(root,file)
   if(!v.digest||v.digest!==digest)throw Error('changed-input')
   total+=v.bytes.length
   if(total>2097152)throw Error('byte-limit')
   const text=v.bytes.toString('utf8')
   if(sensitive.test(text)||text.includes('\0'))throw Error('sensitive')
   if(file.endsWith('.json'))config.push(file)
   const deps=[]
   if(/\b(?:import|require)\s*\(\s*[^'"\s]/.test(text))throw Error('dynamic-dependency')
   for(const m of text.matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)['"]([^'"]+)['"]/g)){
     const spec=m[1]
     if(isBuiltin(spec))continue
     if(!/^\.\.?\//.test(spec)||/[\\%?#]/.test(spec))throw Error('unsupported-dependency')
     const dep=posix.join(posix.dirname(file),spec)
     if(dep.startsWith('../')||!files.has(dep))throw Error('missing-or-outside')
     deps.push(dep)
   }
   // Token matching is only an optimization for simple static imports.
   // Comments, computed module access and escapes can hide graph edges.
   const opaque=/\/[*/]|[\\\x60]|\b(?:require|eval|Function|createRequire|import\s*\()/.test(text)
   graph.set(file,opaque?[...files.keys()]:deps)
 }
 return {graph,config}
}
export function closure(root,baseline,files){
 try{
   const {graph,config}=project(root,baseline)
   for(const file of config)files.add(file)
   for(const file of files)for(const dep of graph.get(file)??[])files.add(dep)
 }catch{
   // Unknown graph: conservatively bind all tracked check inputs.
   for(const name of baseline.keys())files.add(name)
 }
}
