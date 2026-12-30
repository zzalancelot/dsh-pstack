import {spawnSync} from 'node:child_process'
import {globSync} from 'node:fs'
const app='/Applications/DeepSeek Harness.app/Contents'
const args=['--expose-internals','--test','--test-concurrency=3',...globSync('tools/team/r{38,39,40,41,42,43,44}.test.mjs').sort()]
if(args.length!==10)throw Error('Missing tests')
if(process.argv.includes('--final'))args.push(...globSync('tools/team/todo45-*.test.mjs').sort())
const env={...process.env,TEAM_R_STAGE:process.argv.includes('--final')?'r45':'r44',TODO_NATIVE:'1',ELECTRON_RUN_AS_NODE:'1',DSH_HOST_MODULE_ROOT:app+'/Resources/app.asar/dsh/node_modules/@deepseek-ai'}
delete env.TEAM_LIVE
delete env.TEAM_PROFILE
const result=spawnSync(app+'/MacOS/DeepSeek Harness',args,{env,stdio:'inherit',timeout:120000})
process.exitCode=result.status??1
