// DSH sandbox-local runnerCommand. No caller-controlled shell source is executed.
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

export function validate(project,args){
 const root=dirname(project)
 const cmd=args.at(-1)
 assert.deepEqual(args.slice(0,-1),['--ro-bind','/','/','--dev','/dev','--unshare-pid','--proc','/proc','--die-with-parent',...(args[9]==='--tmpfs'?['--tmpfs','/tmp','--bind',project,project]:[]),'--','bash','-c'])
 const suffix=cmd.match(/pstack-check-[A-Za-z0-9]{6}/)?.[0]
 assert.ok(suffix)
 const scratch=join(root,'home',suffix)
 const sub=p=>'(subpath '+JSON.stringify(p)+')'
 const reads='(deny file-read-data (require-all '+sub(root)+' (require-not '+sub(project)+')) '+sub(project+'/.pstack')+' '+sub(project+'/.git')+')'
 const policy='(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (literal "/dev/null") '+sub(scratch)+')'+reads
 const env=['TMPDIR','npm_config_cache','GOCACHE','CARGO_TARGET_DIR','PSTACK_TASK_TMP'].map(k=>k+"='"+scratch+"'")
 for(const name of ['build','logs','artifacts','evidence'])env.push('PSTACK_TASK_'+name.toUpperCase()+"='"+scratch+'/'+name+"'")
 assert.equal(cmd,"/usr/bin/sandbox-exec -p '"+policy+"' /usr/bin/env GIT_OPTIONAL_LOCKS=0 PYTHONDONTWRITEBYTECODE=1 "+env.join(' ')+' node --test')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
   validate(process.cwd(),process.argv.slice(3))
   const url=new URL(process.argv[2]+'/node-check')
   assert.equal(url.hostname,'127.0.0.1')
   assert.equal(url.protocol,'http:')
   const response=await fetch(url,{method:'POST',redirect:'error'})
   assert.ok(response.ok)
   const {code,stdout,stderr}=await response.json()
   assert.ok(Number.isInteger(code)&&code>=0&&code<=255)
   process.stdout.write(stdout)
   process.stderr.write(stderr)
   process.exitCode=code
 }catch{
   console.error('R458_POLICY_DENIED')
   process.exitCode=125
 }
}
