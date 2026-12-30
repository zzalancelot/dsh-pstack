import {preflight} from './r47-once.mjs'
import {launch47,installed47} from './r458.mjs'
try{
 if(process.argv.length===3&&process.argv[2]==='--preflight'){if(!installed47())throw Error("route unavailable");await preflight()}
 else if(process.argv.length===5&&process.argv[2]==='--once')await launch47()
 else throw Error('mode')
 console.log('complete')
}catch(e){
 if(process.argv[2]==='--preflight')console.error(e)
 else console.error('Stopped. Inspect isolated ledger and events.')
 process.exitCode=1
}
