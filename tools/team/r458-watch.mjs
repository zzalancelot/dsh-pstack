// Outside the sandboxed process group. A parent crash closes stdin.
const [pid,end]=process.argv.slice(2)
function stop(){
 try{process.kill(-Number(pid),'SIGKILL')}catch{}
 process.exit()
}
process.stdin.on('end',stop).resume()
setTimeout(stop,Math.max(0,Math.ceil(Number(BigInt(end)-process.hrtime.bigint())/1e6)))
