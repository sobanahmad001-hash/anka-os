import {apifyAccount,startApify,readApify} from './apify.js'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'

const org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'}
const reply=(status:number,data:unknown)=>Response.json(data,{status,headers})
async function provider(key:string,path:string,params:Record<string,string>={}){
 const url=new URL('https://api.hunter.io/v2/'+path)
 url.search=new URLSearchParams(params).toString()
 const res=await fetch(url,{headers:{'X-API-KEY':key},redirect:'error',signal:AbortSignal.timeout(15000)})
 if(!res.ok)throw Error('Provider rejected request')
 const {data}=await res.json()
 if(!data)throw Error('Invalid result')
 return data
}
export async function handler(req:Request){
 if(req.method==='OPTIONS')return new Response('ok',{headers})
 if(req.method!=='POST')return reply(405,{error:'POST required'})
 const auth=req.headers.get('Authorization')||''
 if(!/^Bearer \S+$/i.test(auth))return reply(401,{error:'Sign in again.'})
 try{
  const url=Deno.env.get('SUPABASE_URL')!
  const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}})
  const {data:{user},error}=await admin.auth.getUser(auth.slice(7))
  if(error||user?.app_metadata.workspace_scope!=='sales')return reply(403,{error:'Sales manager required.'})
  const actor=user.id
  async function service(op:string,input:Record<string,unknown>={}){
   const result=await admin.rpc('sales_hunter_service',{org,actor,op,input})
   if(result.error)throw Error('Action unavailable')
   return result.data
  }
  const body=await req.json()
  const {action,key,id,revision,confirmed}=body
  if(typeof action==='string'&&action.startsWith('apify_')){
   async function apify(op:string,input:Record<string,unknown>={}){
    const result=await admin.rpc('sales_apify_service',{org,actor,op,input})
    if(result.error)throw Error('Apify action unavailable')
    return result.data
   }
   try{
    const state=await apify('status')
    const {request_id,criteria}=body
    if(action==='apify_status')return reply(200,state)
    if(action==='apify_connect'){
     const token=String(body.token||'').trim()
     if(token.length<12||token.length>512||/\s/.test(token))return reply(400,{error:'Check the Apify token format.'})
     try{
      await apifyAccount(token)
     }catch(error){
      const code=error instanceof Error && 'status' in error && typeof error.status==='number' ? error.status : 0
      console.warn('apify_connect:list_runs',code)
      if(code===401)return reply(401,{error:'Apify rejected the token. Check that it is current.'})
      if(code===403||code===404)return reply(403,{error:'Allow List runs for Google Maps Scraper in Apify.'})
      return reply(502,{error:'Could not read the Apify runs list. Try again later.'})
     }
     try{
      const saved=await apify('connect',{token})
      if(saved?.connected!==true)throw Error('Unconfirmed')
     }catch{
      console.warn('apify_connect:storage')
      return reply(503,{error:'Maps access verified. Credential storage was not confirmed.'})
     }
     return reply(200,{connected:true})
    }
    if(action==='apify_pilot')return reply(200,await apify('pilot'))
    if(action==='apify_start'){
     const {token}=await apify('reserve',{request_id,criteria})
     const result=await startApify(token,criteria)
     await apify('bind',{request_id,runId:result.runId,criteria:result.criteria})
     return reply(200,result)
    }
    if(action==='apify_read'){
     const job=await apify('read',{request_id})
     const result=await readApify(job.token,job.runId,job.criteria)
     if(job.runId==='szKWKtDtVHh2h230D'){
      const shortlist=['hvac contractor','air conditioning contractor','air conditioning repair service','heating contractor']
      for(const row of result.items as Record<string,string>[]){
       const ok=row.city.toLowerCase()==='austin'&&row.main_phone&&shortlist.includes(row.category.toLowerCase())&&!row.company.toLowerCase().includes('lions heating')
       row.review_group=ok?'Review':'Hold'
       if(!ok&&!row.hold_reason)row.hold_reason='Outside pilot shortlist'
      }
     }
     return reply(200,{...result,criteria:job.criteria})
    }
    return reply(400,{error:'Unknown Apify action.'})
   }catch{return reply(409,{error:'Check Apify access and request status. No automatic retry. Check the provider before starting another run.'})}
  }
  const status=await service('status')
  if(action==='status')return reply(200,status)
  if(!['connect','check','preview','run'].includes(action))return reply(400,{error:'Unknown action.'})
  const token=action==='connect'?String(key||'').trim():(await service('account')).key
  if(!/^[a-zA-Z0-9_-]{12,256}$/.test(token))return reply(400,{error:'Check the Hunter API key.'})
  const account=await provider(token,'account')
  if(!account.requests)throw Error('Invalid account')
  const {credits,searches,verifications}=account.requests
  if(action==='connect')await service('connect',{key:token})
  if(['connect','check'].includes(action))return reply(200,{connected:true,balance:credits?.remaining!=null?credits.remaining+' credits':(searches?.remaining??'?')+' searches, '+(verifications?.remaining??'?')+' verifications'})
  const {kind,person}=await service('preview',{id,revision})
  const verify=kind==='verify'
  const cost=credits?(verify?0.5:1):1
  const remaining=Number((credits||(verify?verifications:searches))?.remaining)
  if(!Number.isFinite(remaining)||remaining<cost)return reply(409,{error:'Insufficient or unknown balance.'})
  const params:Record<string,string>={}
  if(verify)params.email=person.public_email
  else{
   params.full_name=person.owner||person.name
   params.domain=new URL(/^https?:\/\//i.test(person.website)?person.website:'https://'+person.website).hostname.replace(/^www\./,'')
   if(!params.domain.includes('.')||!params.full_name.trim().includes(' '))return reply(400,{error:'Check the full person name and domain.'})
  }
  const review={id,revision,kind,cost,unit:credits?'credits':(verify?'verification':'search'),remaining,params}
  if(action==='preview')return reply(200,review)
  if(JSON.stringify(confirmed)!==JSON.stringify(review))return reply(409,{error:'Review the current estimate first.'})
  await service('reserve',{id,revision,kind})
  let outcome='unknown'
  try{
   const result=await provider(token,verify?'email-verifier':'email-finder',params)
   const email=verify?params.email:result.email
   const valid=(verify?result.status:result.verification?.status)==='valid'
   outcome=verify?String(result.status||'unknown'):'not found'
   if(email&&(valid||!verify)){
    const client=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:auth}}})
    const source_url='https://hunter.io/'+(verify?'email-verifier':'email-finder')
    const item={id,revision,source:'Hunter',source_date:new Date().toISOString().slice(0,10),source_url,
      ...(valid?{verified_email:email,verification_source:source_url}:{public_email:email})}
    const saved=await client.rpc('sales_prospect_action',{org,request_id:crypto.randomUUID(),action:'enrich',items:[item]})
    outcome=saved.data?.changed===1?(valid?'verified email saved':'unverified suggestion saved'):'not saved, review conflicts'
   }
   return reply(200,{outcome})
  }finally{await service('finish',{id,revision,outcome})}
 }catch{return reply(409,{error:'Check manager access, connection and lead eligibility. A dispatched lookup may have used credit. No automatic retry.'})}
}
if(import.meta.main)Deno.serve(rejectOAuthClients(handler))
