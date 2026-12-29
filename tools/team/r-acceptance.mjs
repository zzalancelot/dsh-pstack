import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {readFileSync,mkdtempSync,readdirSync,lstatSync,readlinkSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {edition} from './r-edition.mjs'
import {analyze} from './report.mjs'

process.umask(0o077)
const [base,...names]=process.argv.slice(2)
if(!base||!names.length)throw Error('V5_COPY RUN ...')
const read=p=>readFileSync(p,'utf8')
const json=p=>JSON.parse(read(p))
const runs=join(base,'runs')
const original=json(join(runs,'M11-R/version.json'))
function tree(dir){
 const hash=createHash('sha256')
 for(const name of readdirSync(dir,{recursive:true}).sort()){
   const file=join(dir,name),stat=lstatSync(file)
   if(stat.isDirectory())continue
   const body=stat.isSymbolicLink()?Buffer.from(readlinkSync(file)):readFileSync(file)
   hash.update(JSON.stringify([name,stat.mode&73,body.length])).update(body)
 }
 return hash.digest('hex')
}
let last=0,total=0
for(const name of names){
 assert.match(name,/^\w[\w-]*$/)
 const path=join(runs,name),v=json(join(path,'version.json'))
 for(const k of ['trial','workspace','budget','model','cli','evaluator','automatic','node','mode'])assert.deepEqual(v[k],original[k])
 const flags=v.build.flags??[],dest=join(mkdtempSync(join(tmpdir(),'verify-r-')),'runtime')
 const expected=edition('.',dest,flags)
 if(!v.build.flags){delete expected.flags;delete expected.changes}
 assert.deepEqual(v.build,expected)
 assert.equal(tree(dest),tree(join(path,'runtime')))
 const start=Date.parse(read(join(path,'started')))
 assert.ok(start>=last)
 last=start+3600000
 const a=analyze(path)
 assert.ok(a.finished)
 assert.equal(a.business.curve.length,8)
 const folder=join(path,'project/.pstack/workspace-tasks')
 const rows=readdirSync(folder).filter(n=>n.endsWith('.json')).map(n=>json(join(folder,n)))
 const tasks=rows.flatMap(r=>r.tasks)
 total+=a.archive.tokens
 console.log(name,a.business.curve.map(s=>s.confirmed).join('/'),a.business.invalidated,
   Math.round(a.archive.tokens/a.business.confirmed),tasks.reduce((n,t)=>n+(t.snapshots?.length??0),0),
   tasks.filter(t=>t.pendingWrite).length,rows.flatMap(r=>r.goals??[]).flatMap(g=>g.history??[]).filter(e=>e.event==='proof-expired').length,
   a.archive.paths.outsideSucceeded,a.official.valid)
}
console.log('archived tokens',total)
