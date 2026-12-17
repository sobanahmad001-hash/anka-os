import {supabase} from '../lib/supabase'
import {queuePlan} from './salesPrecall.js'
import {eligibleCalls,queueItems} from './salesWork.js'

export async function webCheck(body){
 const {data,error}=await supabase.functions.invoke('sales-web-audit',{body})
 if(error||!data)throw Error('Website research unavailable. Check your connection or access.')
 return data
}

// Share in-flight checks across queue, open contact and Save & Next.
// Server owns the durable cache. Only explicit chat messages can request paid search.
const jobs=new Map()
export function prepareSite(actor,row,refresh=false){
 const d=row.details||{}
 const key=JSON.stringify([actor,row.id,d.company_website,d.website,row.intel?.report?.site,d.main_phone,d.phone,d.company_name,d.company,d.city,d.address])
 if(!actor||row.blocker||row.declined||!(d.company_website||d.website||row.intel?.report?.site))return Promise.resolve(null)
 const old=jobs.get(key)
 if(old&&(!old.done||(!refresh&&old.expires>Date.now())))return old.job
 const item={done:false}
 item.job=(async()=>{
  try{
   const identity={contact:row.id,method:'site'}
   if(refresh){
    const last=await webCheck({...identity,action:'latest'})
    return await webCheck({...identity,action:'run',replace:last.id})
   }
   return await webCheck({...identity,action:'prepare'})
  }catch{return {outcome:'unavailable'}}
 })().then(result=>{
  item.done=true
  item.expires=Date.now()+(['pending','unavailable'].includes(result.outcome)?8000:180000)
  return result
 })
 jobs.set(key,item)
 for(const [k,v] of jobs)if(v.done&&v.expires<Date.now())jobs.delete(k)
 return item.job
}

export function warmQueue(board,actor,active,now){
 let stop=false
 const rows=queueItems(board.rows,now,actor,false)
 const list=queuePlan(eligibleCalls(rows,now,actor),active)
 async function worker(){
  while(!stop&&list.length)await prepareSite(actor,list.shift())
 }
 void worker()
 void worker()
 return ()=>{stop=true}
}
