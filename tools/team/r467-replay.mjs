// Recover a retained worker version using only a local copy of the sealed blob and receipt.
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {audit46} from './r46-audit.mjs'
import {replay} from './r467-verify.mjs'
import {edition} from './r-edition.mjs'
const [root,taskId]=process.argv.slice(2)
audit46(root)
const dir=mkdtempSync('/private/tmp/r467-copy-')
const build=join(dir,'runtime')
edition('.',build,['r45','isolated-node','evidence'])
const versions=await import(pathToFileURL(join(build,'lib/r46-version.mjs')))
const vault=join(root,'todo/project/.pstack')
const tasks=join(vault,'workspace-tasks')
const db=JSON.parse(readFileSync(join(tasks,readdirSync(tasks).find(f=>f.endsWith('.json')))))
const task=db.tasks.find(t=>t.id===taskId)
const check=task.checks.at(-1),ref=task.recoverable.find(r=>r.check===check.id)
assert.ok(ref.kind==='project'&&/^[a-f0-9]{64}$/.test(ref.key))
const local=join(dir,'.pstack/versions46')
mkdirSync(local,{recursive:true,mode:0o700})
writeFileSync(join(local,ref.key),readFileSync(join(vault,'versions46',ref.key)),{mode:0o600,flag:'wx'})
const result=await replay(versions,dir,task,check.id)
console.log(JSON.stringify({taskId,check:check.id,files:check.version.manifest,result},null,2))
assert.equal(result.kind,'replayed')
assert.equal(result.currentAcceptance,false)
