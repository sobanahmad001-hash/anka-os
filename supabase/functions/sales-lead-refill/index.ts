import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {startApify,readApify} from '../sales-hunter/apify.js'

// Cron presents one random short-lived capability. Never accept user-provided
// criteria, agent IDs, provider run IDs, secrets or destinations.
export async function refill(req: Request) {
 if(req.method!=='POST')return new Response(null,{status:405})
 try {
  const {ticket}=await req.json()
  if(typeof ticket!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ticket))return new Response(null,{status:403})
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})
  const {data:job,error}=await db.rpc('sales_refill_take',{ticket})
  if(error || !job)return new Response(null,{status:403})
  const {org,actor,request_id,phase,token,criteria}=job
  if(!['reserved','running'].includes(phase))return new Response(null,{status:204})
  if(!Number.isInteger(criteria.limit)||criteria.limit<1||criteria.limit>20||criteria.mode!=='auto')throw Error('Invalid reservation')
  let input,op
  if(phase==='reserved'){
   // The durable starting state prevents a second start on timeout.
   const run=await startApify(token,criteria)
   op='bind'
   input={runId:run.runId}
  }else{
   const run=await readApify(token,job.runId,criteria)
   op='finish'
   input={status:run.status,items:run.items,cost:run.cost}
  }
  const result=await db.rpc('sales_generation_service',{org,actor,request_id,op,input})
  return new Response(null,{status:result.error?409:204})
 } catch {return new Response(null,{status:409})}
}
Deno.serve(rejectOAuthClients(refill))
