export function delivery46(patch,include){
 include('r46-notice')
 patch('workspace-checks',['function checkNotice(value) {',`import {diagnostic} from './r46-notice.mjs'
function checkNotice(value) {
  if(value?.suite==='node'&&value.outputHash)return diagnostic(value)`])
}
