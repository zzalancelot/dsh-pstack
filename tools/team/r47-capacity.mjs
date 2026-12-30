// Gate complete DSH turns. Never hold a permit while awaiting a pool event.
export function capacity(limit,budget=128){
 if(!Number.isSafeInteger(limit)||limit<1||!Number.isSafeInteger(budget)||budget<1)throw Error('limits')
 const active=new Set(),queue=[]
 let peak=0,spent=0
 function drain(){
   while(queue.length&&active.size<limit){
     const {owner,run,resolve,reject}=queue.shift()
     if(spent>=budget){reject(Error('turn budget'));continue}
     active.add(owner)
     spent++
     peak=Math.max(peak,active.size)
     Promise.resolve().then(run).finally(()=>{active.delete(owner);drain()}).then(resolve,reject)
   }
 }
 return {
   turn(owner,run){
     if(active.has(owner)||queue.some(row=>row.owner===owner))throw Error('duplicate turn')
     return new Promise((resolve,reject)=>{queue.push({owner,run,resolve,reject});drain()})
   },
   get active(){return active.size},get peak(){return peak},get spent(){return spent}
 }
}
