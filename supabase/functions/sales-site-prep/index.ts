import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {companySite} from '../sales-owner-research/evidence.js'
import {livePage} from '../sales-owner-research/livePage.ts'
import {reportFor} from '../sales-web-audit/matches.js'
Deno.serve(rejectOAuthClients(async req=>{
 if(req.method!=='POST'||Number(req.headers.get('content-length')||0)>150)return new Response(null,{status:405})
 try{
  const {ticket}=await req.json()
  if(typeof ticket!=='string'||!/^[0-9a-f-]{36}$/.test(ticket))throw Error()
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})
  const {data:lead,error}=await db.rpc('sales_prepare_site',{key_id:ticket})
  if(error||!lead)throw Error()
  const url=companySite(lead.website)
  const home=url?await livePage(url).catch(()=>null):null
  const extra=home?await Promise.all(home.about.slice(0,2).filter(u=>new URL(u).hostname===new URL(home.url).hostname).map(u=>livePage(u).catch(()=>null))):[]
  const result=reportFor(lead,[home,...extra].filter(Boolean),[],[])
  const saved=await db.rpc('sales_prepare_site',{key_id:ticket,result})
  if(saved.error)throw Error()
  return new Response(null,{status:204})
 }catch{return new Response(null,{status:400})}
}))
